import { bytesChecksum } from "./checksum.js";
import type { RecipeImageBucket } from "./index.js";
import type { RecipeShareKV } from "./storage.js";
import type { Ingredient, IngredientDetails, RecipeSharePayloadV1, RecipeTag } from "./schema.js";
import { getImageAccessMarker } from "./storage.js";

export interface ModerationEnv {
  RECIPE_IMAGES?: RecipeImageBucket;
  RECIPE_SHARES?: RecipeShareKV;
  MAX_IMAGE_BYTES?: string;
  PUBLIC_BASE_URL?: string;
  IMAGE_PUBLIC_BASE_URL?: string;
  COMMUNITY_AI_MODERATION_ENABLED?: string;
  COMMUNITY_AI_MODERATION_DRY_RUN?: string;
  COMMUNITY_AI_IMAGE_ORIGIN?: string;
  OPENAI_API_KEY?: string;
}

export const model = "omni-moderation-latest";
export const policy = "community-v2";
type Verdict = { flagged: boolean; categories: Record<string, boolean>; scores: Record<string, number> };
export type Check = { item: string; verdict?: Verdict; error?: string };
class Failure extends Error {
  constructor(readonly code: string, readonly retryAfter: string | null = null, readonly evidence?: Verdict) { super(code); }
}

