// The research page: its logic, its server function, and saving. eBay is faked; every shop and product is invented.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { makeCloud } from './fake-cloud.mjs';
import { openApp } from './open-app.mjs';

Object.assign(process.env, { EBAY_CLIENT_ID: 'id', EBAY_CLIENT_SECRET: 'test-secret', EBAY_RUNAME: 'ru', SUPABASE_SECRET_KEY: 'server-key', SUPABASE_URL: 'https://db.test' });
const handler = (await import('../api/ebay-search.js')).default;
const core = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../public/research-core.js', import.meta.url), 'utf8'), core);
const R = core.FLResearch;
const plain = v => JSON.parse(JSON.stringify(v));   // objects made inside the vm have another prototype

// ── CSV ──────────────────────────────────────────────────────

test('CSV: quotes, commas and line breaks inside fields, other separators, Excel\'s byte mark', () => {
  const got = R.readCsv('\ufeffTitle,Price,Shipping,Link\r\n"Lamp, ""tall""\r\nblack","$1,299.00",Free,https://shop.example/a?b=1,2\r\nMat,"12,99",,\r\n\r\nCup,8');
  assert.deepEqual(plain(got.items.map(i => [i.title, i.price, i.shipping, i.url])), [
    ['Lamp, "tall" black', 1299, 0, 'https://shop.example/a?b=1'], ['Mat', 12.99, null, ''], ['Cup', 8, null, '']]);
  assert.equal(got.read, 3); assert.equal(got.skipped.length, 0);
  assert.equal(R.readCsv('Item name;Current price\nLamp;5,50').items[0].price, 5.5);
  assert.equal(R.readCsv('Title\tPrice\nLamp, small\t5').items[0].title, 'Lamp, small');
  assert.match(R.readCsv('Title,Price\nLamp,5\n"Mat,6\nCup,7').notes.join(), /never closed/);
});

test('CSV: says how many rows were read and why each skipped one was skipped, by its line in the file', () => {
  const got = R.readCsv('title,price,url,image,seller,qty,item number\n"Two\nlines",5,https://www.ebay.com/itm/110000000001,,shop,4,\n,5\nMat,abc\nCup,\nSame,6,,,,,110000000001\nBad link,7,javascript:alert(1),ftp://x\n');
  assert.equal(got.read, 6);
  assert.deepEqual(plain(got.skipped), [{ line: 4, why: 'no title' }, { line: 5, why: 'the price "abc" is not a number' }, { line: 6, why: 'no price' }, { line: 7, why: 'the same listing as line 2' }]);
  assert.deepEqual(plain(got.items.map(i => [i.id, i.url, i.image, i.quantity])), [['110000000001', 'https://www.ebay.com/itm/110000000001', '', 4], ['', '', '', null]]);
  assert.match(got.notes.join(), /2 links were left out/);
  assert.match(R.readCsv('name,cost\nx,1').error, /no price column/);
  assert.match(R.readCsv('  \n').error, /empty/);
  assert.equal(R.readCsv('title,price\n' + 'x,1\n'.repeat(5001)).items.length, 5000);
});

// ── Score ────────────────────────────────────────────────────

const TOPS = [[11700, 'Home & Garden'], [1281, 'Pet Supplies'], [888, 'Sporting Goods'], [220, 'Toys & Hobbies'], [2984, 'Baby'], [26395, 'Health & Beauty'], [293, 'Consumer Electronics'], [14339, 'Crafts']];
const NOUNS = ['lamp', 'cushion', 'rope', 'puzzle', 'blanket', 'brush', 'speaker', 'yarn', 'kettle', 'leash', 'racket', 'robot'];
const listings = (n, make) => Array.from({ length: n }, (_, i) => ({ title: `${NOUNS[i % 12]} ${String.fromCharCode(97 + i % 26)}one${i} style${i * 7} kind${i * 3}`, price: 10 + i * 1.37, category: 'Lamps', categories: [{ id: '20697' }, { id: '11700' }], country: 'US', place: 'US 100', deliveryDays: 5, ...make?.(i) }));

test('score: each reason says what was seen, and its points add up to the score', () => {
  const busy = listings(40, i => ({
    title: `Homvex adjustable folding portable ${NOUNS[i % 4]}`, price: 20 + i + .97, category: 'x' + i % 8, categories: [{ id: String(TOPS[i % 8][0]) }], place: 'US ' + i % 7, deliveryDays: i % 4 ? 18 : 4,
  }));
  const s = R.score({ items: busy, total: 2500 });
  assert.equal(s.enough, true);
  assert.equal(s.score, s.reasons.reduce((a, r) => a + r.points, 0)); assert.equal(s.score, 100);
  const said = s.reasons.map(r => r.text).join('\n');
  for (const fact of [/8 different main categories/, /30 of 40 listings say the item is in the US but may take more than 12 days/, /7 different areas/, /"homvex" on 40 listings in 8 categories/, /40 of 40 titles/, /100% of the prices end in \.97/, /2,500 active listings/]) assert.match(said, fact);
  assert.doesNotMatch(JSON.stringify(s), /is a dropshipper|fraud|scam|fake/i);
});

test('score: an ordinary shop gets a low one, and .99 prices alone hardly count', () => {
  assert.equal(R.score({ items: listings(60), total: 60 }).score, 0);
  const s = R.score({ items: listings(60, i => ({ price: i + 5.99 })), total: 60 });
  assert.deepEqual(plain(s.reasons.map(r => r.points)), [5]);
});

