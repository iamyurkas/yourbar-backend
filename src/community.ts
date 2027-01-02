import { dashboardPage, dashboardQuery } from "./dashboard.js";
import { manualReview, retry, schedule, summaries, type Background } from "./moderation-jobs.js";
import { model, policy, type ModerationEnv } from "./moderation.js";
import { AuthError, getOptionalUser, requireAdmin, requireUser, type AuthEnv, type AuthenticatedUser } from "./auth.js";
import type { D1Database } from "./d1.js";
import { isJsonContentType, jsonError, jsonResponse } from "./http.js";
import { recipeChecksum } from "./checksum.js";
import { validateRecipeSharePayloadV1, type CommunityRecipeListItemDTO, type RecipeSharePayloadV1, type RecipeTag } from "./schema.js";

export interface CommunityEnv extends AuthEnv, ModerationEnv {
  YOURBAR_DB?: D1Database;
  COMMUNITY_FEATURE_ENABLED?: string;
  COMMUNITY_SUBMISSIONS_ENABLED?: string;
  COMMUNITY_ADMIN_ENABLED?: string;
  COMMUNITY_PUBLIC_FEED_ENABLED?: string;
  MAX_RECIPE_PAYLOAD_BYTES?: string;
  PUBLIC_BASE_URL?: string;
}

type SubmissionRow = {
  id: string; submitter_user_id: string; author_google_login: string; payload_json: string; recipe_checksum: string;
  status: "pending" | "approved" | "rejected"; rejection_reason: string | null; moderator_notes: string | null;
  created_at: string; reviewed_at: string | null; reviewed_by: string | null;
  target_recipe_id: string | null; base_recipe_checksum: string | null;
};

type RecipeRow = {
  id: string; submission_id: string; author_user_id: string | null; author_google_login: string; payload_json: string; recipe_checksum: string;
  status: "published" | "hidden"; save_count: number; rating_count: number; rating_sum: number;
  name_normalized: string; search_tokens_json: string; tag_ids_json: string; method_ids_json: string;
  random_key: string; published_at: string; updated_at: string;
  current_user_saved?: number | null; current_user_rating?: number | null; rating_owner?: string | null;
};

const SORTS = new Set(["newest", "topRated", "mostSaved", "alphabetical", "random"]);
const SUBMISSION_STATUSES = new Set(["pending", "approved", "rejected"]);

