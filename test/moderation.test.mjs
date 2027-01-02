import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { handleRequest } from '../dist/index.js';

import { identifyVideo } from '../dist/video.js';
import { recipeChecksum } from '../dist/checksum.js';

const origin = 'https://staging-api.yourbar.app';
const remote = 'https://api.yourbar.app';
const endpoint = 'https://api.openai.com/v1/moderations';
const submissions = '/api/admin/community/submissions';
function fixture(flagged = false, input = 'text') {
  const visual = ['sexual', 'violence', 'violence/graphic', 'self-harm', 'self-harm/instructions', 'self-harm/intent'];
  const names = [...visual, 'sexual/minors', 'illicit', 'illicit/violent', 'hate', 'hate/threatening',
    'harassment', 'harassment/threatening'];
  const fields = fn => Object.fromEntries(names.map(name => [name, fn(name)]));
  const applies = name => input === 'text' || visual.includes(name);
  return { id: 'modr-test', model: 'omni-moderation-latest', results: [{
    flagged,
    categories: fields(name => flagged && name === 'violence'),
    category_scores: fields(name => !applies(name) ? 0 : flagged && name === 'violence' ? .98 : .01),
    category_applied_input_types: fields(name => applies(name) ? [input] : []),
  }] };
}
const verdict = (flagged, input) => Response.json(fixture(flagged, input));
const inputType = init => Array.isArray(JSON.parse(init.body).input) ? 'image' : 'text';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const key = bytes => createHash('sha256').update(bytes).digest('hex') + '.png';
const photo = origin + '/images/' + key(png);
const external = remote + '/images/' + key(png);
const object = (body = png, customMetadata = {}) => ({
  body, customMetadata, writeHttpMetadata(headers) { headers.set('content-type', 'image/png'); },
});

function setup(t, respond = (_, init) => verdict(false, inputType(init)), migrated = true) {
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
    approve: async (path, acknowledge = false) => {
      const { reviewVersion } = (await api(path)).data;
      return api(path, 'PATCH', { action: 'approve', reviewVersion,
        acknowledgedReviewVersion: acknowledge ? reviewVersion : undefined });
    },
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
  const approval = await f.approve(path);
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
  assert.equal((await f.approve(path, true)).status, 200);
});

