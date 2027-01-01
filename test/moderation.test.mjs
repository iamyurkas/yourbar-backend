import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { handleRequest } from '../dist/index.js';

const origin = 'https://staging-api.yourbar.app';
const remote = 'https://api.yourbar.app';
const endpoint = 'https://api.openai.com/v1/moderations';
const submissions = '/api/admin/community/submissions';
const verdict = (flagged = false) => Response.json({ results: [
  { flagged, categories: { violence: flagged }, category_scores: { violence: flagged ? .98 : .01 } },
] });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const key = bytes => createHash('sha256').update(bytes).digest('hex') + '.png';
const photo = origin + '/images/' + key(png);
const external = remote + '/images/' + key(png);
const object = (body = png, customMetadata = {}) => ({
  body, customMetadata, writeHttpMetadata(headers) { headers.set('content-type', 'image/png'); },
});

function setup(t, respond = () => verdict(), migrated = true) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const migrations = readdirSync('migrations').filter(f => f.endsWith('.sql')).sort();
  const apply = file => sql.exec(readFileSync('migrations/' + file, 'utf8'));
  migrations.slice(0, 2).forEach(apply);
  const migrate = () => apply(migrations[2]);
  if (migrated) migrate();
  const database = {
    prepare(query) {
      const stmt = sql.prepare(query);
      return { bind: (...args) => ({
        first: async () => stmt.get(...args) ?? null,
        all: async () => ({ results: stmt.all(...args), success: true }),
        run: async () => ({ meta: stmt.run(...args), success: true }),
      }) };
    },
    batch: async statements => Promise.all(statements.map(s => s.run())),
  };
  const calls = [], tasks = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push([url, init]);
    return respond(url, init, calls.length);
  });
  const env = {
    PUBLIC_BASE_URL: origin, AUTH_TEST_MODE: 'true', YOURBAR_DB: database,
    COMMUNITY_FEATURE_ENABLED: 'true', COMMUNITY_SUBMISSIONS_ENABLED: 'true', COMMUNITY_ADMIN_ENABLED: 'true',
    COMMUNITY_AI_MODERATION_ENABLED: 'true', OPENAI_API_KEY: crypto.randomUUID(),
    RECIPE_IMAGES: { get: async () => object() },
  };
  async function api(path, method = 'GET', body, admin = true) {
    const headers = { 'Content-Type': 'application/json', 'X-Test-User-Id': 'user',
      'X-Test-User-Email': 'test@example.com', ...(admin && { 'X-Test-Admin': 'true' }) };
    const res = await handleRequest(new Request(origin + path, { method, headers, body: JSON.stringify(body) }),
      env, { waitUntil: task => tasks.push(task) });
    return { status: res.status, data: await res.json() };
  }
  async function submit(recipe = {}, extra = {}) {
    const res = await api('/api/community/submissions', 'POST', {
      googleLogin: 'test@example.com', ...extra, payload: { schemaVersion: 1, kind: 'yourbar.recipeShare',
        recipe: { name: 'Лимон', instructions: ['Mezclar'], ingredients: [{ name: 'Ice' }], ...recipe } },
    }, false);
    assert.ok([200, 201].includes(res.status), JSON.stringify(res));
    assert.equal(res.data.aiModeration, undefined);
    return submissions + '/' + res.data.id;
  }
  return { submit, env, sql, calls, api, migrate, drain: () => Promise.all(tasks),
    detail: async path => (await api(path)).data.aiModeration,
    retry: (path, admin) => api(path + '/ai-moderation/retry', 'POST', undefined, admin) };
}

test('multilingual text, privacy, duplicates, admin isolation, dry run and manual publication', async t => {
  const f = setup(t);
  const recipe = { description: 'Mezclar', ingredients: [{ name: 'Ice', id: 'private-id',
    substitutes: [{ name: '氷', description: 'Cold' }] }] };
  const path = await f.submit(recipe);
  assert.equal(await f.submit(recipe), path);
  await f.drain();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][0], endpoint);
  assert.deepEqual(JSON.parse(f.calls[0][1].body), { model: 'omni-moderation-latest', input: 'Лимон\nMezclar\nIce\n氷\nCold' });
  const ai = await f.detail(path);
  assert.equal(ai.status, 'clear');
  assert.equal(ai.dryRun, true);
  assert.equal(ai.imagesChecked, 0);
  assert.equal(ai.checks[0].verdict.scores.violence, .01);
  assert.equal((await f.retry(path)).status, 409);
  const list = (await f.api(submissions)).data.items;
  assert.equal(list[0].status, 'pending');
  assert.equal(list[0].aiModeration.checks, undefined);
  for (const res of [await f.api(path, 'GET', undefined, false), await f.retry(path, false)]) {
    assert.ok([401, 403].includes(res.status));
    assert.doesNotMatch(JSON.stringify(res), /aiModeration|scores/);
  }
  const approval = await f.api(path, 'PATCH', { action: 'approve' });
  assert.equal(approval.status, 200);
  const update = await f.submit({ name: 'Update' }, { targetRecipeId: approval.data.recipeId });
  await f.drain();
  assert.equal((await f.detail(update)).status, 'clear');
  assert.equal(f.calls.length, 2);
  const feed = await f.api('/api/community/recipes');
  assert.equal(feed.data.items[0].recipe.name, 'Лимон');
  assert.doesNotMatch(JSON.stringify(feed), /aiModeration|scores|openai/);
  assert.equal((await f.api(update, 'PATCH', { action: 'reject' })).data.status, 'rejected');
});