function enabled(value: string | undefined): boolean { return value === "true"; }
function db(env: CommunityEnv): D1Database | Response {
  return env.YOURBAR_DB ?? jsonError("feature_disabled", "Community storage is not configured", 404);
}
function maxPayloadBytes(env: CommunityEnv): number {
  const parsed = Number(env.MAX_RECIPE_PAYLOAD_BYTES);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 65_536;
}
function normalize(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
}
function tagId(tag: RecipeTag): string { return typeof tag === "string" ? tag : tag.id; }
function methodIds(payload: RecipeSharePayloadV1): string[] {
  const recipe = payload.recipe;
  const values = [recipe.methodId];
  if (typeof recipe.method === "object" && !Array.isArray(recipe.method)) values.push(recipe.method.id);
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}
function searchable(payload: RecipeSharePayloadV1): { name: string; tokens: string[]; tags: string[]; methods: string[] } {
  const recipe = payload.recipe;
  const tokens = [recipe.name, recipe.description, recipe.garnish, recipe.methodName, recipe.glasswareName,
    ...recipe.ingredients.flatMap((ingredient) => [ingredient.name, ingredient.description, ...(ingredient.synonyms ?? [])]),
    ...(recipe.tags ?? []).map((tag) => typeof tag === "string" ? tag : `${tag.id} ${tag.name}`),
  ].filter((value): value is string => typeof value === "string").map(normalize).filter(Boolean);
  return { name: normalize(recipe.name), tokens: [...new Set(tokens)], tags: [...new Set((recipe.tags ?? []).map(tagId))], methods: methodIds(payload) };
}
function randomKey(): string { return String(crypto.getRandomValues(new Uint32Array(1))[0] ?? 0); }
function id(prefix: string): string { return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`; }
function parseJson<T>(value: string): T { return JSON.parse(value) as T; }
function average(row: RecipeRow): number { return row.rating_count > 0 ? row.rating_sum / row.rating_count : 0; }
function baseUrl(env: CommunityEnv): string | undefined { return env.PUBLIC_BASE_URL?.replace(/\/+$/, ""); }
function recipeDto(row: RecipeRow, env: CommunityEnv): CommunityRecipeListItemDTO {
  const root = baseUrl(env);
  return {
    id: row.id,
    recipe: parseJson<RecipeSharePayloadV1>(row.payload_json).recipe,
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    recipeChecksum: row.recipe_checksum,
    saveCount: row.save_count,
    ratingCount: row.rating_count,
    ratingSum: row.rating_sum,
    averageRating: average(row),
    isSavedByCurrentUser: Boolean(row.current_user_saved),
    currentUserRating: row.current_user_rating ?? null,
    ...(root ? { shareUrl: `${root}/api/community/recipes/${row.id}`, publicUrl: `${root}/api/community/recipes/${row.id}` } : {}),
    source: { kind: "community" as const, submissionId: row.submission_id },
    author: { googleLogin: row.author_google_login },
  };
}
function ratingSummary(row: RecipeRow) {
  return {
    saveCount: row.save_count,
    ratingCount: row.rating_count,
    ratingSum: row.rating_sum,
    averageRating: average(row),
  };
}
function submissionDto(row: SubmissionRow, includePayload = false, targetRecipe: RecipeRow | null = null) {
  return {
    id: row.id, status: row.status, createdAt: row.created_at, recipeChecksum: row.recipe_checksum,
    googleLogin: row.author_google_login, submissionType: row.target_recipe_id ? "update" : "create",
    targetRecipeId: row.target_recipe_id, baseRecipeChecksum: row.base_recipe_checksum,
    ...(includePayload ? {
      submitterUserId: row.submitter_user_id, recipe: parseJson<RecipeSharePayloadV1>(row.payload_json).recipe,
      rejectionReason: row.rejection_reason, moderatorNotes: row.moderator_notes,
      reviewedAt: row.reviewed_at, reviewedBy: row.reviewed_by,
      publishedRecipe: targetRecipe ? {
        id: targetRecipe.id,
        status: targetRecipe.status,
        recipeChecksum: targetRecipe.recipe_checksum,
        updatedAt: targetRecipe.updated_at,
        ...ratingSummary(targetRecipe),
        recipe: parseJson<RecipeSharePayloadV1>(targetRecipe.payload_json).recipe,
      } : null,
    } : {}),
  };
}
async function jsonBody(request: Request, env: CommunityEnv): Promise<unknown | Response> {
  if (!isJsonContentType(request.headers.get("Content-Type"))) return jsonError("unsupported_media_type", "Content-Type must be application/json", 415);
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxPayloadBytes(env)) return jsonError("payload_too_large", "Request body is too large", 413);
  try { return JSON.parse(text) as unknown; } catch { return jsonError("invalid_json", "Request body is not valid JSON", 400); }
}
function object(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function login(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 320 ? trimmed : null;
}
function positiveLimit(value: string | null): number {
  if (!value) return 20;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 50) : 20;
}
function encodeCursor(offset: number, fingerprint: string): string {
  return btoa(JSON.stringify({ offset, fingerprint })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeCursor(value: string | null, fingerprint: string): number | Response {
  if (!value) return 0;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="))) as { offset?: unknown; fingerprint?: unknown };
    if (!Number.isInteger(decoded.offset) || Number(decoded.offset) < 0 || decoded.fingerprint !== fingerprint) throw new Error();
    return Number(decoded.offset);
  } catch { return jsonError("validation_failed", "cursor is invalid for this query", 400); }
}
function csv(value: string | null): string[] { return [...new Set((value ?? "").split(",").map((item) => item.trim()).filter(Boolean))]; }
function seedNumber(seed: string): number {
  let hash = 2166136261;
  for (const character of seed) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
}
async function optionalUser(request: Request, env: CommunityEnv): Promise<AuthenticatedUser | null | Response> {
  try { return await getOptionalUser(request, env); } catch (error) { return error instanceof AuthError ? error.response : jsonError("unauthorized", "Invalid authentication", 401); }
}
// Legacy publications may have a submission owner but no author_user_id.
// Opaque subjects are case-sensitive. Only Google login keys are folded.
const ratingOwner = `COALESCE(NULLIF(r.author_user_id, ''),
  (SELECT submitter_user_id FROM community_submissions WHERE id=r.submission_id), '')`;
const excludeAuthorSql = `x.user_id <> ${ratingOwner}
  AND lower(trim(x.user_id)) <> ('google:' || lower(trim(r.author_google_login)))`;
const readerRatingSql = `(SELECT rating FROM community_recipe_ratings x
  WHERE x.recipe_id = r.id AND x.user_id = ? AND ${excludeAuthorSql})`;

function isRatingAuthor(recipe: RecipeRow, user: AuthenticatedUser): boolean {
  const login = recipe.author_google_login.trim().toLowerCase();
  return user.id === (recipe.rating_owner ?? recipe.author_user_id) ||
    user.id.trim().toLowerCase() === "google:" + login || user.email?.trim().toLowerCase() === login;
}

function recountRatings(database: D1Database, recipeId: string, now: string, requireChange = false) {
  return database.prepare(`UPDATE community_recipes AS r SET
    (rating_count, rating_sum) = (SELECT COUNT(*), COALESCE(SUM(x.rating), 0)
      FROM community_recipe_ratings x WHERE x.recipe_id=r.id AND ${excludeAuthorSql}),
    updated_at=? WHERE r.id=?${requireChange ? " AND changes()=1" : ""}`).bind(now, recipeId);
}

async function publishedRecipe(database: D1Database, recipeId: string, user: AuthenticatedUser | null): Promise<RecipeRow | null> {
  const statement = database.prepare(`SELECT r.*,
    ${user ? "EXISTS(SELECT 1 FROM community_recipe_saves s WHERE s.recipe_id = r.id AND s.user_id = ?)" : "0"} AS current_user_saved,
    ${user ? readerRatingSql : "NULL"} AS current_user_rating, ${ratingOwner} AS rating_owner
    FROM community_recipes r WHERE r.id = ? AND r.status = 'published'`);
  const row = await (user ? statement.bind(user.id, user.id, recipeId) : statement.bind(recipeId)).first<RecipeRow>();
  if (row && user && isRatingAuthor(row, user)) row.current_user_rating = null;
  return row;
}

async function createSubmission(request: Request, env: CommunityEnv, database: D1Database, ctx?: Background): Promise<Response> {
  if (!enabled(env.COMMUNITY_SUBMISSIONS_ENABLED)) return jsonError("feature_disabled", "Community submissions are disabled", 404);
  const body = await jsonBody(request, env);
  if (body instanceof Response) return body;
  if (!object(body)) return jsonError("validation_failed", "Request body must be an object", 400);
  const googleLogin = login(body.googleLogin);
  if (!googleLogin) return jsonError("validation_failed", "googleLogin is required for community submission", 400);
  let user: AuthenticatedUser;
  try { user = await requireUser(request, env, googleLogin); } catch (error) { return error instanceof AuthError ? error.response : jsonError("unauthorized", "A Community user identifier is required", 401); }
  const candidate = object(body.payload) ? body.payload : Object.fromEntries(Object.entries(body).filter(([key]) =>
    !["googleLogin", "userId", "submitter_user_id", "targetRecipeId", "baseRecipeChecksum"].includes(key)));
  const validation = validateRecipeSharePayloadV1(candidate);
  if (!validation.ok) return jsonError("validation_failed", "Recipe payload is invalid", 400, validation.issues);
  const checksum = await recipeChecksum(validation.value.recipe);
  const targetRecipeId = typeof body.targetRecipeId === "string" && body.targetRecipeId.trim() ? body.targetRecipeId.trim() : null;
  let targetRecipe: RecipeRow | null = null;
  if (targetRecipeId) {
    targetRecipe = await database.prepare("SELECT * FROM community_recipes WHERE id = ?").bind(targetRecipeId).first<RecipeRow>();
    if (!targetRecipe || targetRecipe.status !== "published") return jsonError("not_found", "Community recipe to update was not found", 404);
    if (targetRecipe.author_user_id ? targetRecipe.author_user_id !== user.id : targetRecipe.author_google_login.toLowerCase() !== googleLogin.toLowerCase()) {
      return jsonError("forbidden", "Only the recipe author can submit an update", 403);
    }
    const pending = await database.prepare("SELECT * FROM community_submissions WHERE target_recipe_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1").bind(targetRecipeId).first<SubmissionRow>();
    if (pending) {
      if (pending.submitter_user_id === user.id && pending.recipe_checksum === checksum) {
        return jsonResponse({ ...submissionDto(pending), duplicate: true, alreadyPublished: false });
      }
      return jsonError("pending_update_conflict", "This recipe already has an update awaiting moderation", 409, {
        targetRecipeId,
        pendingSubmissionId: pending.id,
        pendingRecipeChecksum: pending.recipe_checksum,
        submittedRecipeChecksum: checksum,
        pendingCreatedAt: pending.created_at,
      });
    }
    if (typeof body.baseRecipeChecksum === "string" && body.baseRecipeChecksum !== targetRecipe.recipe_checksum) {
      return jsonError("conflict", "The published recipe changed after it was opened for editing", 409);
    }
  }
  const now = new Date().toISOString();
  if (!targetRecipeId) {
    const pendingDuplicate = await database.prepare(`SELECT * FROM community_submissions
      WHERE submitter_user_id = ? AND recipe_checksum = ? AND target_recipe_id IS NULL AND status = 'pending'
      ORDER BY created_at DESC LIMIT 1`).bind(user.id, checksum).first<SubmissionRow>();
    if (pendingDuplicate) {
      return jsonResponse({ ...submissionDto(pendingDuplicate), duplicate: true, alreadyPublished: false });
    }
    const publishedDuplicate = await database.prepare(`SELECT * FROM community_recipes
      WHERE author_user_id = ? AND recipe_checksum = ? AND status = 'published' LIMIT 1`).bind(user.id, checksum).first<RecipeRow>();
    if (publishedDuplicate) {
      return jsonResponse({
        id: publishedDuplicate.submission_id,
        status: "approved",
        createdAt: publishedDuplicate.published_at,
        recipeChecksum: publishedDuplicate.recipe_checksum,
        googleLogin: publishedDuplicate.author_google_login,
        submissionType: "create",
        targetRecipeId: null,
        baseRecipeChecksum: null,
        recipeId: publishedDuplicate.id,
        duplicate: true,
        alreadyPublished: true,
      });
    }
  }
  const submissionId = id("sub");
  const inserted = await database.prepare(`INSERT OR IGNORE INTO community_submissions
    (id, submitter_user_id, author_google_login, payload_json, recipe_checksum, status, created_at, target_recipe_id, base_recipe_checksum)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`).bind(submissionId, user.id, googleLogin, JSON.stringify(validation.value), checksum, now, targetRecipeId, targetRecipe?.recipe_checksum ?? null).run();
  if ((inserted.meta?.changes ?? 1) === 0) {
    const duplicate = targetRecipeId
      ? await database.prepare("SELECT * FROM community_submissions WHERE target_recipe_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1").bind(targetRecipeId).first<SubmissionRow>()
      : await database.prepare(`SELECT * FROM community_submissions
        WHERE submitter_user_id = ? AND recipe_checksum = ? AND target_recipe_id IS NULL AND status = 'pending'
        ORDER BY created_at DESC LIMIT 1`).bind(user.id, checksum).first<SubmissionRow>();
    if (duplicate) return jsonResponse({ ...submissionDto(duplicate), duplicate: true, alreadyPublished: false });
    return jsonError("conflict", "An equivalent submission is already awaiting moderation", 409);
  }
  await schedule(env, database, submissionId, checksum, validation.value, ctx)
    .catch(() => console.warn("community_ai_schedule_failed"));
  return jsonResponse({ id: submissionId, status: "pending", createdAt: now, recipeChecksum: checksum, googleLogin,
    submissionType: targetRecipeId ? "update" : "create", targetRecipeId, baseRecipeChecksum: targetRecipe?.recipe_checksum ?? null,
    duplicate: false, alreadyPublished: false }, 201);
}

async function listSubmissions(url: URL, database: D1Database, env: CommunityEnv): Promise<Response> {
  const status = url.searchParams.get("status") ?? "pending";
  if (!SUBMISSION_STATUSES.has(status)) return jsonError("validation_failed", "status must be pending, approved, or rejected", 400);
  const limit = positiveLimit(url.searchParams.get("limit"));
  const dashboard = url.searchParams.has("dashboard");
  const query = dashboardQuery(url.searchParams);
  if (!query) return jsonError("validation_failed", "Invalid dashboard query", 400);
  const fingerprint = `admin:${status}:${limit}` + (dashboard ? encodeURIComponent(JSON.stringify(query)) : "");
  const offset = decodeCursor(url.searchParams.get("cursor"), fingerprint);
  if (offset instanceof Response) return offset;
  const page = dashboard ? await dashboardPage<SubmissionRow>(database, enabled(env.COMMUNITY_AI_MODERATION_ENABLED), status, query, limit, offset) : null;
  const result = page ?? (status === "approved"
    ? await database.prepare(`SELECT s.* FROM community_submissions s
      INNER JOIN community_recipes r ON r.submission_id = s.id
      WHERE s.status = 'approved' AND r.status = 'published'
      ORDER BY s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`).bind(limit + 1, offset).all<SubmissionRow>()
    : await database.prepare("SELECT * FROM community_submissions WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?")
      .bind(status, limit + 1, offset).all<SubmissionRow>());
  const rows = result.results ?? [];
  const pageRows = rows.slice(0, limit);
  const ai = await summaries(env, database, pageRows);
  const targets = new Map<string, RecipeRow>();
  if (status === "approved" && pageRows.length) {
    const result = await database.prepare(`SELECT * FROM community_recipes WHERE submission_id IN (${pageRows.map(() => "?").join(",")})`)
      .bind(...pageRows.map(row => row.id)).all<RecipeRow>();
    for (const target of result.results ?? []) targets.set(target.submission_id, target);
  }
  const hasMore = rows.length > limit;
  return jsonResponse({
    counts: page?.counts,
    items: pageRows.map(row => ({ ...submissionDto(row, true, targets.get(row.id) ?? null), aiModeration: ai.get(row.id) })),
    nextCursor: hasMore ? encodeCursor(offset + limit, fingerprint) : null,
  });
}

async function getSubmission(submissionId: string, database: D1Database, env: CommunityEnv): Promise<Response> {
  const row = await database.prepare("SELECT * FROM community_submissions WHERE id = ?").bind(submissionId).first<SubmissionRow>();
  if (!row) return jsonError("not_found", "Community submission was not found", 404);
  const target = row.target_recipe_id
    ? await database.prepare("SELECT * FROM community_recipes WHERE id = ?").bind(row.target_recipe_id).first<RecipeRow>()
    : await database.prepare("SELECT * FROM community_recipes WHERE submission_id = ?").bind(row.id).first<RecipeRow>();
  const review = await manualReview(env, database, row);
  return jsonResponse({ ...submissionDto(row, true, target), aiModeration: review.ai, reviewVersion: review.reviewVersion });
}

async function deletePublishedRecipe(database: D1Database, recipeId: string, adminId: string): Promise<Response> {
  const row = await database.prepare("SELECT * FROM community_recipes WHERE id = ?").bind(recipeId).first<RecipeRow>();
  if (!row) return jsonError("not_found", "Community recipe was not found", 404);
  if (row.status === "hidden") return jsonResponse({ recipeId, status: "hidden", deleted: true, alreadyDeleted: true });
  const now = new Date().toISOString();
  const reason = `Published recipe removed by administrator ${adminId}`;
  await database.batch([
    database.prepare("UPDATE community_recipes SET status = 'hidden', updated_at = ? WHERE id = ? AND status = 'published'").bind(now, recipeId),
    database.prepare(`UPDATE community_submissions SET status = 'rejected', rejection_reason = ?, reviewed_at = ?, reviewed_by = ?
      WHERE target_recipe_id = ? AND status = 'pending'`).bind(reason, now, adminId, recipeId),
  ]);
  return jsonResponse({ recipeId, status: "hidden", deleted: true, alreadyDeleted: false });
}

async function deleteRejectedSubmission(database: D1Database, submissionId: string): Promise<Response> {
  const row = await database.prepare("SELECT * FROM community_submissions WHERE id = ?").bind(submissionId).first<SubmissionRow>();
  if (!row) return jsonError("not_found", "Community submission was not found", 404);
  if (row.status !== "rejected") return jsonError("conflict", "Only rejected submissions can be permanently deleted", 409);
  const published = await database.prepare("SELECT id FROM community_recipes WHERE submission_id = ?").bind(submissionId).first<{ id: string }>();
  if (published) return jsonError("conflict", "A submission linked to a Community recipe cannot be permanently deleted", 409);
  await database.batch([
    database.prepare("DELETE FROM admin_moderation_events WHERE submission_id = ?").bind(submissionId),
    database.prepare("DELETE FROM community_submissions WHERE id = ? AND status = 'rejected'").bind(submissionId),
  ]);
  return jsonResponse({ submissionId, deleted: true });
}

async function moderate(request: Request, env: CommunityEnv, database: D1Database, submissionId: string, adminId: string): Promise<Response> {
  const body = await jsonBody(request, env);
  if (body instanceof Response) return body;
  if (!object(body) || (body.action !== "approve" && body.action !== "reject")) return jsonError("validation_failed", "action must be approve or reject", 400);
  const row = await database.prepare("SELECT * FROM community_submissions WHERE id = ?").bind(submissionId).first<SubmissionRow>();
  if (!row) return jsonError("not_found", "Community submission was not found", 404);
  if (row.status !== "pending") return jsonError("conflict", "Community submission has already been reviewed", 409);
  const now = new Date().toISOString();
  const notes = typeof body.moderatorNotes === "string" ? body.moderatorNotes.slice(0, 2000) : null;
  const reason = typeof body.rejectionReason === "string" ? body.rejectionReason.slice(0, 2000) : null;
  const eventId = id("audit");
  if (body.action === "reject") {
    const writes = await database.batch([
      database.prepare("UPDATE community_submissions SET status = 'rejected', rejection_reason = ?, moderator_notes = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ? AND status = 'pending'").bind(reason, notes, now, adminId, submissionId),
      database.prepare("INSERT INTO admin_moderation_events (id, admin_user_id, created_at, action, submission_id, recipe_id, moderator_notes, rejection_reason) SELECT ?, ?, ?, 'reject', ?, NULL, ?, ? WHERE changes()=1").bind(eventId, adminId, now, submissionId, notes, reason),
    ]);
    if (writes[0]?.meta?.changes !== 1) return jsonError("conflict", "Another moderator already reviewed this submission", 409);
    const updated = { ...row, status: "rejected" as const, rejection_reason: reason, moderator_notes: notes, reviewed_at: now, reviewed_by: adminId };
    return jsonResponse(submissionDto(updated, true));
  }
  const review = await manualReview(env, database, row);
  if (body.reviewVersion !== review.reviewVersion || review.ai.screeningActive)
    return jsonError("conflict", "Screening is active or the review changed. Refresh before approving.", 409);
  if (review.ai.flagged && body.acknowledgedReviewVersion !== review.reviewVersion)
    return jsonError("conflict", "Acknowledge safety findings for this review before approving", 409);
  return approve(database, row, adminId, notes, { review });
}

async function bulkApprove(request: Request, env: CommunityEnv, database: D1Database, adminId: string) {
  const body = await jsonBody(request, env);
  if (body instanceof Response) return body;
  if (!object(body) || !Array.isArray(body.items) || !body.items.length || body.items.length > 8 ||
      !body.items.every(i => object(i) && typeof i.id === "string" && typeof i.recipeChecksum === "string" &&
        typeof i.approvalVersion === "string") || new Set(body.items.map(i => i.id)).size !== body.items.length)
    return jsonError("validation_failed", "Select 1 to 8 distinct submissions with their review versions", 400);
  const ids = body.items.map(i => i.id);
  const rows = (await database.prepare(`SELECT * FROM community_submissions WHERE id IN (${ids.map(() => "?").join(",")})`)
    .bind(...ids).all<SubmissionRow>()).results ?? [];
  const ai = await summaries(env, database, rows);
  const results = [];
  for (const item of body.items) {
    const row = rows.find(r => r.id === item.id);
    const version = ai.get(item.id)?.approvalVersion;
    if (!row || row.target_recipe_id || !version || version !== item.approvalVersion ||
        row.recipe_checksum !== item.recipeChecksum || await recipeChecksum(JSON.parse(row.payload_json).recipe) !== row.recipe_checksum) {
      results.push({ id: item.id, approved: false, reason: "Changed or ineligible" });
      continue;
    }
    try {
      const response = await approve(database, row, adminId, null, { version });
      results.push({ id: item.id, approved: response.ok, reason: response.ok ? undefined : "Review changed" });
    } catch { results.push({ id: item.id, approved: false, reason: "Publication failed" }); }
  }
  return jsonResponse({ results });
}

async function approve(database: D1Database, row: SubmissionRow, adminId: string, notes: string | null,
  decision: { version: string } | { review: Awaited<ReturnType<typeof manualReview>> }) {
  const version = "version" in decision ? decision.version : undefined;
  const review = "review" in decision ? decision.review : undefined;
  const submissionId = row.id;
  const eventId = id("audit");
  const now = new Date().toISOString();
  const payload = parseJson<RecipeSharePayloadV1>(row.payload_json);
  const search = searchable(payload);
  const targetRecipe = row.target_recipe_id
    ? await database.prepare("SELECT * FROM community_recipes WHERE id = ?").bind(row.target_recipe_id).first<RecipeRow>()
    : null;
  if (row.target_recipe_id && !targetRecipe) return jsonError("conflict", "The recipe being updated no longer exists", 409);
  if (targetRecipe && targetRecipe.recipe_checksum !== row.base_recipe_checksum) {
    return jsonError("conflict", "The published recipe changed while this update was awaiting moderation", 409);
  }
  const recipeId = row.target_recipe_id ?? `recipe_${submissionId}`;
  const recipeMutation = targetRecipe
    ? database.prepare(`UPDATE community_recipes SET submission_id = ?, author_user_id = ?, author_google_login = ?, payload_json = ?,
      recipe_checksum = ?, status = 'published', name_normalized = ?, search_tokens_json = ?, tag_ids_json = ?,
      method_ids_json = ?, updated_at = ? WHERE id = ? AND recipe_checksum = ? AND changes()=1`)
      .bind(submissionId, row.submitter_user_id, row.author_google_login, row.payload_json, row.recipe_checksum, search.name, JSON.stringify(search.tokens),
        JSON.stringify(search.tags), JSON.stringify(search.methods), now, recipeId, row.base_recipe_checksum)
    : database.prepare(`INSERT INTO community_recipes
      (id, submission_id, author_user_id, author_google_login, payload_json, recipe_checksum, status, name_normalized, search_tokens_json, tag_ids_json, method_ids_json, random_key, published_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?, ? WHERE changes()=1`)
      .bind(recipeId, submissionId, row.submitter_user_id, row.author_google_login, row.payload_json, row.recipe_checksum, search.name, JSON.stringify(search.tokens),
        JSON.stringify(search.tags), JSON.stringify(search.methods), randomKey(), now, now);
  // D1 batches are transactional. Chain each write to the preceding change so a
  // lost compare-and-swap cannot publish or create an audit event.
  const guard = version ? ` AND target_recipe_id IS NULL AND EXISTS (
    SELECT 1 FROM community_ai_moderation a WHERE a.submission_id=community_submissions.id
    AND a.recipe_checksum=community_submissions.recipe_checksum AND a.status='clear'
    AND a.policy=? AND a.model=? AND a.attempt || ':' || a.completed_at=?
    AND a.error_code IS NULL AND a.images_expected=a.images_checked AND a.findings_json='{}'
    AND NOT EXISTS (SELECT 1 FROM json_each(a.results_json) c
      WHERE json_extract(c.value,'$.verdict.flagged') IS NOT 0 OR json_extract(c.value,'$.error') IS NOT NULL))`
    : targetRecipe ? " AND EXISTS (SELECT 1 FROM community_recipes WHERE id=? AND recipe_checksum=? AND status='published')" : "";
  const guardArgs = version ? [policy, model, version] : targetRecipe ? [recipeId, row.base_recipe_checksum] : [];
  const ownerChanged = targetRecipe && (targetRecipe.author_user_id !== row.submitter_user_id ||
    targetRecipe.author_google_login.trim().toLowerCase() !== row.author_google_login.trim().toLowerCase());
  const writes = await database.batch([
    database.prepare(`UPDATE community_submissions SET status = 'approved', moderator_notes = ?, reviewed_at = ?, reviewed_by = ?
      WHERE id = ? AND status = 'pending' AND recipe_checksum=? AND payload_json=? AND target_recipe_id IS ? AND base_recipe_checksum IS ?
        AND author_google_login=? AND submitter_user_id=?${guard}${review ? ' AND ' + review.where : ''}`)
      .bind(notes, now, adminId, submissionId, row.recipe_checksum, row.payload_json, row.target_recipe_id, row.base_recipe_checksum,
        row.author_google_login, row.submitter_user_id, ...guardArgs, ...(review?.values ?? [])),
    recipeMutation,
    database.prepare(`INSERT INTO admin_moderation_events (id, admin_user_id, created_at, action, submission_id, recipe_id, moderator_notes, rejection_reason)
      SELECT ?, ?, ?, 'approve', ?, ?, ?, NULL WHERE changes()=1`).bind(eventId, adminId, now, submissionId, recipeId, notes),
    ...(ownerChanged ? [recountRatings(database, recipeId, now, true)] : []),
  ]);
  if (writes[0]?.meta?.changes !== 1) return jsonError("conflict", "Review changed. Refresh the queue.", 409);
  return jsonResponse({ ...submissionDto({ ...row, status: "approved", moderator_notes: notes, reviewed_at: now, reviewed_by: adminId }, true, targetRecipe), recipeId });
}

async function listRecipes(request: Request, env: CommunityEnv, database: D1Database, url: URL): Promise<Response> {
  if (env.COMMUNITY_PUBLIC_FEED_ENABLED !== undefined && !enabled(env.COMMUNITY_PUBLIC_FEED_ENABLED)) return jsonError("feature_disabled", "Community feed is disabled", 404);
  const userResult = await optionalUser(request, env);
  if (userResult instanceof Response) return userResult;
  const user = userResult;
  const sort = url.searchParams.get("sort") ?? "newest";
  if (!SORTS.has(sort)) return jsonError("validation_failed", "sort must be newest, topRated, mostSaved, alphabetical, or random", 400);
  const seed = url.searchParams.get("seed") ?? "default";
  const limit = positiveLimit(url.searchParams.get("limit"));
  const query = normalize(url.searchParams.get("q") ?? "");
  const tags = csv(url.searchParams.get("tagIds"));
  const methods = csv(url.searchParams.get("methodIds"));
  const savedByMe = url.searchParams.get("savedByMe") === "true";
  if (savedByMe && !user) return jsonError("unauthorized", "Authentication is required for savedByMe", 401);
  const fingerprint = JSON.stringify({ sort, seed, limit, query, tags, methods, savedByMe });
  const offset = decodeCursor(url.searchParams.get("cursor"), fingerprint);
  if (offset instanceof Response) return offset;
  const where = ["r.status = 'published'"];
  const values: unknown[] = [];
  if (query) { where.push("(r.name_normalized LIKE ? ESCAPE '\\' OR r.search_tokens_json LIKE ? ESCAPE '\\')"); const escaped = query.replace(/[\\%_]/g, "\\$&"); values.push(`%${escaped}%`, `%${escaped}%`); }
  for (const tag of tags) { where.push("r.tag_ids_json LIKE ?"); values.push(`%${JSON.stringify(tag)}%`); }
  for (const method of methods) { where.push("r.method_ids_json LIKE ?"); values.push(`%${JSON.stringify(method)}%`); }
  if (savedByMe && user) { where.push("EXISTS(SELECT 1 FROM community_recipe_saves mine WHERE mine.recipe_id = r.id AND mine.user_id = ?)"); values.push(user.id); }
  const order = sort === "topRated" ? "CASE WHEN r.rating_count=0 THEN 0 ELSE CAST(r.rating_sum AS REAL)/r.rating_count END DESC, r.rating_count DESC, r.id DESC"
    : sort === "mostSaved" ? "r.save_count DESC, r.published_at DESC, r.id DESC"
    : sort === "alphabetical" ? "r.name_normalized ASC, r.id ASC"
    : sort === "random" ? "ABS((CAST(r.random_key AS INTEGER) * 1103515245 + ?) % 2147483647), r.id" : "r.published_at DESC, r.id DESC";
  const selectValues: unknown[] = [];
  const savedSql = user ? "EXISTS(SELECT 1 FROM community_recipe_saves s WHERE s.recipe_id=r.id AND s.user_id=?)" : "0";
  const ratingSql = user ? readerRatingSql : "NULL";
  if (user) selectValues.push(user.id, user.id);
  if (sort === "random") values.push(seedNumber(seed));
  values.push(limit + 1, offset);
  const result = await database.prepare(`SELECT r.*, ${savedSql} AS current_user_saved, ${ratingSql} AS current_user_rating, ${user ? ratingOwner : "NULL"} AS rating_owner
    FROM community_recipes r WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...selectValues, ...values).all<RecipeRow>();
  const rows = result.results ?? [];
  const hasMore = rows.length > limit;
  if (user) for (const row of rows) if (isRatingAuthor(row, user)) row.current_user_rating = null;
  return jsonResponse({ items: rows.slice(0, limit).map((row) => recipeDto(row, env)), nextCursor: hasMore ? encodeCursor(offset + limit, fingerprint) : null });
}

