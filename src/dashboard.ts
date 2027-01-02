import type { D1Database } from "./d1.js";
import { model, policy } from "./moderation.js";

// Only fixed SQL fragments are interpolated. Findings survive retries, including
// attempts whose status alone would put them in another queue.
const filters = {
  all: "1", clear: "phase='clear' AND NOT video AND NOT flagged",
  flagged: "flagged", historical: "historical",
  incomplete: "phase='incomplete' OR (phase='clear' AND video AND NOT flagged)",
  pending: "phase IN ('pending','disabled')", processing: "phase='processing'",
  error: "phase='error'", video: "video", create: "target_recipe_id IS NULL",
  update: "target_recipe_id IS NOT NULL",
};
export function dashboardQuery(params: URLSearchParams) {
  const filter = params.get("filter") || "all";
  const sort = params.get("sort") || "newest";
  const q = (params.get("q") || "").trim();
  if (!Object.hasOwn(filters, filter) || !["oldest","newest","safety"].includes(sort) || q.length > 200) return null;
  return { filter: filter as keyof typeof filters, sort, q };
}

export async function dashboardPage<T>(db: D1Database, enabled: boolean, status: string,
  query: NonNullable<ReturnType<typeof dashboardQuery>>, limit: number, offset: number) {
  async function read(fallback: "pending" | "disabled" | "error") {
    const active = fallback === "pending";
    const current = "(a.policy=? AND a.model=?)";
    const args = active ? [policy, model, policy, model, policy, model] : [];
    const cte = `WITH raw AS (
      SELECT s.*, json_type(s.payload_json,'$.recipe.video') IS NOT NULL AS video,
      ${active ? `CASE WHEN ${current} THEN a.status ELSE 'pending' END AS phase,
        EXISTS(SELECT 1 FROM json_each(a.findings_json) f
          WHERE NOT ${current} OR json_extract(f.value,'$.attempt') < a.attempt) AS historical,
        CASE WHEN ${current} THEN a.status='flagged' OR EXISTS(
          SELECT 1 FROM json_each(a.results_json) c WHERE json_extract(c.value,'$.verdict.flagged')=1)
          ELSE 0 END AS unsafe` : `'${fallback}' AS phase, 0 AS historical, 0 AS unsafe`}
      FROM community_submissions s
      ${active ? "LEFT JOIN community_ai_moderation a ON a.submission_id=s.id AND a.recipe_checksum=s.recipe_checksum" : ""}
      WHERE s.status=?
    ), queue AS (SELECT *, (historical OR unsafe) AS flagged FROM raw)`;
    const totals = Object.entries(filters).map(([key, condition]) =>
      `COUNT(*) FILTER (WHERE ${condition}) AS "${key}"`).join(",");
    const counts = await db.prepare(`${cte} SELECT ${totals},
      (SELECT count(*) FROM community_recipes WHERE status='published') AS approved,
      (SELECT count(*) FROM community_submissions WHERE status='rejected') AS rejected FROM queue`)
      .bind(...args, "pending").first<Record<string,number>>();
    const direction = query.sort === "oldest" ? "ASC" : "DESC";
    const rows = await db.prepare(`${cte} SELECT * FROM queue WHERE (${filters[query.filter]})
      ${status === "approved" ? "AND EXISTS(SELECT 1 FROM community_recipes r WHERE r.submission_id=queue.id AND r.status='published')" : ""}
      ${query.q ? "AND (instr(lower(json_extract(payload_json,'$.recipe.name')),lower(?)) OR instr(lower(author_google_login),lower(?)))" : ""}
      ORDER BY ${query.sort === "safety" ? "flagged DESC," : ""} created_at ${direction}, id ${direction} LIMIT ? OFFSET ?`)
      .bind(...args, status, ...(query.q ? [query.q,query.q] : []), limit + 1, offset).all<T>();
    return { results: rows.results, counts };
  }
  if (!enabled) return read("disabled");
  try { return await read("pending"); }
  catch (error) {
    if (!String(error).includes("no such table: community_ai_moderation")) throw error;
    return read("error");
  }
}