test('flagged text remains pending with dry run off and can be approved', async t => {
  const f = setup(t, () => verdict(true));
  f.env.COMMUNITY_AI_MODERATION_DRY_RUN = 'false';
  const path = await f.submit();
  await f.drain();
  assert.equal((await f.detail(path)).status, 'flagged');
  assert.equal((await f.api(path)).data.status, 'pending');
  assert.equal((await f.api(path, 'PATCH', { action: 'approve' })).status, 200);
});

test('R2 and allowlisted remote photos, nested ingredient, deduplication and flagged image', async t => {
  const other = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4AWNgAAAAAgABc3UBGAAAAABJRU5ErkJggg==', 'base64');
  const url = remote + '/images/' + key(other);
  const f = setup(t, (address, init, n) => address === url
    ? new Response(other, { headers: { 'content-type': 'image/png' } }) : verdict(n === 4));
  f.env.COMMUNITY_AI_IMAGE_ORIGIN = remote;
  const path = await f.submit({ imageUrl: photo, ingredients: [{ name: 'Rum', imageUrl: photo,
    baseIngredientId: [{ name: 'Custom', imageUrl: url }] }] });
  await f.drain();
  const ai = await f.detail(path);
  assert.equal(ai.status, 'flagged');
  assert.equal(ai.imagesExpected, 2);
  assert.equal(ai.imagesChecked, 2);
  assert.deepEqual(ai.categories, ['violence']);
  assert.equal(f.calls[2][1].headers, undefined);
  assert.equal(f.calls[2][1].redirect, 'manual');
  assert.equal(JSON.parse(f.calls[1][1].body).input[0].image_url.url, 'data:image/png;base64,' + png.toString('base64'));
  assert.doesNotMatch(JSON.stringify(ai), /base64|https/);
});

for (const [code, get, max] of [
  ['image_missing', () => null], ['image_expired', () => object(png, { expiresAt: '2000-01-01' })],
  ['size_limit', () => object(), '20'], ['image_checksum', () => object(Buffer.from('wrong'))],
  ['image_format', () => object(Buffer.alloc(40))],
]) test('partial screening for ' + code, async t => {
  const f = setup(t, () => verdict(true));
  f.env.RECIPE_IMAGES.get = get;
  f.env.MAX_IMAGE_BYTES = max;
  const path = await f.submit({ imageUrl: code === 'image_format' ? origin + '/images/' + key(Buffer.alloc(40)) : photo });
  await f.drain();
  const ai = await f.detail(path);
  assert.equal(ai.status, 'incomplete');
  assert.equal(ai.flagged, true);
  assert.equal(ai.errorCode, code);
  assert.equal(ai.imagesChecked, 0);
});

test('untrusted URLs and redirects never lead to additional fetches', async t => {
  const f = setup(t, url => url === endpoint ? verdict() : Response.redirect('https://example.com'));
  f.env.COMMUNITY_AI_IMAGE_ORIGIN = remote;
  for (const imageUrl of [external.replace('api.', 'x@api.'), external.replace('.app/', '.app:8443/'),
    external.replace(remote, 'https://127.0.0.1'), external + '?private=1', external]) {
    const path = await f.submit({ imageUrl });
    await f.drain();
    assert.equal((await f.detail(path)).status, 'incomplete');
  }
  assert.deepEqual(f.calls.map(([url]) => url).filter(url => url !== endpoint), [external]);
});

for (const [code, response] of [
  ['provider_auth', () => new Response('private', { status: 401 })],
  ['provider_unavailable', () => new Response('', { status: 503 })],
  ['rate_limited', () => new Response('', { status: 429, headers: { 'Retry-After': '120' } })],
  ['timeout', () => { throw new DOMException('private', 'TimeoutError'); }],
  ['network', () => { throw Error('private'); }],
  ['invalid_response', () => new Response('{')],
  ['invalid_response', () => Response.json({ results: [] })],
  ['invalid_response', () => Response.json({ results: [{ flagged: false, categories: { violence: 1 } }] })],
]) test('sanitized failure ' + code, async t => {
  const f = setup(t, response);
  const path = await f.submit();
  await f.drain();
  const ai = await f.detail(path);
  assert.equal(ai.status, 'error');
  assert.equal(ai.errorCode, code);
  assert.doesNotMatch(JSON.stringify(ai), /private/);
  if (code === 'rate_limited') {
    assert.ok(Date.parse(ai.retryAfter) > Date.now() + 110000);
    assert.equal((await f.retry(path)).status, 409);
  }
  assert.equal(f.calls.length, 1);
});