async function saveRecipe(request: Request, env: CommunityEnv, database: D1Database, recipeId: string, remove: boolean): Promise<Response> {
  let user: AuthenticatedUser;
  try { user = await requireUser(request, env); } catch (error) { return error instanceof AuthError ? error.response : jsonError("unauthorized", "Authentication is required", 401); }
  const existing = await publishedRecipe(database, recipeId, user);
  if (!existing) return jsonError("not_found", "Community recipe was not found", 404);
  const now = new Date().toISOString();
  const mutation = remove
    ? database.prepare("DELETE FROM community_recipe_saves WHERE recipe_id = ? AND user_id = ?").bind(recipeId, user.id)
    : database.prepare("INSERT OR IGNORE INTO community_recipe_saves (recipe_id, user_id, created_at) VALUES (?, ?, ?)").bind(recipeId, user.id, now);
  await database.batch([
    mutation,
    database.prepare(`UPDATE community_recipes
      SET save_count = (SELECT COUNT(*) FROM community_recipe_saves WHERE recipe_id = ?), updated_at = ?
      WHERE id = ?`).bind(recipeId, now, recipeId),
  ]);
  const updated = await publishedRecipe(database, recipeId, user);
  if (!updated) return jsonError("not_found", "Community recipe was not found", 404);
  if (remove) return jsonResponse({ recipeId, saved: false, saveCount: updated.save_count });
  const dto = recipeDto(updated, env);
  return jsonResponse({ recipeId, saved: true, saveCount: updated.save_count, communityRecipe: dto, import: { kind: "yourbar.communityRecipeImport", sourceCommunityRecipeId: recipeId, recipe: dto.recipe } });
}

