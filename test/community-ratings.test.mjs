import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleRequest } from '../dist/index.js';

const feed = '/api/community/recipes';
const admin = '/api/admin/community/submissions/';
const migration = readFileSync('migrations/0004_exclude_author_ratings.sql', 'utf8');
const owner = { 'X-Test-User-Id': 'Owner' };
const moderator = { ...owner, 'X-Test-Admin': 'true', 'X-Test-User-Email': 'admin@example.com' };

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const file of readdirSync('migrations').sort().filter(f => /^000[123]_/.test(f))) {
    db.exec(readFileSync('migrations/' + file, 'utf8'));
  }
  // Execute each batch synchronously within one SQLite transaction, like D1.
  const database = {
    prepare(sql) {
      const statement = db.prepare(sql);
      return { bind: (...args) => ({
        first: () => statement.get(...args) ?? null,
        all: () => ({ success: true, results: statement.all(...args) }),
        run: () => ({ success: true, meta: statement.run(...args) }),
      }) };
    },
    batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = statements.map(s => s.run());
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = { YOURBAR_DB: database, AUTH_TEST_MODE: 'true', RECIPE_SHARES: {},
    COMMUNITY_FEATURE_ENABLED: 'true', COMMUNITY_SUBMISSIONS_ENABLED: 'true',
    COMMUNITY_ADMIN_ENABLED: 'true', COMMUNITY_AI_MODERATION_ENABLED: 'false' };
  async function api(path, headers = {}, method = 'GET', body) {
    const response = await handleRequest(new Request('https://example.test' + path, {
      headers: { 'Content-Type':'application/json', ...headers }, method, body: JSON.stringify(body),
    }), env);
    return { status: response.status, data: await response.json() };
  }
  async function publish(name, targetRecipeId) {
    const payload = { schemaVersion:1, kind:'yourbar.recipeShare', recipe:{ name, ingredients:[{ name:'Lime' }] } };
    const submission = await api('/api/community/submissions', owner, 'POST',
      { googleLogin:'Alice@Example.com', payload, targetRecipeId });
    assert.equal(submission.status, 201, JSON.stringify(submission.data));
    const path = admin + submission.data.id;
    const { reviewVersion } = (await api(path, moderator)).data;
    const approved = await api(path, moderator, 'PATCH', { action:'approve', reviewVersion });
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    return approved.data.recipeId;
  }
  const seed = (id,user,rating) => db.prepare(`INSERT INTO community_recipe_ratings
    VALUES (?,?,?,datetime('now'),datetime('now'))`).run(id,user,rating);
  const vote = (id,user,rating) => api(feed+'/'+id+'/rating', {'X-Test-User-Id':user},
    rating ? 'PUT' : 'DELETE', rating ? { rating, googleLogin:'fake@example.com', author_user_id:'fake' } : undefined);
  return { db, env, api, publish, seed, vote };
}

