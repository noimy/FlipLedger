// Run with:  npm test      eBay and the database are faked; every listing and number here is invented.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, { EBAY_CLIENT_ID: 'id', EBAY_CLIENT_SECRET: 'test-secret', EBAY_RUNAME: 'ru', SUPABASE_SECRET_KEY: 'server-key', SUPABASE_URL: 'https://db.test' });
const { encrypt } = await import('../api/_lib/ebay.js');
const store = (await import('../api/store-tools.js')).default;
await import('../public/photo-clean.js');
const S = globalThis.FLStore, P = globalThis.FLPhotoClean;
const ONE = '11111111-1111-4111-8111-111111111111', THEIRS = '33333333-3333-4333-8333-333333333333';
const ITEM = (id, title, more = '') => `<Item><ItemID>${id}</ItemID><Title>${title}</Title><SellingStatus><CurrentPrice currencyID="USD">24.5</CurrentPrice></SellingStatus><QuantityAvailable>3</QuantityAvailable><ListingType>FixedPriceItem</ListingType>${more}</Item>`;
const LIST = `<GetMyeBaySellingResponse><Ack>Success</Ack><ActiveList><ItemArray>${ITEM('110000000001', 'Tom &amp; Co lamp &#39;big&#39;', '<SKU>B0TESTLMP1</SKU><WatchCount>4</WatchCount>')}${ITEM('110000000002', 'Shirt', '<Variations><Variation><SKU>B0TESTMUG1</SKU></Variation></Variations>')}</ItemArray><PaginationResult><TotalNumberOfPages>2</TotalNumberOfPages><TotalNumberOfEntries>203</TotalNumberOfEntries></PaginationResult></ActiveList></GetMyeBaySellingResponse>`;

let calls, ours, answers, patched;
beforeEach(() => { calls = []; ours = []; answers = {}; patched = []; });
const json = (data, status = 200) => new Response(data === null ? null : JSON.stringify(data), { status });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), table = u.pathname.split('/').pop();
  if (u.pathname === '/auth/v1/user') return o.headers.Authorization === 'Bearer jwt-a' ? json({ id: 'user-a', user_metadata: {} }) : json({}, 401);
  if (u.pathname === '/identity/v1/oauth2/token') { calls.push(['token', new URLSearchParams(o.body).get('scope').includes('sell.inventory')]); return json({ access_token: 'access' }); }
  if (u.host === 'db.test') {
    assert.equal(u.searchParams.get('user_id'), 'eq.user-a', 'only this user');
    if (o.method === 'PATCH') { patched.push([u.searchParams.get('id'), JSON.parse(o.body)]); return json(null, 204); }
    if (table === 'ebay_accounts') return json(u.searchParams.get('id') === 'eq.' + ONE ? [{ id: ONE, name: 'Shop One', is_default: true }] : []);
    if (table === 'ebay_tokens') return json([{ token_enc: encrypt({ u: 'user-a', a: ONE, rt: 'r' }) }]);
    if (table === 'listings') { assert.equal(u.searchParams.get('account_id'), 'eq.' + ONE); return json(ours); }
  }
  if (u.pathname === '/ws/api.dll') { const name = o.headers['X-EBAY-API-CALL-NAME']; calls.push([name, o.body]); return new Response(answers[name] || '<x><Ack>Success</Ack></x>'); }
  if (u.host === 'api.ebay.com') { calls.push([u.pathname, o.body && JSON.parse(o.body), o.headers['X-EBAY-C-MARKETPLACE-ID']]); return answers[u.pathname] ? answers[u.pathname]() : json({}); }
  throw new Error('unexpected request: ' + url);
};
async function act(action, more = {}, jwt = 'jwt-a') {
  const out = {}, res = { setHeader() {}, status: s => { out.http = s; return res; }, json: b => { Object.assign(out, b); return res; } }, log = console.error;
  console.error = () => {};
  try { await store({ method: 'POST', headers: { authorization: 'Bearer ' + jwt }, body: { action, account: ONE, name: 'Shop One', ...more } }, res); } finally { console.error = log; }
  return out;
}

test('reads what is live on eBay, also with choices and odd characters', async () => {
  answers.GetMyeBaySelling = LIST;
  const r = await act('live', { page: 2 });
  assert.deepEqual([r.http, r.pages, r.total, r.items.length], [200, 2, 203, 2]);
  const [lamp, shirt] = r.items;
  assert.deepEqual([lamp.title, lamp.sku, lamp.price, lamp.quantity, lamp.watchers, lamp.choices], ["Tom & Co lamp 'big'", 'B0TESTLMP1', 24.5, 3, 4, false]);
  assert.deepEqual([shirt.sku, shirt.choices], ['', true], 'the SKU of a choice is not the SKU of the listing');
  assert.match(calls.at(-1)[1], /<PageNumber>2</);
  answers.GetMyeBaySelling = '<x><Ack>Failure</Ack><Errors><LongMessage>Busy.</LongMessage><SeverityCode>Error</SeverityCode></Errors></x>';
  assert.match((await act('live')).error, /eBay said: Busy/);
});

test('one account cannot act for another, and changes need the right name', async () => {
  assert.equal((await act('live', { account: THEIRS })).http, 404); assert.equal((await act('live', {}, 'nobody')).http, 401);
  for (const action of ['quantity', 'offer']) assert.equal((await act(action, { name: 'Shop Two', item: '110000000001', quantity: 0, percent: 10 })).code, 'account_name');
  assert.equal((await act('toString')).http, 400); assert.deepEqual(calls.filter(c => c[0] !== 'token'), []);
});

