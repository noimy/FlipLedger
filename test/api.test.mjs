// Run with:  npm test      eBay and the database are faked; no real keys are used.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, { EBAY_CLIENT_ID: 'id', EBAY_CLIENT_SECRET: 'test-secret', EBAY_RUNAME: 'ru', SUPABASE_SECRET_KEY: 'server-key', SUPABASE_URL: 'https://db.test' });
const { decrypt, encrypt } = await import('../api/_lib/ebay.js');
const connect = (await import('../api/ebay-connect.js')).default;
const callback = (await import('../api/ebay-callback.js')).default;
const sync = (await import('../api/ebay-sync.js')).default;
const disconnect = (await import('../api/ebay-disconnect.js')).default;

const AIR = '11111111-1111-4111-8111-111111111111', DROP = '22222222-2222-4222-8222-222222222222', THEIRS = '33333333-3333-4333-8333-333333333333';
let db, users, who, used, identityDown;
beforeEach(() => {
  users = { 'jwt-a': { id: 'user-a', user_metadata: {} }, 'jwt-b': { id: 'user-b', user_metadata: {} } };
  db = {
    ebay_accounts: [{ user_id: 'user-a', id: AIR, name: 'AirPods', is_default: true }, { user_id: 'user-a', id: DROP, name: 'Dropshipping', is_default: false }, { user_id: 'user-b', id: THEIRS, name: 'B', is_default: true }],
    ebay_connections: [], ebay_tokens: [],
  };
  who = { username: 'air_shop', id: 'EIAS-1' }; used = []; identityDown = false;
});
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url);
  if (u.pathname === '/auth/v1/user') { const x = users[o.headers.Authorization.slice(7)]; return x ? json(x) : json({}, 401); }
  if (u.host === 'db.test') {
    assert.equal(o.headers.apikey, 'server-key');
    const table = u.pathname.split('/').pop(), rows = db[table];
    const tests = [...u.searchParams].filter(([, v]) => /^(eq|neq)\./.test(v)).map(([k, v]) => r => (v.startsWith('eq.') ? r[k] === v.slice(3) : r[k] !== v.slice(4)));
    if (o.method === 'POST') { const b = JSON.parse(o.body), i = rows.findIndex(r => r.user_id === b.user_id && r.account_id === b.account_id); if (i < 0) rows.push(table === 'ebay_connections' ? { connected_at: 'first time', ...b } : b); else Object.assign(rows[i], b); return new Response(null, { status: 201 }); }
    assert.ok(u.searchParams.has('user_id'), 'every database call is limited to one user');
    const hit = rows.filter(r => tests.every(t => t(r)));
    if (o.method === 'DELETE') { db[table] = rows.filter(r => !hit.includes(r)); db.ebay_tokens = db.ebay_tokens.filter(t => db.ebay_connections.some(c => c.account_id === t.account_id)); return new Response(null, { status: 204 }); }
    return json(hit);
  }
  if (u.pathname === '/identity/v1/oauth2/token') { const p = new URLSearchParams(o.body); used.push(p.get('refresh_token') || p.get('code')); return json({ access_token: 'access', refresh_token: 'refresh-' + p.get('code'), refresh_token_expires_in: 1000 }); }
  if (u.pathname === '/ws/api.dll') return identityDown ? new Response('<Ack>Failure</Ack>', { status: 500 }) : new Response(`<GetUserResponse><User><EIASToken>${who.id}</EIASToken><UserID>${who.username}</UserID></User></GetUserResponse>`);
  if (u.host.endsWith('ebay.com')) return json({ orders: [] });
  throw new Error('unexpected request: ' + url);
};
async function call(handler, req) {
  const out = { headers: {} };
  const res = {
    setHeader: (k, v) => { out.headers[k] = v; }, status: s => { out.status = s; return res; }, json: b => { out.body = b; return res; },
    writeHead: (s, h) => { out.status = s; Object.assign(out.headers, h); }, end() {},
  };
  const log = console.error; console.error = () => {};
  try { await handler({ headers: {}, query: {}, ...req }, res); } finally { console.error = log; }
  return out;
}
const as = jwt => ({ authorization: `Bearer ${jwt}` });
async function signIn(account, code = 'c1', jwt = 'jwt-a') {
  const start = await call(connect, { method: 'GET', headers: as(jwt), query: { account } });
  if (start.status !== 200) return start;
  const state = new URL(start.body.url).searchParams.get('state');
  return call(callback, { query: { code, state }, headers: { cookie: 'x=1; ' + start.headers['Set-Cookie'].split(';')[0] } });
}
const landing = r => Object.fromEntries(new URLSearchParams(r.headers.Location.slice(2)));