test('disabled before migration, D1 failure, migration on populated database and concurrent retry', async t => {
  const f = setup(t, () => verdict(), false);
  delete f.env.OPENAI_API_KEY;
  f.env.COMMUNITY_AI_MODERATION_ENABLED = 'false';
  const path = await f.submit();
  assert.equal((await f.detail(path)).status, 'disabled');
  await f.api(path, 'PATCH', { action: 'approve' });
  f.env.COMMUNITY_AI_MODERATION_ENABLED = 'true';
  const pending = await f.submit({ name: 'Another' });
  assert.equal((await f.detail(pending)).errorCode, 'storage_unavailable');
  f.migrate();
  assert.deepEqual(f.sql.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal((await f.api(path)).data.status, 'approved');
  assert.equal((await f.api('/api/community/recipes')).data.items.length, 1);
  await f.retry(pending);
  await f.drain();
  assert.equal((await f.detail(pending)).errorCode, 'missing_key');
  assert.equal(f.calls.length, 0);
  f.env.OPENAI_API_KEY = crypto.randomUUID();
  const res = await Promise.all([f.retry(pending), f.retry(pending)]);
  assert.deepEqual(res.map(r => r.status).sort(), [202, 409]);
  await f.drain();
  assert.equal((await f.detail(pending)).attempt, 2);
  assert.equal(f.calls.length, 1);
});

for (const deleted of [true, false]) test(deleted ? 'deletion during work' : 'stale lease fences late writes', async t => {
  let release;
  const f = setup(t, (_, __, n) => n === 1 ? new Promise(resolve => { release = resolve; }) : verdict());
  const path = await f.submit();
  assert.equal((await f.retry(path)).status, 409);
  if (deleted) {
    await f.api(path, 'PATCH', { action: 'reject' });
    assert.equal((await f.api(path, 'DELETE')).status, 200);
  } else {
    f.sql.exec("UPDATE community_ai_moderation SET updated_at='2000-01-01'");
    assert.equal((await f.detail(path)).stale, true);
    assert.equal((await f.retry(path)).status, 202);
    await new Promise(resolve => setImmediate(resolve));
  }
  release(verdict(true));
  await f.drain();
  if (deleted) assert.equal(f.sql.prepare('SELECT * FROM community_ai_moderation').get(), undefined);
  else assert.equal((await f.detail(path)).status, 'clear');
});

test('safe images with matching bytes are screened once and stale policy is never shown as clear', async t => {
  const f = setup(t, url => url === endpoint ? verdict() : new Response(png, { headers: { 'content-type': 'image/png' } }));
  f.env.COMMUNITY_AI_IMAGE_ORIGIN = remote;
  const path = await f.submit({ imageUrl: photo, ingredients: [{ name: 'Mint', imageUrl: external }] });
  await f.drain();
  assert.equal((await f.detail(path)).status, 'clear');
  assert.equal(f.calls.filter(([url]) => url === endpoint).length, 2);
  f.sql.exec("UPDATE community_ai_moderation SET policy='previous'");
  assert.equal((await f.detail(path)).status, 'pending');
  assert.equal((await f.retry(path)).status, 202);
  await f.drain();
  assert.equal((await f.detail(path)).attempt, 2);
});

test('provider failure after text and an oversized streamed remote response stay incomplete', async t => {
  const f = setup(t, (url, init, n) => {
    if (url === remote + '/images/' + key(png)) return new Response(png);
    return n === 2 ? Response.json({ results: [] }) : verdict();
  });
  const path = await f.submit({ imageUrl: photo });
  await f.drain();
  assert.equal((await f.detail(path)).status, 'incomplete');
  f.env.COMMUNITY_AI_IMAGE_ORIGIN = remote;
  f.env.MAX_IMAGE_BYTES = '32';
  const other = await f.submit({ imageUrl: external });
  await f.drain();
  assert.equal((await f.detail(other)).errorCode, 'size_limit');
});

test('a changed submission checksum blocks an older completion', async t => {
  let release;
  const f = setup(t, () => new Promise(resolve => { release = resolve; }));
  const path = await f.submit();
  f.sql.exec("UPDATE community_submissions SET recipe_checksum='changed'");
  release(verdict());
  await f.drain();
  assert.equal(f.sql.prepare('SELECT completed_at FROM community_ai_moderation').get().completed_at, null);
  assert.equal((await f.detail(path)).status, 'pending');
});