test('R2 and allowlisted remote photos, nested ingredient, deduplication and flagged image', async t => {
  const other = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4AWNgAAAAAgABc3UBGAAAAABJRU5ErkJggg==', 'base64');
  const url = remote + '/images/' + key(other);
  const f = setup(t, (address, init, n) => address === url
    ? new Response(other, { headers: { 'content-type': 'image/png' } }) : verdict(n === 4, inputType(init)));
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
  if (code === 'timeout') assert.equal(ai.retryAction, 'retry');
  if (code === 'rate_limited') {
    assert.equal(ai.retryAction, 'wait');
    assert.equal(ai.canRetry, false);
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
  await f.approve(path);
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
  assert.equal((await f.detail(pending)).retryAction, 'configure');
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
  const f = setup(t, (url, init) => url === endpoint ? verdict(false, inputType(init)) : new Response(png, { headers: { 'content-type': 'image/png' } }));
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

for (const [label, change] of [
  ['unknown-only', r => { r.categories = { unknown: false }; }],
  ['missing category', r => { delete r.categories.hate; }],
  ['missing scores', r => { delete r.category_scores; }],
  ['missing score', r => { delete r.category_scores.illicit; }],
  ['negative score', r => { r.category_scores.sexual = -.1; }],
  ['large score', r => { r.category_scores.violence = 1.1; }],
  ['string score', r => { r.category_scores.violence = '0'; }],
  ['non-boolean', r => { r.categories.violence = 0; }],
  ['missing flag', r => { delete r.flagged; }],
  ['missing input mapping', r => { delete r.category_applied_input_types; }],
  ['wrong input', r => { r.category_applied_input_types.violence = ['image']; }],
  ['missing applied text', r => { r.category_applied_input_types.hate = []; }],
  ['unexpected model', (_, d) => { d.model = 'other'; }],
  ['extra result', (r, d) => { d.results.push(r); }],
]) test('rejects invalid moderation contract - ' + label, async t => {
  const data = fixture();
  change(data.results[0], data);
  const f = setup(t, () => Response.json(data));
  const path = await f.submit();
  await f.drain();
  const ai = await f.detail(path);
  assert.equal(ai.errorCode, 'invalid_response');
  assert.equal(ai.status, 'error');
  assert.equal(ai.textScreened, false);
});

for (const variant of ['global only', 'category only', 'missing scores']) {
  test('retains evidence from inconsistent response - ' + variant, async t => {
    const data = fixture(true);
    const r = data.results[0];
    if (variant === 'global only') r.categories.violence = false;
    if (variant === 'category only') r.flagged = false;
    if (variant === 'missing scores') delete r.category_scores;
    const f = setup(t, () => Response.json(data));
    const path = await f.submit();
    await f.drain();
    const ai = await f.detail(path);
    assert.equal(ai.status, 'incomplete');
    assert.equal(ai.currentFlagged, true);
    assert.equal(ai.errorCode, 'invalid_response');
    assert.equal(ai.textScreened, false);
  });
}

test('additional provider categories and versioned models are supported', async t => {
  const data = fixture();
  data.model = 'omni-moderation-2024-09-26';
  const r = data.results[0];
  r.categories.future = false;
  r.category_scores.future = .02;
  r.category_applied_input_types.future = ['text'];
  const f = setup(t, () => Response.json(data));
  const path = await f.submit();
  await f.drain();
  assert.equal((await f.detail(path)).status, 'clear');
});

for (const status of ['flagged', 'clear']) {
  test(status + ' image accepts nonzero text-only scores with empty applied inputs', async t => {
    const data = fixture(status === 'flagged', 'image');
    const result = data.results[0];
    for (const [category, types] of Object.entries(result.category_applied_input_types)) {
      if (types.length === 0) result.category_scores[category] = .002;
    }
    const f = setup(t, (_, init) => inputType(init) === 'image' ? Response.json(data) : verdict());
    const path = await f.submit({ imageUrl: photo });
    await f.drain();
    const ai = await f.detail(path);
    assert.equal(ai.status, status);
    assert.equal(ai.imageStatus, status);
    assert.equal(ai.imagesChecked, 1);
    assert.equal(ai.checks[1].verdict.scores.hate, .002);
  });
}

test('rejects an image result claiming text-only capabilities', async t => {
  const f = setup(t, () => verdict());
  const path = await f.submit({ imageUrl: photo });
  await f.drain();
  const ai = await f.detail(path);
  assert.equal(ai.status, 'incomplete');
  assert.equal(ai.errorCode, 'invalid_response');
  assert.equal(ai.imagesChecked, 0);
});

async function firstFinding(f) {
  f.env.RECIPE_IMAGES.get = () => null;
  const path = await f.submit({ imageUrl: photo });
  await f.drain();
  const ai = await f.detail(path);
  assert.equal(ai.status, 'incomplete');
  assert.equal(ai.currentFlagged, true);
  assert.deepEqual(ai.historicalFindings, []);
  return path;
}

for (const outcome of ['error', 'incomplete', 'clear']) test('retains earlier finding after ' + outcome, async t => {
  const f = setup(t, (_, init, n) => {
    if (n > 1 && outcome === 'error') throw new Error('offline');
    return verdict(n === 1, inputType(init));
  });
  const path = await firstFinding(f);
  if (outcome === 'clear') f.env.RECIPE_IMAGES.get = () => object();
  assert.equal((await f.retry(path)).status, 202);
  await f.drain();
  const ai = await f.detail(path);
  assert.equal(ai.attemptStatus, outcome);
  assert.equal(ai.flagged, true);
  assert.notEqual(ai.status, 'clear');
  assert.deepEqual(ai.categories, []);
  assert.deepEqual(ai.historicalFindings, [{ item: 'text', category: 'violence', score: .98, attempt: 1 }]);
  assert.deepEqual((await f.api(submissions)).data.items[0].aiModeration.historicalFindings, ai.historicalFindings);
  assert.equal((await f.api(path)).data.status, 'pending');
  if (outcome === 'clear') {
    assert.equal(ai.currentFlagged, false);
    assert.equal((await f.retry(path)).status, 409);
  }
});

test('concurrent and interrupted retries preserve first evidence and fence stale completion', async t => {
  let release;
  const f = setup(t, (_, init, n) => n === 2 ? new Promise(resolve => { release = resolve; }) : verdict(true));
  const path = await firstFinding(f);
  const attempts = await Promise.all([f.retry(path), f.retry(path)]);
  assert.deepEqual(attempts.map(a => a.status).sort(), [202, 409]);
  const running = await f.detail(path);
  assert.equal(running.status, 'processing');
  assert.equal(running.flagged, true);
  assert.equal(running.historicalFindings.length, 1);
  f.sql.exec("UPDATE community_ai_moderation SET updated_at='2000-01-01'");
  assert.equal((await f.retry(path)).status, 202);
  release(verdict(false));
  await f.drain();
  const ai = await f.detail(path);
  assert.equal(ai.attempt, 3);
  assert.equal(ai.currentFlagged, true);
  assert.deepEqual(ai.historicalFindings, running.historicalFindings);
  await f.api(path, 'PATCH', { action: 'reject' });
  await f.api(path, 'DELETE');
  assert.equal(f.sql.prepare('SELECT findings_json FROM community_ai_moderation').get(), undefined);
});

test('different checksum never inherits safety findings', async t => {
  const f = setup(t, (_, init, n) => verdict(n === 1, inputType(init)));
  const path = await firstFinding(f);
  const recipe = { name: 'Changed', ingredients: [{ name: 'Mint' }] };
  f.sql.prepare('UPDATE community_submissions SET payload_json=?, recipe_checksum=?')
    .run(JSON.stringify({ recipe }), await recipeChecksum(recipe));
  assert.deepEqual((await f.detail(path)).historicalFindings, []);
  await f.retry(path);
  await f.drain();
  const ai = await f.detail(path);
  assert.deepEqual(ai.historicalFindings, []);
  assert.equal(ai.status, 'clear');
});

const youtube = 'https://www.youtube.com/watch?v=abcdefghijk&utm_source=private';
for (const [url, platform, id] of [
  [youtube, 'youtube', 'abcdefghijk'],
  ['https://youtube.com/shorts/abcdefghijk', 'youtube', 'abcdefghijk'],
  ['https://m.youtube.com/embed/abcdefghijk', 'youtube', 'abcdefghijk'],
  ['https://youtu.be/abcdefghijk?si=private', 'youtube', 'abcdefghijk'],
  ['https://www.tiktok.com/@creator/video/123456789', 'tiktok', '123456789'],
  ['https://vm.tiktok.com/Abcd/', 'tiktok'], ['https://vt.tiktok.com/Abcd/', 'tiktok'],
  ['https://tiktok.com/t/Abcd', 'tiktok'],
  ['https://instagram.com/reel/abc_123/', 'instagram', 'abc_123'],
  ['https://www.instagram.com/p/abc/', 'instagram', 'abc'],
  ['https://instagram.com/tv/xyz', 'instagram', 'xyz'],
]) test('classifies offline ' + url, t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network call'));
  const video = identifyVideo(url);
  assert.equal(video.platform, platform);
  assert.equal(video.id, id);
  assert.equal(video.kind, id ? 'video' : 'short_link');
  assert.doesNotMatch(video.normalizedUrl, /private/);
  assert.equal(fetch.mock.callCount(), 0);
});

for (const url of ['invalid', 'http://youtu.be/abcdefghijk', 'https://youtube.com.example.org/watch?v=abcdefghijk',
  'https://name:pass@youtu.be/abcdefghijk', 'https://@youtu.be/abcdefghijk', 'https://youtu.be:444/abcdefghijk',
  'https://example.org/video/123', 'https://instagram.com/user/', 'https://youtube.com/@creator',
  'https://www.tiktok.com/@creator', 'https://youtube.com/channel/abcdefghijk']) {
  test('unsupported video URL ' + url, () => assert.equal(identifyVideo(url).kind, 'unsupported'));
}

for (const video of [youtube, 'https://example.org/post', 'https://vt.tiktok.com/Abc/']) {
  test('video review does not repeat completed screening ' + video, async t => {
    const f = setup(t);
    const path = await f.submit({ video, imageUrl: photo });
    await f.drain();
    const ai = await f.detail(path);
    assert.equal(ai.status, 'incomplete');
    assert.equal(ai.attemptStatus, 'clear');
    assert.equal(ai.textStatus, 'clear');
    assert.equal(ai.imageStatus, 'clear');
    assert.equal(ai.videoStatus, 'pending_review');
    assert.equal(ai.videoPlatform, identifyVideo(video).platform);
    assert.ok(ai.reviewReasons.includes('video_requires_manual_review'));
    assert.equal(ai.canRetry, false);
    assert.equal((await f.retry(path)).status, 409);
    assert.equal(f.calls.length, 2);
    for (const [url, init] of f.calls) {
      assert.equal(url, endpoint);
      assert.ok(!init.body.includes(video));
    }
    assert.equal((await f.api(submissions)).data.items[0].aiModeration.videoStatus, 'pending_review');
  });
}

for (const issue of ['text', 'image', 'missing']) test('video coexists with ' + issue, async t => {
  const f = setup(t, (_, init) => verdict(inputType(init) === issue, inputType(init)));
  if (issue === 'missing') f.env.RECIPE_IMAGES.get = () => null;
  const path = await f.submit({ video: youtube, imageUrl: photo });
  await f.drain();
  const ai = await f.detail(path);
  assert.equal(ai.videoStatus, 'pending_review');
  assert.ok(ai.reviewReasons.includes('video_requires_manual_review'));
  if (issue === 'missing') {
    assert.equal(ai.status, 'incomplete');
    assert.equal(ai.allImagesScreened, false);
    assert.equal(ai.canRetry, true);
  } else {
    assert.equal(ai[issue + 'Status'], 'flagged');
    assert.equal(ai.flagged, true);
  }
});

test('video updates preserve submitted URL, recipe checksum and public contract', async t => {
  const f = setup(t);
  const path = await f.submit();
  await f.drain();
  assert.equal((await f.detail(path)).videoStatus, 'not_applicable');
  const approval = await f.approve(path);
  const update = await f.submit({ video: youtube }, { targetRecipeId: approval.data.recipeId });
  await f.drain();
  const row = (await f.api(update)).data;
  assert.equal(row.recipe.video, youtube);
  assert.equal(row.recipeChecksum, await recipeChecksum(row.recipe));
  assert.equal(row.aiModeration.videoStatus, 'pending_review');
  assert.equal((await f.approve(update)).status, 200);
  const feed = (await f.api('/api/community/recipes')).data;
  assert.equal(feed.items[0].recipe.video, youtube);
  assert.doesNotMatch(JSON.stringify(feed), /historicalFindings|aiModeration|videoStatus/);
});

const dashboard = submissions + '?dashboard=1';
const bulk = submissions + '/bulk-approve';
const selection = ({ id, recipeChecksum, aiModeration }) => ({ id, recipeChecksum, approvalVersion: aiModeration.approvalVersion });

test('dashboard totals, filters, search and ordering precede pagination and never schedule checks', async t => {
  const f = setup(t);
  for (const name of ['Breeze', 'Sour', 'Storm']) await f.submit({ name });
  await f.submit({ name: 'Fizz', video: 'https://youtu.be/abcdefghijk' });
  await f.drain();
  const before = f.calls.length;
  f.sql.exec(`UPDATE community_ai_moderation SET status='error', attempt=2,
    findings_json='{"prior":{"category":"violence","attempt":1,"item":"text"}}'
    WHERE submission_id=(SELECT id FROM community_submissions WHERE payload_json LIKE '%Storm%')`);
  const page = (await f.api(dashboard+'&sort=safety&limit=1')).data;
  assert.equal(page.counts.all,4);
  assert.equal(page.counts.clear,2);
  assert.equal(page.counts.flagged,1);
  assert.equal(page.counts.error,1);
  assert.equal(page.counts.video,1);
  assert.equal(page.counts.incomplete,1);
  assert.equal(page.items[0].recipe.name,'Storm');
  assert.equal(selection(page.items[0]).approvalVersion,null);
  const next = await f.api(dashboard+'&sort=safety&limit=1&cursor='+page.nextCursor);
  assert.notEqual(next.data.items[0].recipe.name,'Storm');
  assert.equal((await f.api(dashboard+'&filter=historical')).data.items.length,1);
  assert.equal((await f.api(dashboard+'&q=bReEz&limit=1')).data.items[0].recipe.name,'Breeze');
  assert.equal((await f.api(dashboard+'&q=test%40&filter=clear')).data.items.length,2);
  const video = (await f.api(dashboard+'&filter=video')).data.items[0];
  assert.equal(video.aiModeration.videoPlatform,'youtube');
  assert.equal(selection(video).approvalVersion,null);
  assert.equal(f.calls.length,before);
});

test('quick and bulk approval validate fresh checks, handle partial success and prevent replay', async t => {
  const f = setup(t);
  for (const name of ['Aperitif','Clover','Sour','Lemon']) await f.submit({ name, imageUrl: photo });
  await f.drain();
  const items = (await f.api(dashboard)).data.items.map(selection);
  assert.ok(items.every(i=>i.approvalVersion));
  assert.ok([401,403].includes((await f.api(bulk,'POST',{items},false)).status));
  assert.equal((await f.api(bulk,'POST',{items:Array(9).fill(items[0])})).status,400);
  f.sql.prepare("UPDATE community_ai_moderation SET attempt=attempt+1 WHERE submission_id=?").run(items[1].id);
  f.sql.prepare("UPDATE community_ai_moderation SET images_checked=0 WHERE submission_id=?").run(items[2].id);
  items[3].recipeChecksum = 'stale';
  const result = await f.api(bulk,'POST',{items});
  assert.deepEqual(result.data.results.map(r=>r.approved),[true,false,false,false]);
  assert.equal((await f.api(bulk,'POST',{items:[items[0]]})).data.results[0].approved,false);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM admin_moderation_events').get().n,1);
  assert.equal((await f.api(dashboard+'&status=approved')).data.items.length,1);
});

test('disabled and unmigrated dashboard remain read only for screening', async t=>{
  const f=setup(t,undefined,false);
  f.env.COMMUNITY_AI_MODERATION_ENABLED='false';
  await f.submit();
  assert.equal((await f.api(dashboard)).data.counts.pending,1);
  f.env.COMMUNITY_AI_MODERATION_ENABLED='true';
  const page=(await f.api(dashboard)).data;
  assert.equal(page.counts.error,1);
  assert.equal(selection(page.items[0]).approvalVersion,null);
  assert.equal(f.calls.length,0);
});

test('a lost approval race writes neither a published recipe nor a moderation event', async t => {
  const f = setup(t);
  await f.submit();
  await f.drain();
  const item = selection((await f.api(dashboard)).data.items[0]);
  const db = f.env.YOURBAR_DB;
  const batch = db.batch;
  db.batch = statements => {
    f.sql.exec("UPDATE community_ai_moderation SET status='processing',attempt=attempt+1");
    return batch(statements);
  };
  const result = await f.api(bulk,'POST',{ items: [item] });
  assert.equal(result.data.results[0].approved,false);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM admin_moderation_events').get().n,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM community_recipes').get().n,0);
  assert.equal(f.sql.prepare('SELECT status FROM community_submissions').get().status,'pending');
});