test('score: too little to go on is "Not enough listings to judge", never a low number', () => {
  for (const items of [[], listings(9), listings(80, () => ({ category: '', categories: [], country: '', place: '', deliveryDays: null }))]) {
    const s = R.score({ items, total: 5000 });
    assert.equal(s.enough, false); assert.equal(s.message, 'Not enough listings to judge'); assert.equal(s.score, undefined); assert.ok(s.why);
  }
  assert.match(R.score({ items: listings(9), total: 5000 }).why, /are 9 listings here/);
  const some = R.score({ items: listings(30, () => ({ deliveryDays: null })), total: 30 });
  assert.equal(some.enough, true); assert.deepEqual(plain(some.unknown), ['delivery dates'], 'says what it could not check');
});

// ── Search phrase ────────────────────────────────────────────

test('search phrase: filler goes, what describes the product stays', () => {
  for (const [title, phrase] of [
    ['🔥BRAND NEW!! Homvex 3-Tier Rolling Cart w/ Wheels ★FREE SHIPPING★ US Seller', 'Homvex 3-Tier Rolling Cart Wheels'],
    ['NEW Balance 990v5 Running Shoes Mens Size 10.5 NEW IN BOX', 'NEW Balance 990v5 Running Shoes Mens'],
    ['Womens Winter Coat S M L XL XXL Multiple Colors Fast Free Shipping', 'Womens Winter Coat'],
    ['LED TV 55" 4K QN55 – Free 2 Day Shipping', 'LED TV 55" 4K QN55'],
    ['Picture Frame Size 12x16 Black Wood', 'Picture Frame Size 12x16 Black Wood'],
    ['8 Pack Size D Batteries', '8 Pack Size D Batteries'], ['Sugar Free Candy Gift Box', 'Sugar Free Candy Gift Box'],
    ['Lamp Desk Lamp for Office', 'Lamp Desk Office'], ['𝗡𝗘𝗪 Garden Hose 50 ft™', 'Garden Hose 50 ft'], ['🔥🔥 NEW', ''],
  ]) assert.equal(R.cleanPhrase(title), phrase, title);
  assert.ok(R.cleanPhrase('longword'.repeat(3) + ' ' + Array.from({ length: 40 }, (_, i) => 'descriptive' + i).join(' ')).length <= 100);
  assert.equal(R.soldLink('a&b=c #1'), 'https://www.ebay.com/sh/research?marketplace=EBAY-US&tabName=SOLD&keywords=a%26b%3Dc%20%231');
});

// ── Untrusted input ──────────────────────────────────────────

test('extension payload: every field is checked', () => {
  const good = R.readPayload({ v: 1, url: 'https://www.ebay.com/itm/110000000001', title: ' Desk  lamp ', source: 'ebay', cost: 5.005, price: '12.50', shipping: null });
  assert.deepEqual(plain(good), { v: 1, url: 'https://www.ebay.com/itm/110000000001', title: 'Desk lamp', source: 'ebay', cost: 5.01, price: 12.5, shipping: null, ebay: '', confidence: '' });
  const match = R.readPayload({ v: 1, url: 'https://www.amazon.com/dp/B0TEST1234', title: 'Lamp', ebay: 'https://www.ebay.com/itm/110000000001?x=1', confidence: 'likely' });
  assert.deepEqual([match.ebay, match.confidence, match.source], ['https://www.ebay.com/itm/110000000001', 'likely', 'amazon']);
  const odd = R.readPayload({ v: 1, title: 'Lamp', ebay: 'https://notebay.com/itm/110000000001', confidence: 'certain' });
  assert.deepEqual([odd.ebay, odd.confidence], ['', '']);

  const p = x => R.readPayload({ v: 1, title: 'Lamp', ...x });
  for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'file:///c:/x', '//shop.example', 'https://user:pw@shop.example/', 'https://shop.example/"><img src=x>', 'https://shop.example/' + 'a'.repeat(3000), 'https://localhost/x', 5, null, {}]) assert.equal(p({ url }).url, '', String(url).slice(0, 40));
  assert.equal(p({ title: '<img src=x onerror=alert(1)>Lamp <b>big</b><script>steal()</script>' }).title, 'Lamp big');
  assert.equal(p({ title: 'x'.repeat(100000) }).title.length, 300);
  for (const bad of [-1, NaN, Infinity, 1e12, 'abc', [], {}, true]) assert.equal(p({ cost: bad }).cost, null, String(bad));
  for (const bad of [null, undefined, 'x', 5, [], {}, { v: 2, title: 'Lamp' }, { v: 1 }, { v: 1, title: { toString: () => 'x' } }, { v: 1, title: '<b></b>', url: 'javascript:1' }]) assert.equal(R.readPayload(bad), null);
});

test('an Amazon link is always marked as Amazon, by the page and by the database, whatever anyone says it is', () => {
  const sql = fs.readFileSync(new URL('../supabase/migrations/20261222010000_research.sql', import.meta.url), 'utf8');
  const rule = new RegExp(sql.match(/source_url !~\* '([^']+)'/)[1], 'i');
  const amazon = ['https://www.amazon.com/dp/B0TESTTEST', 'http://amazon.co.uk', 'https://smile.amazon.de:443/x', 'https://amzn.to/3x', 'https://a.co/d/x', 'HTTPS://WWW.AMAZON.COM?x=1'];
  const other = ['https://notamazon.com/x', 'https://shop.example/amazon.com/dp/x', 'https://a.com/x', 'https://amazon-deals.example/x', 'https://www.ebay.com/itm/110000000001'];
  for (const u of [...amazon, ...other]) { assert.equal(rule.test(u), amazon.includes(u), u); assert.equal(R.sourceOf(u) === 'amazon', amazon.includes(u), u); }
  assert.equal(R.readPayload({ v: 1, url: amazon[0], title: 'x', source: 'other' }).source, 'amazon');
  const row = f => R.itemRow({ id: 'x', title: 'Lamp', confidence: 'likely', ...f });
  assert.equal(row({ source_url: amazon[3], source: 'other' }).row.source, 'amazon');
  assert.equal(row({ source_url: '', source: 'amazon' }).row.source, 'amazon');
});