export function content(recipe: RecipeSharePayloadV1["recipe"]) {
  const text = new Set<string>();
  const images = new Set<string>();
  function add(...values: unknown[]) {
    for (const value of values) {
      if (typeof value === "string" && value.trim()) text.add(value.trim());
    }
  }
  function tags(values?: RecipeTag[]) {
    for (const tag of values ?? []) add(typeof tag === "string" ? tag : tag.name);
  }
  function details(value: IngredientDetails | Ingredient | typeof recipe) {
    add(value.name, value.description);
    tags(value.tags);
    if (value.imageUrl) images.add(value.imageUrl);
  }
  function ingredient(value: Ingredient) {
    details(value);
    add(value.note, value.amount, value.unit, value.unitName, value.process, value.serving,
      value.abv, value.garnish, ...value.synonyms ?? []);
    for (const refs of [value.baseIngredientId, value.styleIngredientId]) {
      if (Array.isArray(refs)) refs.forEach(details);
    }
    value.substitutes?.forEach(ingredient);
  }
  details(recipe);
  add(recipe.glassware, recipe.glasswareName, recipe.garnish, recipe.methodName);
  tags(recipe.tagDetails);
  for (const field of [recipe.instructions, recipe.method]) {
    if (field) tags(Array.isArray(field) ? field : [field]);
  }
  recipe.ingredients.forEach(ingredient);
  return { text: [...text].join("\n"), images: [...images] };
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// omni-moderation returns all 13 categories. Text-only categories have an
// empty applied-input list on image requests, even when their score is zero.
const visual = ["self-harm", "self-harm/intent", "self-harm/instructions", "sexual", "violence", "violence/graphic"];
const required = [...visual, "harassment", "harassment/threatening", "hate", "hate/threatening",
  "illicit", "illicit/violent", "sexual/minors"];

// One first observation per item/category. Bound future provider extensions
// to a single additional bucket per item, even across unlimited manual retries.
export function findings(checks: Check[], attempt: number) {
  const entries = [];
  for (const { item, verdict } of checks) {
    if (!verdict?.flagged) continue;
    const names = Object.keys(verdict.categories).filter(k => verdict.categories[k]);
    if (!names.length) names.push("unspecified");
    for (const name of names) {
      const category = required.includes(name) || name === "unspecified" ? name : "other";
      entries.push([item + ":" + category, { item, category, attempt, score: verdict.scores[name] }]);
    }
  }
  return Object.fromEntries(entries);
}

function parseVerdict(data: unknown, input: "text" | "image"): Verdict {
  if (!record(data) || !Array.isArray(data.results) || !data.results.length) throw new Failure("invalid_response");
  const result = data.results[0];
  if (!record(result)) throw new Failure("invalid_response");
  const flags = record(result.categories) ? result.categories : {};
  const raw = record(result.category_scores) ? result.category_scores : {};
  const applied = record(result.category_applied_input_types) ? result.category_applied_input_types : {};
  const names = Object.keys(flags);
  let valid = data.results.length === 1 && typeof data.id === "string" && !!data.id.trim()
    && typeof data.model === "string" && /^omni-moderation-(latest|\d{4}-\d{2}-\d{2})$/.test(data.model)
    && names.length <= 32 && required.every(k => Object.hasOwn(flags, k))
    && Object.keys(raw).length === names.length && Object.keys(applied).length === names.length;
  const categories: Record<string, boolean> = {};
  const scores: Record<string, number> = {};
  for (const name of names) {
    const flag = flags[name];
    const score = raw[name];
    const types = applied[name];
    if (!/^[a-z][a-z0-9_/-]{0,63}$/.test(name) || typeof flag !== "boolean") {
      valid = false;
      continue;
    }
    categories[name] = flag;
    if (typeof score === "number" && Number.isFinite(score) && score >= 0 && score <= 1) scores[name] = score;
    else valid = false;
    const applicable = input === "text" || visual.includes(name);
    if (!Array.isArray(types) || types.length > 1 || types.some(type => type !== input)
      || (required.includes(name) && applicable !== (types.length === 1))
      || (types.length === 0 && (flag || score !== 0))) valid = false;
  }
  const positive = Object.values(categories).some(Boolean);
  if (!valid || result.flagged !== positive) {
    const evidence = positive || result.flagged === true ? { flagged: true, categories, scores } : undefined;
    throw new Failure("invalid_response", null, evidence);
  }
  return { flagged: positive, categories, scores };
}

async function read(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.body || Number(response.headers.get("content-length")) > limit) {
    void response.body?.cancel();
    throw new Failure("size_limit");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      void reader.cancel();
      throw new Failure("size_limit");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

async function moderate(key: string, input: unknown, signal: AbortSignal): Promise<Verdict> {
  const response = await fetch("https://api.openai.com/v1/moderations", {
    method: "POST", redirect: "error", signal,
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ model, input }),
  });
  if (!response.ok) {
    void response.body?.cancel();
    const header = response.headers.get("retry-after");
    const time = header && /^\d+$/.test(header) ? Date.now() + Number(header) * 1000 : Date.parse(header ?? "");
    const delay = Number.isFinite(time) && time < 8.64e15 ? time : 0;
    const code = [401, 403].includes(response.status) ? "provider_auth" : response.status === 429
      ? "rate_limited" : response.status >= 500 ? "provider_unavailable" : "provider_rejected";
    throw new Failure(code, new Date(Math.max(Date.now() + 30000, delay)).toISOString());
  }
  const bytes = await read(response, 32768);
  let data: unknown;
  try { data = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new Failure("invalid_response"); }
  return parseVerdict(data, typeof input === "string" ? "text" : "image");
}

async function imageResponse(env: ModerationEnv, url: string, signal: AbortSignal) {
  const match = /^(https:\/\/[a-z0-9.-]+)\/images\/([a-f0-9]{64}\.(?:jpg|png|webp))$/.exec(url);
  if (!match || match[0] !== url) throw new Failure("image_url");
  const origin = match[1]!;
  const key = match[2]!;
  const local = env.IMAGE_PUBLIC_BASE_URL ?? env.PUBLIC_BASE_URL + "/images";
  if (origin + "/images" === local && env.RECIPE_IMAGES) {
    const obj = await env.RECIPE_IMAGES.get(key);
    if (!obj) throw new Failure("image_missing");
    const expiry = obj.customMetadata?.expiresAt;
    if (expiry && (!(Date.parse(expiry) > Date.now()) || !env.RECIPE_SHARES ||
      !await getImageAccessMarker(env.RECIPE_SHARES, key))) throw new Failure("image_expired");
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    return new Response(obj.body, { headers });
  }
  if (origin !== "https://api.yourbar.app" || origin !== env.COMMUNITY_AI_IMAGE_ORIGIN) throw new Failure("image_origin");
  const response = await fetch(url, { redirect: "manual", signal });
  if (response.status !== 200) {
    void response.body?.cancel();
    throw new Failure("image_unavailable");
  }
  return response;
}