async function rateRecipe(request: Request, env: CommunityEnv, database: D1Database, recipeId: string, remove: boolean): Promise<Response> {
  let user: AuthenticatedUser;
  try { user = await requireUser(request, env); } catch (error) { return error instanceof AuthError ? error.response : jsonError("unauthorized", "Authentication is required", 401); }
  const recipe = await publishedRecipe(database, recipeId, user);
  if (!recipe) return jsonError("not_found", "Community recipe was not found", 404);
  // Allow removal of a legacy self-rating but never create or replace one.
  if (!remove && isRatingAuthor(recipe, user)) {
    return jsonError("author_rating_forbidden", "Authors cannot rate their own Community recipes", 403);
  }
  const now = new Date().toISOString();
  let mutation;
  if (remove) {
    mutation = database.prepare("DELETE FROM community_recipe_ratings WHERE recipe_id = ? AND user_id = ?").bind(recipeId, user.id);
    if (env.COMMUNITY_USER_AUTH_MODE === "unverified" && user.id.startsWith("google:") && isRatingAuthor(recipe, user)) {
      mutation = database.prepare("DELETE FROM community_recipe_ratings WHERE recipe_id=? AND lower(trim(user_id))=?")
        .bind(recipeId, user.id.toLowerCase());
    }
  } else {
    const body = await jsonBody(request, env);
    if (body instanceof Response) return body;
    if (!object(body) || !Number.isInteger(body.rating) || Number(body.rating) < 1 || Number(body.rating) > 5) return jsonError("validation_failed", "rating must be an integer from 1 to 5", 400);
    // Fence the upsert against a publication change during request parsing.
    mutation = database.prepare(`INSERT INTO community_recipe_ratings (recipe_id, user_id, rating, created_at, updated_at)
      SELECT ?, ?, ?, ?, ? FROM community_recipes r
      WHERE r.id=? AND r.status='published' AND r.submission_id=?
        AND r.author_user_id IS ? AND r.author_google_login=? AND ${ratingOwner}=?
      ON CONFLICT(recipe_id, user_id) DO UPDATE SET rating=excluded.rating, updated_at=excluded.updated_at`)
      .bind(recipeId, user.id, body.rating, now, now, recipeId, recipe.submission_id, recipe.author_user_id,
        recipe.author_google_login, recipe.rating_owner ?? recipe.author_user_id ?? "");
  }
  const writes = await database.batch([mutation, recountRatings(database, recipeId, now, !remove)]);
  const updated = await publishedRecipe(database, recipeId, user);
  if (!updated) return jsonError("not_found", "Community recipe was not found", 404);
  if (!remove && writes[0]?.meta?.changes === 0) {
    if (isRatingAuthor(updated, user)) return jsonError("author_rating_forbidden", "Authors cannot rate their own Community recipes", 403);
    return jsonError("conflict", "Recipe changed. Refresh before rating.", 409);
  }
  return jsonResponse({ ratingCount: updated.rating_count, ratingSum: updated.rating_sum, averageRating: average(updated), currentUserRating: updated.current_user_rating ?? null });
}