test('each account gets its own encrypted token, and none reaches the browser', async () => {
  const a = await signIn(AIR, 'one');
  who = { username: 'drop_shop', id: 'EIAS-2' };
  await signIn(DROP, 'two');
  assert.deepEqual(landing(a), { ebay_connected: AIR });
  assert.deepEqual(db.ebay_connections.map(c => [c.account_id, c.ebay_username]), [[AIR, 'air_shop'], [DROP, 'drop_shop']]);
  assert.ok(db.ebay_tokens.every(t => !/refresh-/.test(t.token_enc)), 'stored encrypted');
  assert.equal(decrypt(db.ebay_tokens[1].token_enc).rt, 'refresh-two');

  used = [];
  const s = await call(sync, { method: 'POST', headers: as('jwt-a'), body: { account: DROP, from: '2026-12-01' } });
  assert.equal(s.status, 200); assert.deepEqual(used, ['refresh-two'], 'uses that account\'s token');
  assert.doesNotMatch(JSON.stringify([a, s]), /refresh-|token_enc|"access"/);
});

test('the same eBay login can\'t be connected to two accounts', async () => {
  await signIn(AIR);
  const r = landing(await signIn(DROP));
  assert.match(r.ebay_error, /already connected to AirPods/); assert.equal(r.account, DROP);
  assert.equal(db.ebay_connections.length, 1);
});

test('connecting the same account again swaps the token and keeps the start date', async () => {
  await signIn(AIR, 'one');
  db.ebay_connections[0].connected_at = '2026-12-01';
  await signIn(AIR, 'two');
  assert.equal(db.ebay_connections.length, 1);
  assert.equal(db.ebay_connections[0].connected_at, '2026-12-01');
  assert.equal(decrypt(db.ebay_tokens[0].token_enc).rt, 'refresh-two');
});

test('another user\'s account is off limits', async () => {
  assert.equal((await signIn(THEIRS)).status, 404);
  assert.equal((await call(sync, { method: 'POST', headers: as('jwt-a'), body: { account: THEIRS } })).status, 404);
  assert.equal((await call(disconnect, { method: 'POST', headers: as('jwt-a'), body: { account: THEIRS } })).status, 404);
  assert.equal((await call(sync, { method: 'POST', body: { account: AIR } })).status, 401);
  assert.equal((await call(sync, { method: 'POST', headers: as('jwt-a'), body: { account: "x' or 1=1" } })).status, 400);
});

test('a sign-in can only be finished in the browser that started it', async () => {
  const start = await call(connect, { method: 'GET', headers: as('jwt-a'), query: { account: AIR } });
  const state = new URL(start.body.url).searchParams.get('state');
  for (const cookie of [undefined, 'fl_ebay_signin=wrong']) assert.match(landing(await call(callback, { query: { code: 'c', state }, headers: { cookie } })).ebay_error, /expired/);
  assert.match(landing(await call(callback, { query: { code: 'c', state: state + 'x' } })).ebay_error, /expired/);
  assert.equal(db.ebay_connections.length, 0);
  assert.match(start.headers['Set-Cookie'], /HttpOnly; Secure; SameSite=Lax/);
});

test('nothing is connected if eBay won\'t say which login it is', async () => {
  identityDown = true;
  assert.match(landing(await signIn(DROP)).ebay_error, /did not say which login/);
  assert.equal(db.ebay_tokens.length, 0);
});

test('the connection from before accounts existed moves to AirPods only', async () => {
  users['jwt-a'].user_metadata.ebay_conn = encrypt({ u: 'user-a', rt: 'old-refresh', x: null });
  assert.equal((await call(sync, { method: 'POST', headers: as('jwt-a'), body: { account: DROP } })).status, 401, 'not used for Dropshipping');
  identityDown = true;
  let r = await call(sync, { method: 'POST', headers: as('jwt-a'), body: { account: AIR } });
  assert.equal(r.status, 200); assert.equal(r.body.moved, false, 'still syncs; moves next time');
  identityDown = false;
  r = await call(sync, { method: 'POST', headers: as('jwt-a'), body: { account: AIR } });
  assert.equal(r.body.moved, true);
  assert.equal(decrypt(db.ebay_tokens[0].token_enc).rt, 'old-refresh');
});

test('disconnecting removes that account\'s token and no other', async () => {
  await signIn(AIR); who = { username: 'd', id: '2' }; await signIn(DROP);
  assert.equal((await call(disconnect, { method: 'POST', headers: as('jwt-a'), body: { account: AIR } })).status, 200);
  assert.deepEqual(db.ebay_tokens.map(t => t.account_id), [DROP]);
});