function imageInput(bytes: Uint8Array, mime: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const valid = bytes.length >= 32 && (
    (mime === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && view.getUint16(bytes.length - 2) === 0xffd9)
    || (mime === "image/png" && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a
      && view.getUint32(12) === 0x49484452 && view.getUint32(bytes.length - 8) === 0x49454e44)
    || (mime === "image/webp" && view.getUint32(0) === 0x52494646 && view.getUint32(4, true) === bytes.length - 8
      && view.getUint32(8) === 0x57454250 && [0x56503820, 0x5650384c, 0x56503858].includes(view.getUint32(12))));
  if (!valid) throw new Failure("image_format");
  const encoded = encode(bytes);
  return [{ type: "image_url", image_url: { url: "data:" + mime + ";base64," + encoded } }];
}

function encode(bytes: Uint8Array & { toBase64?: () => string }) {
  if (bytes.toBase64) return bytes.toBase64();
  // Older runtimes need chunks divisible by three to avoid padding between chunks.
  let encoded = "";
  for (let i = 0; i < bytes.length; i += 12288) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(i, i + 12288)));
  }
  return encoded;
}

// R2 and KV reads do not accept an AbortSignal. Bound the wait even for those bindings.
async function bounded<T>(deadline: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ms = Math.min(5000, deadline - Date.now());
  if (ms <= 0) throw new Failure("timeout");
  const controller = new AbortController();
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Failure("timeout"));
      controller.abort();
    }, ms);
  });
  try { return await Promise.race([work(controller.signal), timeout]); }
  finally { clearTimeout(timer); }
}

export async function screen(env: ModerationEnv, data: ReturnType<typeof content>) {
  const checks: Check[] = [];
  let checked = 0;
  let error: string | null = null;
  let retryAfter: string | null = null;
  const key = env.OPENAI_API_KEY?.trim();
  const deadline = Date.now() + 22000;
  let remaining = Math.min(Number(env.MAX_IMAGE_BYTES) || 5242880, 5242880);
  let item = "text";
  try {
    if (!key) throw new Failure("missing_key");
    checks.push({ item, verdict: await bounded(deadline, signal => moderate(key, data.text, signal)) });
    const seen = new Map<string, Verdict>();
    for (const [index, url] of data.images.slice(0, 3).entries()) {
      item = "image:" + index;
      let input: ReturnType<typeof imageInput>;
      let hash;
      try {
        if (Date.now() >= deadline || remaining <= 0) throw new Failure("image_budget");
        const { bytes, mime } = await bounded(deadline, async signal => {
          const response = await imageResponse(env, url, signal);
          signal.throwIfAborted();
          return { bytes: await read(response, remaining), mime: response.headers.get("content-type") ?? "" };
        });
        remaining -= bytes.length;
        hash = await bytesChecksum(bytes);
        if (!url.includes("/images/" + hash + ".")) throw new Failure("image_checksum");
        input = imageInput(bytes, mime);
      } catch (e) {
        const code = e instanceof Failure ? e.code : "image_unavailable";
        if (["size_limit", "timeout", "image_unavailable"].includes(code)) remaining = 0;
        checks.push({ item, error: code });
        error ??= code;
        continue;
      }
      const verdict = seen.get(hash) ?? await bounded(deadline, signal => moderate(key, input, signal));
      seen.set(hash, verdict);
      checks.push({ item, verdict });
      checked++;
    }
    if (data.images.length > 3) error ??= "image_count";
  } catch (e) {
    error = e instanceof Failure ? e.code : e instanceof Error && /^(Abort|Timeout)Error$/.test(e.name) ? "timeout" : "network";
    retryAfter = e instanceof Failure ? e.retryAfter : null;
    checks.push({ item, error, ...(e instanceof Failure && e.evidence ? { verdict: e.evidence } : {}) });
  }
  const status = !checks[0]?.verdict ? "error" : error ? "incomplete"
    : checks.some(c => c.verdict?.flagged) ? "flagged" : "clear";
  return { status, checks, checked, error, retryAfter };
}