test('quantity: through the service that made the listing', async () => {
  assert.deepEqual([(await act('quantity', { item: '110000000001', quantity: 0 })).quantity, calls.at(-1)[0]], [0, 'ReviseInventoryStatus']);
  assert.match(calls.at(-1)[1], /<ItemID>110000000001<\/ItemID><Quantity>0</);
  answers.ReviseInventoryStatus = '<x><Ack>Failure</Ack><Errors><LongMessage>Invalid quantity.</LongMessage><SeverityCode>Error</SeverityCode></Errors></x>';
  assert.match((await act('quantity', { item: '110000000001', quantity: 0 })).error, /Invalid quantity\. To allow 0, turn on/);
  ours = [{ id: 'row', sku: 'FL1', ebay_offer_id: '77' }];
  answers['/sell/inventory/v1/bulk_update_price_quantity'] = () => json({ responses: [{ statusCode: 200 }] });
  assert.equal((await act('quantity', { item: '110000000001', quantity: 0 })).http, 200);
  assert.deepEqual(calls.at(-1)[1], { requests: [{ sku: 'FL1', shipToLocationAvailability: { quantity: 0 }, offers: [{ offerId: '77', availableQuantity: 0 }] }] }, 'never a price');
  assert.deepEqual(patched, [['eq.row', { quantity: 0 }]]);
  answers['/sell/inventory/v1/bulk_update_price_quantity'] = () => json({ responses: [{ statusCode: 400, errors: [{ message: 'No.' }] }] }, 207);
  assert.match((await act('quantity', { item: '110000000001', quantity: 0 })).error, /did not change it: No/); assert.equal(patched.length, 1);
  for (const bad of [{ quantity: -1 }, { quantity: 1.5 }, { item: '1<2' }]) assert.equal((await act('quantity', { item: '110000000001', quantity: 1, ...bad })).http, 400);
});

test('offers: one listing at a time, no less than eBay\'s 5%', async () => {
  answers['/sell/negotiation/v1/find_eligible_items'] = () => json({ eligibleItems: [{ listingId: '110000000001' }] });
  assert.deepEqual((await act('waiting')).items, ['110000000001']); assert.equal(calls.at(-1)[2], 'EBAY_US'); assert.deepEqual(calls[0], ['token', true]);
  answers['/sell/negotiation/v1/find_eligible_items'] = () => json(null, 204); assert.deepEqual((await act('waiting')).items, []);
  answers['/sell/negotiation/v1/send_offer_to_interested_buyers'] = () => json({ offers: [{}, {}] });
  assert.equal((await act('offer', { item: '110000000001', percent: 10, message: ' <b>Hi</b> ' })).sent, 2);
  assert.deepEqual(calls.at(-1)[1], { allowCounterOffer: false, message: 'bHi/b', offeredItems: [{ listingId: '110000000001', discountPercentage: '10', quantity: 1 }] });
  for (const percent of [4, 61, 'x', 7.5]) assert.equal((await act('offer', { item: '110000000001', percent })).http, 400);
});

test('which Amazon product is behind a listing, and what an offer leaves', () => {
  assert.equal(S.asinOf({ sku: '' }, { source_url: 'https://www.amazon.com/Some-Lamp/dp/B0TESTLMP1/ref=x' }), 'B0TESTLMP1'); assert.equal(S.asinOf({ sku: 'az-B0TESTMUG1-2' }), 'B0TESTMUG1');
  assert.equal(S.asinOf({ sku: 'LAMP-01' }, { source_url: 'https://shop.example/dp/B0TESTLMP1' }), ''); assert.equal(S.asinOf({ sku: 'XB0TESTMUG12' }), '');
  const o = S.offer(40, 10, 20, 4); assert.deepEqual([o.off, o.to], [10, 36]); assert.equal(o.profit, globalThis.FLProfit.quote({ price: 36, cost: 20, shippingCost: 4, salesTaxPct: 8 }).profit);
  assert.deepEqual([S.offer(40, 1).off, S.offer(40, 99).off, S.offer(40, 10).profit], [5, 60, null]);
});

test('listed twice: on any account, and another color is another product', () => {
  const t = (id, title) => ({ id, title });
  assert.deepEqual(S.twins([t(1, 'Oak photo frame green'), t(2, 'Brass bell'), t(3, 'Green OAK photo frames'), t(4, 'Oak photo frame black'), t(5, 'Photo frame oak, green')]).map(g => g.map(i => i.id)), [[1, 3, 5]]);
});

test('white background: the outline is found, and nothing is cut when it is not clear', () => {
  const n = P.SIDE, mask = new Float32Array(n * n); for (let y = 80; y < 240; y++) for (let x = 40; x < 160; x++) mask[y * n + x] = 1;
  const { alpha, box } = P.outline(mask); assert.deepEqual(box, [40 / n, 80 / n, 160 / n, 240 / n]); assert.deepEqual([alpha[0], alpha[100 * n + 100]], [0, 255]);
  assert.equal(P.outline(new Float32Array(n * n).fill(0.5)), null); assert.equal(P.outline(mask.map((_, i) => (i ? 1 : 0))), null, 'everything is not a product');
  const out = P.prepare(new Uint8ClampedArray([255, 0, 0, 255])); assert.ok(Math.abs(out[0] - (1 - 0.485) / 0.229) < 1e-5 && Math.abs(out[1] + 0.456 / 0.224) < 1e-5);
});