test('populated migration preserves votes, corrects ranking and is idempotent for legacy and current recipes', async t => {
  const { db, publish, api, seed, vote } = fixture(t);
  const legacy = await publish('Legacy'), current = await publish('Current');
  const only = await publish('Author only'), empty = await publish('Empty');
  db.prepare("UPDATE community_recipes SET author_user_id=NULL, author_google_login=' ALICE@Example.COM ' WHERE id=?").run(legacy);
  seed(legacy,'google:Alice@Example.com',5);
  seed(legacy,'Owner',5);
  seed(legacy,'reader',2);
  seed(current,'reader',3);
  seed(only,'Owner',5);
  db.exec('UPDATE community_recipes SET rating_count=1,rating_sum=5');
  db.prepare('UPDATE community_recipes SET rating_count=3,rating_sum=12 WHERE id=?').run(legacy);
  db.exec(migration);
  db.exec(migration);
  assert.equal(db.prepare('SELECT changes() n').get().n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM community_recipe_ratings').get().n,5);
  const items = (await api(feed+'?sort=topRated',owner)).data.items;
  assert.deepEqual(items.slice(0,2).map(r=>r.id),[current,legacy]);
  for (const [id,count,sum] of [[current,1,3],[legacy,1,2],[only,0,0],[empty,0,0]]) {
    const row = items.find(r=>r.id===id);
    const detail = (await api(feed+'/'+id,owner)).data;
    const published = (await api(admin+row.source.submissionId,moderator)).data.publishedRecipe;
    for (const r of [row,detail,published]) assert.deepEqual([r.ratingCount,r.ratingSum,r.averageRating],[count,sum,sum]);
    assert.equal(detail.currentUserRating,null);
    assert.equal(row.currentUserRating,null);
  }
  assert.equal((await vote(legacy,'Owner',4)).status,403);
  for (let i=0;i<2;i++) assert.deepEqual((await vote(only,'Owner')).data,
    {ratingCount:0,ratingSum:0,averageRating:0,currentUserRating:null});
  assert.equal(db.prepare('SELECT count(*) n FROM community_recipe_ratings WHERE recipe_id=?').get(only).n,0);
});

test('staging login and signed JWT use authenticated identities and ignore submitted ownership fields', async t => {
  const { db, env, publish, api, seed } = fixture(t);
  const id = await publish('Sour');
  const path = feed+'/'+id+'/rating';
  db.prepare('UPDATE community_recipes SET author_user_id=NULL WHERE id=?').run(id);
  seed(id,'google:Alice@Example.com',5);
  db.exec(migration);
  env.AUTH_TEST_MODE='false';
  env.COMMUNITY_USER_AUTH_MODE='unverified';
  const headers={'X-YourBar-Google-Login':'ALICE@EXAMPLE.COM'};
  const forged={rating:2,userId:'other',googleLogin:'reader@example.com'};
  const forbidden = async headers => {
    const result = await api(path,headers,'PUT',forged);
    assert.equal(result.status,403);
    assert.equal(result.data.error.code,'author_rating_forbidden');
  };
  await forbidden(headers);
  assert.equal(db.prepare('SELECT rating FROM community_recipe_ratings').get().rating,5);
  assert.equal((await api(path,headers,'DELETE')).status,200);
  assert.equal(db.prepare('SELECT count(*) n FROM community_recipe_ratings').get().n,0);
  env.COMMUNITY_USER_AUTH_MODE='jwt';
  env.AUTH_JWT_SECRET=crypto.randomUUID();
  const token = (sub,email) => {
    const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const data = encode({alg:'HS256'})+'.'+encode({sub,email,exp:Math.floor(Date.now()/1000)+60});
    return { Authorization:'Bearer '+data+'.'+createHmac('sha256',env.AUTH_JWT_SECRET).update(data).digest('base64url') };
  };
  assert.equal((await api(path,headers,'PUT',forged)).status,401);
  await forbidden(token('Owner'));
  await forbidden(token('other',' Alice@EXAMPLE.COM '));
  assert.equal((await api(path,token('owner','reader@example.com'),'PUT',{rating:3,userId:'Owner'})).status,200);
});

test('concurrent reader writes, replacement, deletion and approved updates preserve independent votes and saves', async t => {
  const { db, publish, vote, api, seed } = fixture(t);
  const id = await publish('Gimlet');
  const path = feed+'/'+id;
  const reader = {'X-Test-User-Id':'reader'};
  seed(id,'Owner',5);
  db.exec(migration);
  assert.equal((await api(path+'/save',reader,'POST')).status,200);
  const responses = await Promise.all([vote(id,'reader',1),vote(id,'reader',4),vote(id,'second',3),vote(id,'third',5)]);
  assert.ok(responses.every(r=>r.status===200));
  const check = async () => {
    const votes=db.prepare("SELECT rating FROM community_recipe_ratings WHERE recipe_id=? AND user_id<>'Owner'").all(id);
    const sum=votes.reduce((s,v)=>s+v.rating,0);
    const r=(await api(path,reader)).data;
    assert.deepEqual([r.ratingCount,r.ratingSum,r.averageRating],[votes.length,sum,sum/votes.length]);
    return r;
  };
  assert.equal((await check()).ratingCount,3);
  await Promise.all([vote(id,'reader',4),vote(id,'third'),vote(id,'third')]);
  const before = await check();
  assert.deepEqual([before.ratingCount,before.ratingSum,before.currentUserRating],[2,7,4]);
  assert.equal(await publish('Gimlet revised',id),id);
  const after = await check();
  assert.equal(after.recipe.name,'Gimlet revised');
  assert.deepEqual([after.currentUserRating,after.saveCount,after.isSavedByCurrentUser,after.publishedAt],[4,1,true,before.publishedAt]);
  assert.equal((await vote(id,'Owner',1)).status,403);
  assert.equal((await vote(id,'Owner')).data.ratingSum,7);
  assert.equal((await vote(id,'reader')).data.ratingSum,3);
});

test('ownership changes between lookup and batch cannot create a self-vote', async t => {
  const { db, publish, env, vote } = fixture(t);
  const id = await publish('Collins');
  const batch = env.YOURBAR_DB.batch;
  env.YOURBAR_DB.batch = statements => {
    db.prepare("UPDATE community_recipes SET author_user_id='reader' WHERE id=?").run(id);
    return batch(statements);
  };
  const result = await vote(id,'reader',5);
  assert.equal(result.status,403);
  assert.equal(result.data.error.code,'author_rating_forbidden');
  assert.equal(db.prepare('SELECT count(*) n FROM community_recipe_ratings').get().n,0);
});

test('legacy publication gaining a durable owner recomputes totals in the approval transaction', async t => {
  const { db, publish, api, seed } = fixture(t);
  const id = await publish('Spritz');
  db.prepare("UPDATE community_recipes SET author_user_id=NULL WHERE id=?").run(id);
  db.prepare("UPDATE community_submissions SET submitter_user_id='google:alice@example.com' WHERE id=(SELECT submission_id FROM community_recipes WHERE id=?)").run(id);
  seed(id,'Owner',5);
  seed(id,'reader',3);
  db.exec(migration);
  assert.equal(await publish('Updated Spritz',id),id);
  const { data } = await api(feed+'/'+id,owner);
  assert.deepEqual([data.ratingCount,data.ratingSum,data.currentUserRating],[1,3,null]);
  assert.equal(db.prepare('SELECT count(*) n FROM community_recipe_ratings').get().n,2);
});