test('only a complete, valid match can be saved', () => {
  const row = f => R.itemRow({ id: 'x', title: 'Lamp', confidence: 'exact', ...f });
  assert.match(row({ title: ' ' }).error, /title/);
  for (const c of ['', 'maybe', 'Exact', undefined]) assert.match(row({ confidence: c }).error, /exact, likely or unsure/);
  assert.match(row({ source_url: 'javascript:alert(1)' }).error, /web address/);
  assert.match(row({ cost: '-3' }).error, /cost/);
  const { row: r } = row({ cost: '', target_price: '20', account_id: '' });
  assert.equal(r.cost, null, 'an unknown cost is not a cost of $0'); assert.equal(r.target_price, 20); assert.equal(r.account_id, null);
});

test('supplier links: {q} can never change which site opens', () => {
  assert.equal(R.readSupplier('W', 'https://{q}.example/x').error.length > 0, true);
  for (const t of ['javascript:alert("{q}")', 'https://shop.example/search', 'shop.example/{q}', 'https://shop.example/" onclick="x{q}']) assert.ok(R.readSupplier('W', t).error, t);
  const ok = R.readSupplier('W', 'https://shop.example/s?q={q}&again={q}');
  assert.equal(R.supplierLink(ok.url_template, 'a&b "c" O\'Neil/@evil.example'), 'https://shop.example/s?q=a%26b%20%22c%22%20O%27Neil%2F%40evil.example&again=a%26b%20%22c%22%20O%27Neil%2F%40evil.example');
});

// ── Server function ──────────────────────────────────────────

let ebay, asked;
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const realFetch = globalThis.fetch;
beforeEach(() => {
  asked = [];
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url);
    if (u.pathname === '/auth/v1/user') return o.headers.Authorization === 'Bearer jwt-a' ? json({ id: 'user-a' }) : json({}, 401);
    if (u.pathname.endsWith('/oauth2/token')) return json({ access_token: 'app-token-secret', expires_in: 7200 });
    assert.equal(u.host, 'api.ebay.com'); assert.equal(o.headers.Authorization, 'Bearer app-token-secret');
    asked.push({ path: u.pathname, q: Object.fromEntries(u.searchParams), headers: o.headers });
    return ebay(u);
  };
});
test.after(() => { globalThis.fetch = realFetch; });

async function call(body, { jwt = 'jwt-a', method = 'POST' } = {}) {
  const out = { headers: {} }, log = console.error;
  const res = { setHeader: (k, v) => { out.headers[k] = v; }, status: s => { out.status = s; return res; }, json: b => { out.body = b; return res; } };
  console.error = () => {};
  try { await handler({ method, headers: jwt ? { authorization: `Bearer ${jwt}` } : {}, body }, res); } finally { console.error = log; }
  return out;
}
const summary = (n, seller = 'test_shop') => ({
  itemId: `v1|${110000000000 + n}|0`, legacyItemId: String(110000000000 + n), title: 'Lamp ' + n, price: { value: '12.50', currency: 'USD' }, seller: { username: seller }, leafCategoryIds: ['20697'],
  categories: [{ categoryId: '11700', categoryName: 'Home & Garden' }, { categoryId: '20697', categoryName: 'Lamps' }], itemLocation: { country: 'US', postalCode: '100**' }, image: { imageUrl: 'https://i.ebayimg.com/x.jpg' },
  itemWebUrl: 'https://www.ebay.com/itm/x?hash=tracking', shippingOptions: [{ shippingCost: { value: '4.00' }, maxEstimatedDeliveryDate: new Date(Date.now() + 9.5 * 864e5).toISOString() }, { shippingCost: { value: '0.00' } }],
});

test('server: needs a sign-in, and never asks eBay without one', async () => {
  ebay = () => json({});
  assert.equal((await call({ seller: 'test_shop', q: 'lamp' }, { jwt: '' })).status, 401);
  assert.equal((await call({ seller: 'test_shop', q: 'lamp' }, { jwt: 'expired' })).status, 401);
  assert.equal((await call({}, { method: 'GET' })).status, 405);
  assert.equal(asked.length, 0);
});

test('server: a seller\'s listings, 200 at most, with "more" and without our token', async () => {
  ebay = () => json({ total: 643, itemSummaries: Array.from({ length: 250 }, (_, i) => summary(i)) });
  const r = await call({ seller: 'test_shop', q: 'lamp* (big), red', zip: '10001', category: '20697' });
  assert.equal(r.status, 200); assert.equal(r.headers['Cache-Control'], 'no-store');
  assert.equal(r.body.items.length, 200); assert.equal(r.body.total, 643); assert.equal(r.body.more, true);
  assert.deepEqual(asked[0].q, { limit: '200', offset: '0', q: 'lamp big red', category_ids: '20697', filter: 'sellers:{test_shop}' });
  assert.equal(asked[0].headers['X-EBAY-C-ENDUSERCTX'], 'contextualLocation=country%3DUS%2Czip%3D10001');
  const { id, price, shipping, category, url, deliveryDays, seller } = r.body.items[7];
  assert.deepEqual({ id, price, shipping, category, url, deliveryDays, seller }, { id: '110000000007', price: 12.5, shipping: 0, category: 'Lamps', url: 'https://www.ebay.com/itm/110000000007', deliveryDays: 10, seller: 'test_shop' });
  assert.doesNotMatch(JSON.stringify(r), /app-token-secret|test-secret|server-key/);

  ebay = () => json({ total: 643, itemSummaries: Array.from({ length: 43 }, (_, i) => summary(600 + i)) });
  assert.equal((await call({ seller: 'test_shop', q: 'lamp', offset: 600 })).body.more, false);
});