test('clear updates cannot use the approval shortcut', async t => {
  const f = setup(t);
  const path = await f.submit();
  await f.drain();
  const approval = await f.approve(path);
  await f.submit({ name: 'Proposed' }, { targetRecipeId: approval.data.recipeId });
  await f.drain();
  const update = selection((await f.api(dashboard+'&filter=update')).data.items[0]);
  assert.equal((await f.api(bulk,'POST',{items:[update]})).data.results[0].approved,false);
  assert.equal(f.sql.prepare("SELECT json_extract(payload_json,'$.recipe.name') name FROM community_recipes").get().name,'Лимон');
});

test('current safety evidence stays visible and blocks shortcuts on incomplete checks', async t => {
  const f = setup(t,()=>verdict(true));
  await f.submit({ imageUrl: 'https://example.com/photo.jpg' });
  await f.drain();
  const page=(await f.api(dashboard+'&filter=flagged')).data;
  assert.equal(page.counts.incomplete,1);
  assert.equal(page.items[0].aiModeration.currentFlagged,true);
  const item=selection(page.items[0]);
  assert.equal(item.approvalVersion,null);
  item.approvalVersion='forged';
  assert.equal((await f.api(bulk,'POST',{items:[item]})).data.results[0].approved,false);
});

test('manual approval binds an explicit safety override to the latest completed review', async t => {
  const f = setup(t, (_, init, n) => verdict(n === 2, inputType(init)));
  f.env.RECIPE_IMAGES.get = () => null;
  const path = await f.submit({ imageUrl: photo });
  await f.drain();
  const before = (await f.api(path)).data;
  assert.ok(!before.aiModeration.currentFlagged);
  assert.equal((await f.retry(path)).status, 202);
  await f.drain();
  const current = (await f.api(path)).data;
  assert.equal(current.aiModeration.currentFlagged,true);
  const decide = (reviewVersion, acknowledgedReviewVersion) =>
    f.api(path,'PATCH',{action:'approve',reviewVersion,acknowledgedReviewVersion});
  assert.equal((await decide()).status,409);
  assert.equal((await decide(before.reviewVersion,before.reviewVersion)).status,409);
  assert.equal((await decide(current.reviewVersion)).status,409);
  assert.equal((await decide(current.reviewVersion,before.reviewVersion)).status,409);
  f.env.RECIPE_IMAGES.get = () => object();
  await f.retry(path);
  await f.drain();
  const historical = (await f.api(path)).data;
  assert.equal(historical.aiModeration.historicalFindings.length,1);
  assert.equal((await decide(current.reviewVersion,current.reviewVersion)).status,409);
  assert.equal((await decide(historical.reviewVersion,current.reviewVersion)).status,409);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM admin_moderation_events').get().n,0);
  assert.equal((await decide(historical.reviewVersion,historical.reviewVersion)).status,200);
});

