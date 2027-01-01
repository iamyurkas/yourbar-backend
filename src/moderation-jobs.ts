import type { D1Database } from "./d1.js";
import { jsonError, jsonResponse } from "./http.js";
import { content, model, policy, screen, type Check, type ModerationEnv } from "./moderation.js";
import type { RecipeSharePayloadV1 } from "./schema.js";

export type Background = { waitUntil(task: Promise<unknown>): void };
type Revision = { id: string; recipe_checksum: string };
type Job = {
  submission_id: string; recipe_checksum: string; policy: string; provider: string; model: string;
  status: string; attempt: number; dry_run: number; results_json: string; images_expected: number;
  images_checked: number; error_code: string | null; retry_after: string | null;
  updated_at: string; completed_at: string | null;
};
const leaseMs = 90000;

export async function schedule(env: ModerationEnv, db: D1Database, id: string, checksum: string,
  payload: RecipeSharePayloadV1, ctx?: Background): Promise<boolean> {
  if (env.COMMUNITY_AI_MODERATION_ENABLED !== "true") return false;
  const data = content(payload.recipe);
  const lease = crypto.randomUUID();
  const now = new Date().toISOString();
  // The insert doubles as a claim. Only the winner may start work or finish this attempt.
  const claim = await db.prepare(`INSERT INTO community_ai_moderation
    (submission_id,recipe_checksum,policy,provider,model,dry_run,status,attempt,lease,images_expected,created_at,updated_at)
    SELECT id,recipe_checksum,?,'openai',?,?,'processing',1,?,?,?,?
    FROM community_submissions WHERE id=? AND recipe_checksum=? AND status='pending'
    ON CONFLICT(submission_id) DO UPDATE SET
      recipe_checksum=excluded.recipe_checksum, policy=excluded.policy, model=excluded.model,
      dry_run=excluded.dry_run, status='processing', attempt=attempt+1, lease=excluded.lease,
      results_json='[]', images_expected=excluded.images_expected, images_checked=0,
      updated_at=excluded.updated_at, completed_at=NULL, error_code=NULL, retry_after=NULL
    WHERE (retry_after IS NULL OR retry_after<=?)
      AND ((community_ai_moderation.status='processing' AND updated_at<=?)
        OR community_ai_moderation.status IN ('error','incomplete')
        OR community_ai_moderation.recipe_checksum<>excluded.recipe_checksum
        OR community_ai_moderation.policy<>excluded.policy OR community_ai_moderation.model<>excluded.model)`)
    .bind(policy, model, Number(env.COMMUNITY_AI_MODERATION_DRY_RUN !== "false"), lease, data.images.length,
      now, now, id, checksum, now, new Date(Date.now() - leaseMs).toISOString()).run();
  if (claim.meta?.changes !== 1) return false;

  async function finish() {
    const result = await screen(env, data);
    const end = new Date().toISOString();
    await db.prepare(`UPDATE community_ai_moderation SET status=?, results_json=?, images_checked=?,
      error_code=?, retry_after=?, updated_at=?, completed_at=?
      WHERE submission_id=? AND lease=? AND status='processing' AND EXISTS
      (SELECT 1 FROM community_submissions WHERE id=? AND recipe_checksum=?)`)
      .bind(result.status, JSON.stringify(result.checks), result.checked, result.error, result.retryAfter,
        end, end, id, lease, id, checksum).run();
  }
  // If D1 fails, leave the lease recoverable. Never log provider or submission data.
  const task = finish().catch(() => console.warn("community_ai_completion_failed"));
  if (ctx) ctx.waitUntil(task);
  else await task;
  return true;
}

export async function retry(env: ModerationEnv, db: D1Database, id: string, ctx?: Background) {
  if (env.COMMUNITY_AI_MODERATION_ENABLED !== "true") return jsonError("disabled", "Screening is disabled", 409);
  try {
    const row = await db.prepare("SELECT * FROM community_submissions WHERE id = ?").bind(id)
      .first<Revision & { payload_json: string }>();
    if (!row) return jsonError("not_found", "Submission not found", 404);
    if (await schedule(env, db, id, row.recipe_checksum, JSON.parse(row.payload_json), ctx)) {
      return jsonResponse({ scheduled: true }, 202);
    }
    return jsonError("not_retryable", "Check submission status, active lease and retryAfter", 409);
  } catch { return jsonError("screening_unavailable", "Check moderation storage and migration", 503); }
}

export async function summaries(env: ModerationEnv, db: D1Database, rows: Revision[], detail = false) {
  const summaries = new Map<string, object>();
  if (!rows.length) return summaries;
  if (env.COMMUNITY_AI_MODERATION_ENABLED !== "true") {
    for (const row of rows) summaries.set(row.id, { status: "disabled" });
    return summaries;
  }
  try {
    const jobs = await db.prepare(`SELECT * FROM community_ai_moderation WHERE submission_id IN
      (${rows.map(() => "?").join(",")})`).bind(...rows.map(row => row.id)).all<Job>();
    const byId = new Map(jobs.results?.map(job => [job.submission_id, job]));
    for (const row of rows) {
      const job = byId.get(row.id);
      if (!job || job.recipe_checksum !== row.recipe_checksum || job.policy !== policy || job.model !== model) {
        summaries.set(row.id, { status: "pending", errorCode: "screening_required" });
        continue;
      }
      const checks: Check[] = JSON.parse(job.results_json);
      const categories = checks.flatMap(c => Object.entries(c.verdict?.categories ?? {}).filter(([, flag]) => flag).map(([k]) => k));
      summaries.set(row.id, {
        status: job.status, provider: job.provider, model: job.model, dryRun: !!job.dry_run,
        flagged: checks.some(c => c.verdict?.flagged) ? true : job.status === "clear" ? false : null,
        categories: [...new Set(categories)], imagesExpected: job.images_expected, imagesChecked: job.images_checked,
        completedAt: job.completed_at, errorCode: job.error_code, retryAfter: job.retry_after,
        stale: job.status === "processing" && Date.parse(job.updated_at) <= Date.now() - leaseMs,
        ...(detail ? { checks, attempt: job.attempt, policy: job.policy, updatedAt: job.updated_at } : {}),
      });
    }
  } catch {
    for (const row of rows) summaries.set(row.id, { status: "error", errorCode: "storage_unavailable" });
  }
  return summaries;
}