test('server: a name eBay doesn\'t know never shows other shops\' listings', async () => {
  ebay = () => json({ total: 2, itemSummaries: [summary(1, 'someone'), summary(2, 'someone_else')] });
  let r = await call({ seller: 'typo_shop', q: 'lamp' });
  assert.equal(r.status, 404); assert.match(r.body.error, /does not know a seller called "typo_shop"/);
  ebay = () => json({ warnings: [{ errorId: 12003 }], itemSummaries: [summary(1, 'someone')] });
  assert.equal((await call({ seller: 'typo_shop', q: 'lamp' })).status, 404);
  ebay = () => json({ total: 2, itemSummaries: [summary(1, 'permanentId9'), summary(2, 'permanentId9')] });
  r = await call({ seller: 'Test_Shop', q: 'lamp' });
  assert.deepEqual(r.body.items.map(i => i.seller), ['Test_Shop', 'Test_Shop'], 'eBay may send a permanent id instead of the name');
});

test('server: refuses bad input before asking eBay', async () => {
  ebay = () => json({});
  for (const [body, says] of [[{ seller: 'test_shop' }, /keyword or a category/], [{}, /keyword or a category/], [{ category: '20697' }, /seller or some words/], [{ seller: 'a|b', q: 'x' }, /username/], [{ seller: 'a},price:[1..2', q: 'x' }, /username/],
    [{ seller: 'a'.repeat(80), q: 'x' }, /username/], [{ seller: 'a', category: '1,2' }, /category number/], [{ seller: 'a', q: 'x', offset: 13 }, /page/], [{ seller: 'a', q: 'x', offset: 10000 }, /page/], [{ action: 'item', id: '../../order' }, /item number/], ['{broken', /could not be read/]]) {
    const r = await call(body);
    assert.equal(r.status, 400, JSON.stringify(body)); assert.match(r.body.error, says);
  }
  assert.equal(asked.length, 0);
  await call({ seller: 'a', q: 'word '.repeat(5000) });
  assert.ok(asked[0].q.q.length <= 100);
});

test('server: eBay\'s refusals are explained', async () => {
  const refuse = (status, errorId) => { ebay = () => json({ errors: [{ errorId, message: 'Access denied' }] }, status); return call({ seller: 'test_shop', q: 'x' }); };
  let r = await refuse(403, 1100);
  assert.equal(r.status, 403); assert.equal(r.body.code, 'buy_api_denied'); assert.match(r.body.error, /not approved this app .*CSV import/);
  r = await refuse(429, 2001); assert.equal(r.status, 429); assert.match(r.body.error, /too often/);
  r = await refuse(409, 12013); assert.equal(r.status, 400); assert.match(r.body.error, /too broad/);
  r = await refuse(401, 1001); assert.equal(r.status, 502, 'not a 401: the owner is signed in, the app\'s keys are wrong'); assert.match(r.body.error, /keys/);
  ebay = () => { throw new Error('socket app-token-secret'); };
  r = await call({ seller: 'test_shop', q: 'x' }); assert.equal(r.status, 504); assert.doesNotMatch(JSON.stringify(r), /secret/);
});

test('server: checking one listing again: price, ended, or the cheapest of its options', async () => {
  ebay = () => json({ title: 'Lamp', price: { value: '18.49' }, shippingOptions: [{ shippingCost: { value: '3' } }] });
  let r = await call({ action: 'item', id: '110000000001' });
  assert.equal(r.body.price, 18.49); assert.equal(r.body.shipping, 3); assert.equal(r.body.ended, false);
  ebay = () => json({ errors: [{ errorId: 11001 }] }, 404);
  r = await call({ action: 'item', id: 'v1|110000000001|0' }); assert.equal(r.status, 200); assert.equal(r.body.ended, true); assert.equal('price' in r.body, false);
  ebay = () => json({ title: 'Lamp', price: { value: '5' }, itemEndDate: '2020-01-01T00:00:00.000Z' });
  assert.equal((await call({ action: 'item', id: '110000000001' })).body.ended, true);
  ebay = u => (u.pathname.endsWith('get_items_by_item_group') ? json({ items: [{ price: { value: '30' } }, { price: { value: '9' }, estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'OUT_OF_STOCK' }] }, { price: { value: '20' } }] }) : json({ errors: [{ errorId: 11006 }] }, 400));
  r = await call({ action: 'item', id: '110000000001' }); assert.equal(r.body.price, 20, 'cheapest one that can be bought'); assert.equal(r.body.options, true);
});

// ── The page itself ──────────────────────────────────────────

/** Opens the app on the research page, with a database that has (or lacks) the research tables. */
async function openResearch({ rows = {}, tables = true, ...opts } = {}) {
  const app = await openApp({ cloud: makeCloud(null), ...opts });
  const db = { research_items: [], research_sellers: [], research_sources: [], ...rows }, saves = [];
  const from = name => {
    let act = () => db[name], one = () => true;
    const q = { select: () => q, order: () => q, limit: () => q, eq: (k, v) => { one = r => r[k] === v; return q; },
      upsert: (list, how) => { saves.push([name, how.onConflict]); act = () => { for (const r of list) { const i = db[name].findIndex(x => x.id === r.id); if (i < 0) db[name].push(plain(r)); else Object.assign(db[name][i], plain(r)); } return null; }; return q; },
      delete: () => { act = () => { db[name] = db[name].filter(r => !one(r)); return null; }; return q; }, update: p => { act = () => { db[name].filter(one).forEach(r => Object.assign(r, p)); return null; }; return q; },
      then: (ok, bad) => Promise.resolve(tables ? { data: plain(act()), error: null } : { data: null, error: { code: 'PGRST205', message: 'no table' } }).then(ok, bad) };
    return q;
  };
  app.run('globalThis').testFrom = from;
  app.run("supa.from = testFrom; globalThis.L = {}; ge('page-research').addEventListener = (t, f) => { L[t] = f; }; goTo('research'); ge('rs-editor').contains = () => true");
  await app.settle();
  return { app, db, saves, press: async (what, data = {}) => { app.run('globalThis').pressed = { dataset: { do: what, ...data }, textContent: '' }; app.run('L.click({ target: { closest: () => pressed } })'); await app.settle(); } };
}
const AMAZON = { v: 1, url: 'https://www.amazon.com/dp/B0TESTTEST', title: 'Desk "lamp" <b>big</b>', source: 'other', cost: 10, price: 30, shipping: 2 };