test('manual approval blocks an active attempt even with its latest review version', async t => {
  let finish;
  const f = setup(t, () => new Promise(resolve => { finish = resolve; }));
  const path = await f.submit();
  assert.equal((await f.detail(path)).screeningActive,true);
  assert.equal((await f.approve(path,true)).status,409);
  finish(verdict(true));
  await f.drain();
  assert.equal((await f.approve(path)).status,409);
  assert.equal((await f.approve(path,true)).status,200);
});

test('a new finding between approval validation and the D1 batch prevents publication', async t => {
  const f = setup(t);
  const path = await f.submit();
  await f.drain();
  const db = f.env.YOURBAR_DB;
  const batch = db.batch;
  db.batch = statements => {
    f.sql.exec(`UPDATE community_ai_moderation SET findings_json='{"prior":{"attempt":0,"category":"violence","item":"text"}}'`);
    return batch(statements);
  };
  assert.equal((await f.approve(path)).status,409);
  assert.equal(f.sql.prepare('SELECT status FROM community_submissions').get().status,'pending');
  assert.equal(f.sql.prepare('SELECT count(*) n FROM community_recipes').get().n,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM admin_moderation_events').get().n,0);
});

for (const [winner, loser] of [['approve','reject'],['reject','approve'],['reject','reject']]) {
  test(`concurrent ${winner} beats ${loser} with exactly one matching audit event`, async t => {
    const f = setup(t);
    const path = await f.submit();
    await f.drain();
    const { reviewVersion } = (await f.api(path)).data;
    const db = f.env.YOURBAR_DB;
    const batch = db.batch;
    const decide = (action, moderatorNotes) => f.api(path,'PATCH',{action,reviewVersion,moderatorNotes});
    // Both requests read pending. Commit the winner immediately before the loser's batch.
    db.batch = async statements => {
      db.batch = batch;
      assert.equal((await decide(winner,'winner')).status,200);
      return batch(statements);
    };
    assert.equal((await decide(loser,'loser')).status,409);
    const events = f.sql.prepare('SELECT action,moderator_notes FROM admin_moderation_events').all();
    assert.equal(events.length,1);
    assert.equal(events[0].action,winner);
    assert.equal(events[0].moderator_notes,'winner');
    assert.equal(f.sql.prepare('SELECT status FROM community_submissions').get().status,winner==='approve'?'approved':'rejected');
    assert.equal(f.sql.prepare('SELECT count(*) n FROM community_recipes').get().n,Number(winner==='approve'));
  });
}

test('disabling new screenings cannot bypass an existing safety finding', async t => {
  const f = setup(t, () => verdict(true));
  const path = await f.submit();
  await f.drain();
  f.env.COMMUNITY_AI_MODERATION_ENABLED = 'false';
  assert.equal((await f.detail(path)).flagged, true);
  assert.equal((await f.approve(path)).status, 409);
  assert.equal((await f.approve(path, true)).status, 200);
  assert.equal(f.calls.length, 1);
});

test('historical self-votes stay excluded from detail, ranking and later recalculations', async t => {
  const f = setup(t);
  const path = await f.submit();
  await f.drain();
  const { reviewVersion } = (await f.api(path)).data;
  const { recipeId } = (await f.api(path, 'PATCH', { action: 'approve', reviewVersion })).data;
  const url = '/api/community/recipes/' + recipeId;
  const migration = readFileSync('migrations/0004_exclude_author_ratings.sql','utf8');
  const seed = f.sql.prepare("INSERT INTO community_recipe_ratings (recipe_id,user_id,rating,created_at,updated_at) VALUES (?,?,?,datetime('now'),datetime('now'))");
  seed.run(recipeId, 'user', 5);
  seed.run(recipeId, 'reader', 3);
  f.sql.exec('UPDATE community_recipes SET rating_count=2, rating_sum=8');
  f.sql.exec(migration);
  f.sql.exec(migration);
  const check = async expected => {
    const detail = (await f.api(url)).data;
    const feed = (await f.api('/api/community/recipes?sort=topRated')).data.items[0];
    for (const row of [detail, feed]) {
      assert.equal(row.averageRating, expected);
      assert.equal(row.ratingCount, 1);
      assert.equal(row.currentUserRating, null);
    }
  };
  await check(3);
  assert.equal((await f.api(url + '/rating','PUT',{rating:5})).status,403);
  const response = await handleRequest(new Request(origin + url + '/rating', {
    method: 'PUT', headers: { 'X-Test-User-Id':'reader','Content-Type':'application/json' },
    body: JSON.stringify({rating: 4}),
  }), f.env);
  assert.equal(response.status, 200);
  await check(4);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM community_recipe_ratings').get().n, 2);
});
