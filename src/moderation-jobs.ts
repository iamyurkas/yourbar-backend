import { bytesChecksum } from "./checksum.js";
import type { D1Database } from "./d1.js";
import { jsonError, jsonResponse } from "./http.js";
import { identifyVideo } from "./video.js";
import { content, findings, model, policy, screen, type Check, type ModerationEnv } from "./moderation.js";
import type { RecipeSharePayloadV1 } from "./schema.js";

export type Background = { waitUntil(task: Promise<unknown>): void };
type Revision = { id: string; recipe_checksum: string; payload_json: string; status: string };
type Job = {
  submission_id: string; recipe_checksum: string; policy: string; provider: string; model: string;
  status: string; attempt: number; dry_run: number; results_json: string; findings_json: string; images_expected: number;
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
      findings_json=CASE WHEN community_ai_moderation.recipe_checksum=excluded.recipe_checksum
        THEN findings_json ELSE '{}' END,
      results_json='[]', images_expected=excluded.images_expected, images_checked=0,
      updated_at=excluded.updated_at, completed_at=NULL, error_code=NULL, retry_after=NULL
    WHERE (retry_after IS NULL OR retry_after<=?)
      AND ((community_ai_moderation.status='processing' AND updated_at<=?)
        OR community_ai_moderation.status IN ('error','incomplete')
        OR community_ai_moderation.recipe_checksum<>excluded.recipe_checksum
        OR community_ai_moderation.policy<>excluded.policy OR community_ai_moderation.model<>excluded.model) RETURNING attempt`)
    .bind(policy, model, Number(env.COMMUNITY_AI_MODERATION_DRY_RUN !== "false"), lease, data.images.length,
      now, now, id, checksum, now, new Date(Date.now() - leaseMs).toISOString()).first<{ attempt: number }>();
  if (!claim) return false;
  const attempt = claim.attempt;

  async function finish() {
    const result = await screen(env, data);
    const end = new Date().toISOString();
    // Existing first observations win on conflict. Commit evidence and status
    // together, under the same lease and revision guard.
    await db.prepare(`UPDATE community_ai_moderation SET status=?, results_json=?, images_checked=?,
      findings_json=json_patch(?, findings_json),
      error_code=?, retry_after=?, updated_at=?, completed_at=?
      WHERE submission_id=? AND lease=? AND status='processing' AND EXISTS
      (SELECT 1 FROM community_submissions WHERE id=? AND recipe_checksum=?)`)
      .bind(result.status, JSON.stringify(result.checks), result.checked,
        JSON.stringify(findings(result.checks, attempt)), result.error, result.retryAfter,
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
      .first<Revision>();
    if (!row) return jsonError("not_found", "Submission not found", 404);
    if (await schedule(env, db, id, row.recipe_checksum, JSON.parse(row.payload_json), ctx)) {
      return jsonResponse({ scheduled: true }, 202);
    }
    return jsonError("not_retryable", "Check submission status, active lease and retryAfter", 409);
  } catch { return jsonError("screening_unavailable", "Check moderation storage and migration", 503); }
}

type Finding = { item: string; category: string; attempt: number; score?: number };

function summary(row: Revision, stored: Job | undefined, detail: boolean, fallback: string) {
  const recipe: RecipeSharePayloadV1["recipe"] = JSON.parse(row.payload_json).recipe;
  const video = recipe.video === undefined ? null : identifyVideo(recipe.video);
  const revision = stored?.recipe_checksum === row.recipe_checksum ? stored : undefined;
  const job = revision?.policy === policy && revision.model === model ? revision : undefined;
  const attemptStatus = job?.status ?? fallback;
  const checks: Check[] = job ? JSON.parse(job.results_json) : [];
  const historicalFindings = Object.values<Finding>(JSON.parse(revision?.findings_json ?? "{}"))
    .filter(f => !job || f.attempt < job.attempt);
  const currentFlagged = checks.some(c => c.verdict?.flagged);
  const categories = checks.flatMap(c => Object.keys(c.verdict?.categories ?? {}).filter(k => c.verdict?.categories[k]));
  const imagesExpected = job?.images_expected ?? content(recipe).images.length;
  const imagesChecked = job?.images_checked ?? 0;
  const text = checks.find(c => c.item === "text");
  const textScreened = !!text?.verdict && !text.error;
  const imageFlag = checks.some(c => c.item.startsWith("image:") && c.verdict?.flagged);
  const finished = attemptStatus === "clear" || attemptStatus === "flagged";
  const stale = attemptStatus === "processing" && !!job && Date.parse(job.updated_at) <= Date.now() - leaseMs;
  const errorCode = job ? job.error_code : fallback === "error" ? "storage_unavailable"
    : fallback === "pending" ? "screening_required" : null;
  const reasons = new Set<string>();
  if (errorCode) reasons.add(errorCode);
  for (const check of checks) if (check.error) reasons.add(check.error);
  if (imagesExpected > 3) reasons.add("image_count");
  if (currentFlagged) reasons.add("current_safety_finding");
  if (historicalFindings.length) reasons.add("historical_safety_finding");
  if (video) {
    reasons.add("video_requires_manual_review");
    if (video.kind === "unsupported") reasons.add("unsupported_video_url");
    if (video.kind === "short_link") reasons.add("unresolved_video_link");
  }
  if (stale) reasons.add("stale_attempt");
  if (attemptStatus === "disabled") reasons.add("disabled");
  const configuration = ["missing_key", "provider_auth", "storage_unavailable", "disabled", "image_origin"]
    .some(code => reasons.has(code));
  const manual = ["image_count", "image_url", "image_format", "image_checksum", "image_expired",
    "size_limit", "provider_rejected"].some(code => reasons.has(code));
  const eligible = row.status === "pending" && (stale || ["pending", "error", "incomplete"].includes(attemptStatus));
  const waiting = !!job?.retry_after && Date.parse(job.retry_after) > Date.now();
  const retryAction = !eligible ? "none" : configuration ? "configure" : waiting ? "wait" : manual ? "manual_review" : "retry";
  // The job tracks only provider work. Video review cannot reopen a completed job.
  const status = attemptStatus === "clear" ? historicalFindings.length ? "flagged" : video ? "incomplete" : "clear"
    : attemptStatus;
  return {
    approvalVersion: job && row.status === "pending" && status === "clear" && job.completed_at &&
      textScreened && !currentFlagged && !reasons.size && imagesExpected === imagesChecked &&
      imagesExpected === content(recipe).images.length && checks.length === imagesExpected + 1 &&
      checks.every(c => !c.error && c.verdict?.flagged === false && !Object.values(c.verdict.categories).some(Boolean)) &&
      Array.from({ length: imagesExpected }, (_, i) => "image:" + i).every(key => checks.some(c => c.item === key))
      ? job.attempt + ":" + job.completed_at : null,
    status, attemptStatus, provider: job?.provider, model: job?.model, dryRun: job ? !!job.dry_run : undefined,
    textScreened, textStatus: text?.verdict?.flagged ? "flagged" : textScreened ? "clear" : text?.error ? "error" : attemptStatus,
    imagesExpected, imagesChecked, allImagesScreened: imagesExpected === imagesChecked,
    imageStatus: !imagesExpected ? "not_applicable" : imageFlag ? "flagged" : imagesExpected === imagesChecked ? "clear"
      : ["processing", "disabled", "pending"].includes(attemptStatus) ? attemptStatus : "incomplete",
    hasVideo: !!video, videoStatus: video ? "pending_review" : "not_applicable",
    videoPlatform: video?.platform ?? null, videoKind: video?.kind ?? null,
    flagged: currentFlagged || historicalFindings.length ? true : status === "clear" ? false : null,
    currentFlagged: currentFlagged ? true : finished ? false : null,
    categories: [...new Set(categories)], historicalFindings,
    requiresManualReview: true, reviewReasons: [...reasons],
    completedAt: job?.completed_at ?? null, errorCode, retryAfter: job?.retry_after ?? null, stale,
    retryAction, canRetry: retryAction === "retry",
    ...(detail ? { checks, attempt: job?.attempt, policy: job?.policy, updatedAt: job?.updated_at, videoId: video?.id, videoUrl: video?.normalizedUrl } : {}),
  };
}

export async function summaries(env: ModerationEnv, db: D1Database, rows: Revision[], detail = false) {
  const jobs = new Map<string, Job>();
  let fallback = "disabled";
  if (rows.length && env.COMMUNITY_AI_MODERATION_ENABLED === "true") {
    try {
      const result = await db.prepare(`SELECT * FROM community_ai_moderation WHERE submission_id IN
        (${rows.map(() => "?").join(",")})`).bind(...rows.map(row => row.id)).all<Job>();
      for (const job of result.results ?? []) jobs.set(job.submission_id, job);
      fallback = "pending";
    } catch { fallback = "error"; }
  }
  return new Map(rows.map(row => [row.id, summary(row, jobs.get(row.id), detail, fallback)]));
}

// Keep the version and the transactional predicate on the same fields. Never
// send the stored job or SQL arguments to the client.
const reviewFields: (keyof Job)[] = [
  "recipe_checksum", "policy", "provider", "model", "status", "attempt", "dry_run",
  "results_json", "findings_json", "images_expected", "images_checked", "error_code",
  "retry_after", "updated_at", "completed_at",
];

export async function manualReview(env: ModerationEnv, db: D1Database,
  row: Revision & { target_recipe_id: string | null; base_recipe_checksum: string | null; author_google_login: string; submitter_user_id: string }) {
  const enabled = env.COMMUNITY_AI_MODERATION_ENABLED === "true";
  let job: Job | null = null;
  let missingTable = false;
  try {
    job = await db.prepare("SELECT * FROM community_ai_moderation WHERE submission_id = ?")
      .bind(row.id).first<Job>();
  } catch (error) {
    // Pre-migration installations can still review manually. Other storage
    // failures must never produce an approvable snapshot.
    if (!String(error).includes("no such table: community_ai_moderation")) throw error;
    missingTable = true;
  }
  const ai = summary(row, job ?? undefined, true, !enabled ? "disabled" : missingTable ? "error" : "pending");
  if (!enabled) {
    ai.canRetry = false;
    ai.retryAction = "none";
    ai.approvalVersion = null;
  }
  const active = job?.status === "processing" && Date.parse(job.updated_at) > Date.now() - leaseMs;
  const values = job ? reviewFields.map(field => job[field]) : [];
  const reviewVersion = await bytesChecksum(new TextEncoder().encode(JSON.stringify([
    row.id, row.recipe_checksum, row.payload_json, row.status, row.target_recipe_id, row.base_recipe_checksum,
    row.author_google_login, row.submitter_user_id, enabled, missingTable, policy, model, active, values,
  ])));
  const where = missingTable
    ? "NOT EXISTS (SELECT 1 FROM sqlite_master WHERE name='community_ai_moderation')"
    : job
      ? `EXISTS (SELECT 1 FROM community_ai_moderation a WHERE a.submission_id=community_submissions.id
         AND ${reviewFields.map(field => "a." + field + " IS ?").join(" AND ")})`
      : "NOT EXISTS (SELECT 1 FROM community_ai_moderation a WHERE a.submission_id=community_submissions.id)";
  return { ai: { ...ai, screeningActive: active }, reviewVersion, where, values };
}