test('from the extension: the card is filled in, and nothing is saved until Save is pressed', async () => {
  const { app, db, saves, press } = await openResearch();
  app.view('Dropshipping');
  assert.equal(app.run(`FLResearchPage.prefill(${JSON.stringify(AMAZON)})`), true);
  await app.settle();
  assert.equal(app.el('rs-e-title').value, 'Desk "lamp" big'); assert.equal(app.el('rs-e-cost').value, '10');
  assert.equal(saves.length, 0);

  app.set({ 'rs-e-confidence': 'likely', 'rs-e-source': 'other', 'rs-e-account': app.account('Dropshipping'), 'rs-e-note': 'n' });
  await press('save-edit');
  const [row] = db.research_items;
  assert.equal(row.source, 'amazon'); assert.equal(row.account_id, app.account('Dropshipping')); assert.equal(row.confidence, 'likely');
  assert.deepEqual([row.cost, row.shipping_cost, row.target_price], [10, 2, 30]);
  assert.match(app.el('rs-saved').innerHTML, /Research only until it's in hand/);
  assert.equal(app.run('FLResearchPage.prefill({ v: 1, url: "javascript:alert(1)" })'), false);
});

test('a match from a search: last active price and date are kept, own listings are no competition, no seller names are stored', async () => {
  const item = (n, seller, price) => ({ id: String(110000000000 + n), restId: `v1|${110000000000 + n}|0`, title: 'Tall desk lamp', price, shipping: 1, category: 'Lamps', categoryId: '20697', categories: [], image: '', url: 'https://www.ebay.com/itm/' + (110000000000 + n), seller });
  const cloud = makeCloud(null), sent = [];
  cloud.open();
  cloud.connections = [{ account_id: cloud.tables.accounts[0].id, ebay_username: 'My_Shop', refresh_expires_at: null, connected_at: '2026-12-01' }];
  const fetch = async (path, o) => { sent.push([path, JSON.parse(o.body)]); return json({ items: [item(1, 'other_shop', 25), item(2, 'my_shop', 5), item(3, 'third_shop', 22)], total: 3, offset: 0, limit: 200, more: false, checkedAt: '2026-12-20T10:00:00.000Z' }); };
  const { app, db, press } = await openResearch({ cloud, fetch });
  app.run('Object.assign(FLResearch.EBAY_ALLOWS, { suggestPrices: true, scoreSellers: true })');   // as if eBay had said yes
  app.set({ 'rs-seller': 'https://www.ebay.com/usr/other_shop', 'rs-q': 'lamp' });
  app.run("L.submit({ preventDefault() {}, target: { id: 'rs-search' } })");
  await app.settle();
  assert.deepEqual(sent, [['/api/ebay-search', { seller: 'other_shop', q: 'lamp', category: '', offset: 0, zip: '' }]]);
  await press('match', { i: '0' });
  app.set({ 'rs-e-confidence': 'exact', 'rs-e-cost': '8' });
  app.run('L.input({ target: ge("rs-e-cost") })');
  assert.match(app.el('rs-e-under').innerHTML, /\$23\.00/, 'lowest is 22 + 1 shipping, not the own listing at 6');
  assert.equal(app.el('rs-e-price').value, 22.99);
  await press('save-edit');
  const [row] = db.research_items;
  assert.deepEqual([row.ebay_item_id, row.last_price, row.last_checked_at, row.target_price, row.account_id], ['110000000001', 25, '2026-12-20T10:00:00.000Z', 22.99, null]);
  assert.equal(row.data.rivals.length, 2); assert.doesNotMatch(JSON.stringify(row), /_shop/);
});

test('as shipped: live eBay prices are only shown, and never used to suggest a price or to score a seller', async () => {
  const item = n => ({ id: String(110000000000 + n), restId: '', title: 'Tall desk lamp', price: 20 + n, shipping: 0, category: 'Lamps', categoryId: '20697', categories: [], image: '', url: '', seller: 'other_shop', country: 'CN', deliveryDays: 30 });
  const fetch = async () => json({ items: Array.from({ length: 40 }, (_, n) => item(n)), total: 5000, offset: 0, limit: 200, more: true, checkedAt: '2026-12-20T10:00:00.000Z' });
  const { app, db, press } = await openResearch({ fetch });
  assert.deepEqual(app.json('FLResearch.EBAY_ALLOWS'), { suggestPrices: false, scoreSellers: false });
  app.set({ 'rs-seller': 'other_shop', 'rs-q': 'lamp' });
  app.run("L.submit({ preventDefault() {}, target: { id: 'rs-search' } })"); await app.settle();
  assert.match(app.el('rs-results').innerHTML, /No dropshipper score for live eBay results/);
  assert.doesNotMatch(app.el('rs-results').innerHTML, /out of 100/);

  await press('match', { i: '0' });
  app.set({ 'rs-e-cost': '8', 'rs-e-confidence': 'exact' }); app.run('L.input({ target: ge("rs-e-cost") })');
  await press('find-rivals');
  assert.match(app.el('rs-e-rivals').innerHTML, /\$20\.00/, 'shown'); assert.doesNotMatch(app.el('rs-e-rivals').innerHTML, /checkbox/);
  assert.equal(String(app.el('rs-e-price').value), '', 'but nothing is suggested from them');
  assert.match(app.el('rs-e-undernote').textContent, /Type the lowest price you found/);

  app.set({ 'rs-e-beat': '30' }); app.run('L.input({ target: ge("rs-e-beat") })');
  assert.equal(app.el('rs-e-price').value, 29.99, 'a price you type is used');
  await press('save-edit');
  assert.equal(db.research_items[0].data.beat, 30); assert.deepEqual(db.research_items[0].data.rivals, []);
});

test('a match for a product that was saved without a cost goes into that product', async () => {
  const saved = { id: 'r1', title: 'Saved lamp', phrase: 'desk lamp', account_id: null, source: 'other', source_url: null, cost: null, shipping_cost: null, target_price: 25, note: 'my note', confidence: 'unsure', ebay_item_id: '110000000001', last_price: 31, data: {}, created_at: '2026-12-01', updated_at: '2026-12-01' };
  const { app, db, press } = await openResearch({ rows: { research_items: [saved] } });
  const send = async more => { app.run(`FLResearchPage.prefill(${JSON.stringify({ ...AMAZON, ebay: 'https://www.ebay.com/itm/110000000001', confidence: 'likely', ...more })})`); await app.settle(); };
  await send();
  assert.equal(app.el('rs-e-price').value, '25', 'your price stays'); assert.equal(app.el('rs-e-cost').value, '10'); assert.equal(app.el('rs-e-note').value, 'my note');
  app.set({ 'rs-e-confidence': 'likely', 'rs-e-source': 'amazon' }); await press('save-edit');
  assert.equal(db.research_items.length, 1);
  assert.deepEqual([db.research_items[0].id, db.research_items[0].cost, db.research_items[0].target_price, db.research_items[0].note, db.research_items[0].source], ['r1', 10, 25, 'my note', 'amazon']);
  await send({ cost: 7 }); app.set({ 'rs-e-confidence': 'likely', 'rs-e-source': 'amazon' }); await press('save-edit');
  assert.equal(db.research_items.length, 2, 'one that has a cost already is never written over');
});

test('the photo check: a clear no, a yes that takes more than a photo, and a question for the rest', () => {
  const box = vm.createContext({}); vm.runInContext(fs.readFileSync(new URL('../public/photo-check.js', import.meta.url), 'utf8'), box);
  const say = (level, score, against, scores) => box.FLPhotoCheck.decide({ level, score, against }, scores);
  assert.equal(say('exact', 95, 0, []), 'yes', 'a barcode is enough');
  assert.equal(say('likely', 70, 0, [0.3, 0.95]), 'yes'); assert.equal(say('unsure', 50, 0, [0.95, 0.96]), 'yes', 'two of the same photos');
  assert.equal(say('unsure', 50, 0, [0.95]), 'ask'); assert.equal(say('likely', 70, 0, [0.91]), 'ask', 'a lookalike');
  assert.equal(say('likely', 90, 0.5, [0.99, 0.99]), 'ask', 'the same photos in another color or pack'); assert.equal(say('unsure', 60, 1, [1, 1, 1]), 'ask', 'or in another size');
  assert.equal(say('unsure', 50, 0, [0.3]), 'no'); assert.equal(say('likely', 80, 0, [0.3]), 'ask', 'nearly the same title: a person looks');
  assert.equal(say('different', 20, 0, [0.55]), 'no'); assert.equal(say('different', 20, 0, [0.7]), 'ask');
  assert.equal(say('likely', 80, 0, []), 'ask', 'never a yes without the photos'); assert.equal(say('different', 20, 0, []), 'no');
});

test('finding on Amazon from the app: result by result, a question where it is unsure, and nothing saved without an answer', async () => {
  const row = (n, more) => ({ id: 'r' + n, title: 'Desk lamp ' + n, phrase: 'desk lamp', account_id: null, source: 'other', source_url: null, cost: null, shipping_cost: null, target_price: 40, note: 'n' + n, confidence: 'unsure', ebay_item_id: '11000000000' + n, last_price: 41, data: {}, created_at: '2026-12-0' + n, updated_at: '2026-12-01', ...more });
  const { app, db, saves, press } = await openResearch({ rows: { research_items: [row(1), row(2), row(3, { cost: 5 }), row(4, { target_price: null })] } });
  const page = app.run('globalThis'), html = () => app.el('rs-saved').innerHTML, question = () => app.el('rs-ask').innerHTML, listed = [], opened = [];
  const saved = id => db.research_items.find(r => r.id === id);
  const result = (id, level, score, price, more) => ({ item: { id, url: 'https://www.amazon.com/dp/' + id, title: 'Lamp ' + id + ' <img src=x onerror=alert(1)>', image: 'https://m.media-amazon.com/images/I/x.jpg', photos: ['https://m.media-amazon.com/images/I/x.jpg', 'https://m.media-amazon.com/images/I/y.jpg'], price, shipping: 3 }, match: { level, score, against: 0, reasons: [{ good: true, text: 'Same <b>barcode</b>' }], ...more } });
  const ebay = { title: 'The listing', photos: ['https://i.ebayimg.com/images/g/a/s-l500.jpg'], price: 50, shipping: 0, read: true };
  const shelf = {
    110000000001: [result('B0OTHER000', 'different', 10, 5), result('B0EXACT000', 'exact', 95, 12)],
    110000000002: [result('B0SECOND00', 'unsure', 50, 9), result('B0FIRST000', 'unsure', 60, null), result('B0THIRD000', 'unsure', 40, 8)],
    110000000004: [result('B0LAST0000', 'unsure', 50, 20)],
  };
  const all = Object.values(shelf).flat();

  page.FLExtension = { DOWNLOAD: 'https://github.com/x', hello: async () => null, list: async () => assert.fail('not without the extension') };
  await press('find-all'); assert.match(app.el('rs-savedmsg').innerHTML, /needs the FlipLedger Chrome extension/);
  page.FLExtension.hello = async () => ({ version: '2.3.0' });
  await press('find-all'); assert.match(app.el('rs-savedmsg').innerHTML, /You have 2\.3\.0/);

  page.FLExtension = { hello: async () => ({ version: '2.10.0' }), photo: async () => null, list: async q => { listed.push(q.id); return { state: 'found', ebay, ranked: shelf[q.id] }; }, open: async (from, item) => { assert.equal(from.title, ebay.title); opened.push(item.id); return { state: 'found', ...all.find(x => x.item.id === item.id) }; } };
  assert.match(app.el('rs-finder').innerHTML, /Find 3 without a cost/);
  await press('find-all'); await app.settle();
  assert.deepEqual([...listed].sort(), ['110000000001', '110000000002', '110000000004'], 'the one with a cost is left alone');
  assert.deepEqual([...opened].sort(), ['B0EXACT000', 'B0FIRST000', 'B0LAST0000', 'B0SECOND00'], 'a clear no is not opened; one that is out of stock is passed over; a question stops there');
  assert.match(html(), /Same &lt;b&gt;barcode/); assert.doesNotMatch(html() + question(), /<img src=x/); assert.match(html(), /\$15\.00<\/b> with shipping/);
  assert.equal(saves.length, 0); assert.equal(saved('r1').cost, null, 'only shown so far');
  assert.match(app.el('rs-finder').innerHTML, /Use the 1 good match</, 'questions are not among the good ones');

  assert.match(question(), /Is this the same product/); assert.match(question(), /1 more product waiting/);
  assert.match(question(), /B0SECOND00/); assert.match(question(), /1 more result after/);
  await press('ask-no', { id: 'r2' }); await app.settle();
  assert.equal(opened.at(-1), 'B0THIRD000', 'on to the next one'); assert.equal(listed.length, 3, 'without searching again');
  assert.match(question(), /B0LAST0000/, 'the one that waited longest comes first'); assert.match(question(), /This is the last result/);
  await press('ask-more', { id: 'r4' }); assert.match(question(), /rs-more/);
  await press('ask-yes', { id: 'r4' }); await app.settle();
  assert.deepEqual([saved('r4').cost, saved('r4').target_price, saved('r4').confidence], [23, 50, 'likely'], 'no price of your own: the one of the listing');
  assert.match(question(), /B0THIRD000/);
  await press('ask-no', { id: 'r2' }); await app.settle();
  assert.match(html(), /No match on the first page of Amazon\. 3 results checked/); assert.equal(question(), ''); assert.equal(saved('r2').cost, null);

  await press('use-good');
  assert.deepEqual([saved('r1').cost, saved('r1').source, saved('r1').source_url, saved('r1').confidence, saved('r1').target_price, saved('r1').note], [15, 'amazon', 'https://www.amazon.com/dp/B0EXACT000', 'exact', 40, 'n1']);

  db.research_items.filter(r => r.id !== 'r3').forEach(r => { r.cost = null; });
  const again = await openResearch({ rows: { research_items: db.research_items } }), there = again.app.run('globalThis'); let calls = 0;
  there.FLExtension = { hello: async () => ({ version: '2.4.0' }), photo: async () => null, list: async () => { calls++; return { state: 'check', site: 'amazon' }; } };
  await again.press('find-all'); await again.app.settle();
  assert.equal(calls, 1, 'the rest is not tried'); assert.match(again.app.el('rs-saved').innerHTML, /Amazon wants to check that a person is there/); assert.match(again.app.el('rs-finder').innerHTML, /Find 2 without/);
  // Stop while it is searching: nothing more is opened
  let answer; calls = 0;
  there.FLExtension.list = () => { calls++; return new Promise(ok => { answer = ok; }); }; there.FLExtension.open = async () => assert.fail('stopped');
  const run = again.press('find-all'); await again.app.settle(); await again.press('stop-finding'); answer({ state: 'found', ebay, ranked: shelf[110000000001] }); await run; await again.app.settle();
  assert.equal(calls, 1); assert.match(again.app.el('rs-finder').innerHTML, /Find \d without/);
});

test('by itself: off until switched on, one product at a time, sure ones saved with undo, questions kept, a robot check pauses it', async () => {
  const row = (n, more) => ({ id: 'r' + n, title: 'Desk lamp ' + n, phrase: 'desk lamp', account_id: null, source: 'other', source_url: null, cost: null, shipping_cost: null, target_price: 40, note: 'n' + n, confidence: 'unsure', ebay_item_id: '11000000000' + n, last_price: 41, data: { ebay_url: 'x' }, created_at: '2026-12-0' + n, updated_at: '2026-12-01', ...more });
  const rows = { research_items: [row(1), row(2), row(3), row(4, { cost: 5 })] }, storage = new Map(), listed = [];
  const { app, db, press } = await openResearch({ rows, storage }), page = app.run('globalThis'), saved = id => db.research_items.find(r => r.id === id);
  const result = (id, level) => ({ item: { id, url: 'https://www.amazon.com/dp/' + id, title: 'Lamp', image: '', photos: ['https://m.media-amazon.com/images/I/x.jpg'], price: 12, shipping: 0 }, match: { level, score: 60, against: 0, reasons: [] } });
  const shelf = { 110000000001: result('B0QUESTION', 'unsure'), 110000000002: result('B0EXACT000', 'exact') }, ebay = { title: 'L', photos: [], price: 50, shipping: 0, read: true };
  const link = { hello: async () => ({ version: '2.4.0' }), photo: async () => null, list: async q => { listed.push(q.id); return shelf[q.id] ? { state: 'found', ebay, ranked: [shelf[q.id]] } : { state: 'check', site: 'amazon' }; }, open: async (e, i) => ({ state: 'found', ...Object.values(shelf).find(x => x.item.id === i.id) }) };
  page.FLExtension = link;
  const tick = async (a = app) => { await a.run('FLResearchPage.autoTick()'); await a.settle(); }, flip = async on => { page.box = { id: 'rs-byitself', checked: on, dataset: {} }; app.run('L.change({ target: box })'); await app.settle(); };

  await tick(); assert.equal(listed.length, 0, 'off at first');
  app.confirms = false; await flip(true); assert.equal(listed.length, 0, 'off when the question is answered with no'); assert.match(app.alerts.at(-1), /Amazon's terms/);
  app.confirms = true; await flip(true); assert.equal(listed.length, 1, 'one product, then a pause');
  assert.match(app.el('rs-ask').innerHTML, /B0QUESTION/); assert.equal(saved('r1').cost, null, 'a question is never saved by itself');
  await tick(); assert.deepEqual(listed, ['110000000001', '110000000002'], 'the question does not hold up the next one');
  assert.deepEqual([saved('r2').cost, saved('r2').confidence, saved('r2').note, saved('r2').data.ebay_url, !!saved('r2').data.auto], [12, 'exact', 'n2', 'x', true]);
  await tick(); assert.equal(listed.length, 3); assert.match(app.el('rs-auto').innerHTML, /Paused/); await tick(); assert.equal(listed.length, 3, 'nothing after a robot check');

  // Closed and opened again: the question is still there and is not looked up again
  const again = await openResearch({ rows: { research_items: db.research_items }, storage }); again.app.run('globalThis').FLExtension = link;
  assert.match(again.app.el('rs-ask').innerHTML, /B0QUESTION/);
  await again.press('undo-auto', { id: 'r2' }); const back = again.db.research_items.find(r => r.id === 'r2');
  assert.deepEqual(plain([back.cost, back.source_url, back.source, back.data]), [null, null, 'other', { ebay_url: 'x' }]);
  await again.press('auto-go'); assert.deepEqual(listed.slice(3), ['110000000003'], 'only the one the robot check stopped, not the undone one');
  await again.press('ask-yes', { id: 'r1' }); assert.equal(again.db.research_items.find(r => r.id === 'r1').cost, 12); assert.equal(storage.has('fl_research_asks'), false);

  // The daily limit, and a tab that was told to stay out of it
  const full = new Map([['fl_research_auto', JSON.stringify({ on: true, day: new Date().toLocaleDateString('en-CA'), n: 20 })]]), idle = await openResearch({ rows: { research_items: [row(3)] }, storage: full }); idle.app.run('globalThis').FLExtension = link;
  await tick(idle.app); assert.equal(listed.length, 4); assert.match(idle.app.el('rs-auto').innerHTML, /Done for today/);
  const out = await openResearch({ rows: { research_items: [row(3)] }, storage: new Map([['fl_research_auto', '{"on":true}']]), hash: '#noauto' }); out.app.run('globalThis').FLExtension = link;
  await tick(out.app); assert.equal(listed.length, 4);
});

test('saving twice keeps one copy', async () => {
  const { app, db, saves, press } = await openResearch();
  app.run(`FLResearchPage.prefill(${JSON.stringify(AMAZON)})`);
  app.set({ 'rs-e-confidence': 'exact' });
  await Promise.all([press('save-edit'), press('save-edit')]);
  assert.equal(db.research_items.length, 1);
  assert.ok(saves.length && saves.every(([, key]) => key === 'user_id,id'), 'the same id is written over, not added');
});

test('the account toggle: other accounts\' research is hidden, research without an account shows everywhere', async () => {
  const { app } = await openResearch(), at = { created_at: '2026-12-01', updated_at: '2026-12-01', data: {}, confidence: 'unsure', source: 'other', last_price: null };
  const rows = { research_items: [{ ...at, id: '1', title: 'Air thing', account_id: app.account('AirPods') }, { ...at, id: '2', title: 'Drop thing', account_id: app.account('Dropshipping') }, { ...at, id: '3', title: 'Loose <i>thing</i>', account_id: null }] };
  const { app: page } = await openResearch({ rows });
  const shown = name => { page.view(name); page.run("goTo('research')"); return ['Air thing', 'Drop thing', 'Loose'].filter(t => page.el('rs-saved').innerHTML.includes(t)); };
  assert.deepEqual(shown('AirPods'), ['Air thing', 'Loose']);
  assert.deepEqual(shown('Dropshipping'), ['Drop thing', 'Loose']);
  assert.deepEqual(shown('All'), ['Air thing', 'Drop thing', 'Loose']);
  assert.doesNotMatch(page.el('rs-saved').innerHTML, /<i>/, 'titles are escaped');
});

test('says why it can\'t save: tables missing, or not signed in', async () => {
  const noTables = await openResearch({ tables: false });
  assert.equal(noTables.app.el('rs-note').textContent, 'This page needs the database upgrade first.');
  noTables.app.run(`FLResearchPage.prefill(${JSON.stringify(AMAZON)})`);
  noTables.app.set({ 'rs-e-confidence': 'exact' });
  await noTables.press('save-edit');
  assert.equal(noTables.app.el('rs-e-msg').innerHTML, 'This page needs the database upgrade first.');
  assert.equal(noTables.app.el('rs-e-title').value, 'Desk "lamp" big', 'what was typed is kept');

  const guest = await openResearch({ user: null });
  guest.app.run('useAsGuest()');
  guest.app.run(`FLResearchPage.prefill(${JSON.stringify(AMAZON)})`);
  guest.app.set({ 'rs-e-confidence': 'exact' });
  assert.match(guest.app.el('rs-e-profit').innerHTML, /\$\d/, 'the math works');
  await guest.press('save-edit');
  assert.match(guest.app.el('rs-e-msg').innerHTML, /Sign in to save/); assert.equal(guest.saves.length, 0);
});