export async function handleCommunityRequest(request: Request, env: CommunityEnv, path: string, url: URL, ctx?: Background): Promise<Response | null> {
  const isCommunity = path.startsWith("/api/community/") || path.startsWith("/api/admin/community/");
  if (!isCommunity) return null;
  if (!enabled(env.COMMUNITY_FEATURE_ENABLED)) return jsonError("feature_disabled", "Community feature is disabled", 404);
  const database = db(env);
  if (database instanceof Response) return database;

  if (path === "/api/community/submissions") return request.method === "POST" ? createSubmission(request, env, database, ctx) : jsonError("method_not_allowed", "Method not allowed", 405);
  if (path.startsWith("/api/admin/community/")) {
    if (!enabled(env.COMMUNITY_ADMIN_ENABLED)) return jsonError("feature_disabled", "Community administration is disabled", 404);
    let admin;
    try { admin = await requireAdmin(request, env); } catch (error) { return error instanceof AuthError ? error.response : jsonError("unauthorized", "Administrator authentication is required", 401); }
    if (path === "/api/admin/community/submissions") return request.method === "GET" ? listSubmissions(url, database, env) : jsonError("method_not_allowed", "Method not allowed", 405);
    if (path === "/api/admin/community/submissions/bulk-approve") return request.method === "POST"
      ? bulkApprove(request, env, database, admin.id) : jsonError("method_not_allowed", "Method not allowed", 405);
    const retryMatch = path.match(/^\/api\/admin\/community\/submissions\/([^/]+)\/ai-moderation\/retry$/);
    if (retryMatch?.[1]) return request.method === "POST" ? retry(env, database, retryMatch[1], ctx)
      : jsonError("method_not_allowed", "Method not allowed", 405);
    const recipeMatch = path.match(/^\/api\/admin\/community\/recipes\/([^/]+)$/);
    if (recipeMatch?.[1]) {
      if (request.method === "DELETE") return deletePublishedRecipe(database, recipeMatch[1], admin.id);
      return jsonError("method_not_allowed", "Method not allowed", 405);
    }
    const match = path.match(/^\/api\/admin\/community\/submissions\/([^/]+)$/);
    if (match?.[1]) {
      if (request.method === "GET") return getSubmission(match[1], database, env);
      if (request.method === "PATCH") return moderate(request, env, database, match[1], admin.id);
      if (request.method === "DELETE") return deleteRejectedSubmission(database, match[1]);
      return jsonError("method_not_allowed", "Method not allowed", 405);
    }
  }
  if (path === "/api/community/recipes") return request.method === "GET" ? listRecipes(request, env, database, url) : jsonError("method_not_allowed", "Method not allowed", 405);
  const action = path.match(/^\/api\/community\/recipes\/([^/]+)\/(save|rating)$/);
  if (action?.[1] && action[2] === "save") {
    if (request.method === "POST") return saveRecipe(request, env, database, action[1], false);
    if (request.method === "DELETE") return saveRecipe(request, env, database, action[1], true);
    return jsonError("method_not_allowed", "Method not allowed", 405);
  }
  if (action?.[1] && action[2] === "rating") {
    if (request.method === "PUT") return rateRecipe(request, env, database, action[1], false);
    if (request.method === "DELETE") return rateRecipe(request, env, database, action[1], true);
    return jsonError("method_not_allowed", "Method not allowed", 405);
  }
  const detail = path.match(/^\/api\/community\/recipes\/([^/]+)$/);
  if (detail?.[1]) {
    if (request.method !== "GET") return jsonError("method_not_allowed", "Method not allowed", 405);
    if (env.COMMUNITY_PUBLIC_FEED_ENABLED !== undefined && !enabled(env.COMMUNITY_PUBLIC_FEED_ENABLED)) return jsonError("feature_disabled", "Community feed is disabled", 404);
    const userResult = await optionalUser(request, env);
    if (userResult instanceof Response) return userResult;
    const row = await publishedRecipe(database, detail[1], userResult);
    return row ? jsonResponse(recipeDto(row, env)) : jsonError("not_found", "Community recipe was not found", 404);
  }
  return jsonError("not_found", "Route not found", 404);
}
