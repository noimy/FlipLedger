// Run with:  npm test      eBay, the database and supplier links are faked. All names, numbers and addresses are made up.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

Object.assign(process.env, { EBAY_CLIENT_ID: 'id', EBAY_CLIENT_SECRET: 'test-secret', EBAY_RUNAME: 'ru', SUPABASE_SECRET_KEY: 'server-key', SUPABASE_URL: 'https://db.test' });
const { encrypt } = await import('../api/_lib/ebay.js');
const orders = (await import('../api/ebay-orders.js')).default;
const { default: monitor, net, rules, isPublic, readLink } = await import('../api/monitor.js');
const FL = globalThis.FLOrders;

// ── Fakes ───────────────────────────────────────────────────
const AIR = '11111111-1111-4111-8111-111111111111', DROP = '22222222-2222-4222-8222-222222222222', THEIRS = '33333333-3333-4333-8333-333333333333';
const SUP = '44444444-4444-4444-8444-444444444444', NODEAL = '55555555-5555-4555-8555-555555555555';
const id = n => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const copy = v => JSON.parse(JSON.stringify(v));
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const PENDING = ['suggested', 'held', 'applying'];
// The primary keys and unique indexes of 20261222030000_orders.sql.
const KEYS = {
  orders: ['ebay_order_id'], supplier_orders: ['ebay_order_id', 'line_item_id'], monitor_settings: ['account_id'], supplier_feeds: ['supplier_id'], monitor_items: ['listing_id'], monitor_runs: ['id'], listing_changes: ['id'],
};
const ONLY_ONE = {
  monitor_runs: ['account_id', r => r.status !== 'ok' && !r.resolved_at],
  listing_changes: ['listing_id', r => PENDING.includes(r.status)],
};
let db, writes, sent, logs = [], ebay, feed;

function matches(col, rule) {
  const at = rule.indexOf('.'), op = rule.slice(0, at), v = rule.slice(at + 1).replace(/^"(.*)"$/, '$1');
  return r => {
    const x = r[col] ?? null;
    if (op === 'eq') return String(x) === v;
    if (op === 'neq') return x !== null && String(x) !== v;
    if (op === 'is') return v === 'null' ? x === null : String(x) === v;
    if (op === 'lt') return x !== null && x < v;
    if (op === 'gt') return x !== null && x > v;
    if (op === 'in') return v.slice(1, -1).split(',').map(s => s.replace(/"/g, '')).includes(String(x));
    throw new Error('filter not faked: ' + op);
  };
}
function database(u, o) {
  const name = u.pathname.split('/').pop(), rows = db[name], method = o.method || 'GET', prefer = o.headers.Prefer || '';
  if (!rows) return json({ code: 'PGRST205', message: 'no such table' }, 404);
  const body = o.body === undefined ? null : JSON.parse(o.body);
  if (method === 'POST') {
    writes.push({ name, body });
    const next = copy(rows), same = (a, b) => a.user_id === b.user_id && KEYS[name].every(k => a[k] === b[k]);
    for (const row of [body].flat()) {
      const old = next.find(r => same(r, row)), [col, open] = ONLY_ONE[name] || [];
      if (old && u.searchParams.has('on_conflict')) { if (prefer.includes('merge')) Object.assign(old, copy(row)); continue; }
      if (old || (open?.(row) && next.some(r => open(r) && r.user_id === row.user_id && r[col] === row[col]))) return json({ code: '23505', message: 'duplicate key' }, 409);
      next.push({ created_at: new Date().toISOString(), ...copy(row) });
    }
    db[name] = next;
    return new Response(null, { status: 201 });
  }
  const tests = [...u.searchParams].filter(([k]) => !['select', 'order', 'limit', 'offset'].includes(k)).map(([k, v]) => {
    if (k !== 'or') return matches(k, v);
    const any = v.slice(1, -1).split(',').map(p => matches(p.slice(0, p.indexOf('.')), p.slice(p.indexOf('.') + 1)));
    return r => any.some(t => t(r));
  });
  // Only the daily run may look across users, and only to find out whose turn it is.
  if (!u.searchParams.has('user_id')) assert.ok(name === 'monitor_settings' && method === 'GET' && u.searchParams.get('auto_check') === 'is.true', 'limited to one user: ' + u);
  let hit = rows.filter(r => tests.every(t => t(r)));
  if (method === 'PATCH') { writes.push({ name, body }); hit.forEach(r => Object.assign(r, copy(body))); return prefer.includes('representation') ? json(hit) : new Response(null, { status: 204 }); }
  const by = u.searchParams.get('order')?.split('.')[0];
  if (by) hit = [...hit].sort((a, b) => String(a[by] ?? '').localeCompare(String(b[by] ?? '')));
  const from = +(u.searchParams.get('offset') || 0);
  return json(hit.slice(from, from + +(u.searchParams.get('limit') || 1000)));
}

globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), p = u.pathname;
  if (p === '/auth/v1/user') { const user = { 'jwt-a': 'user-a', 'jwt-b': 'user-b' }[o.headers.Authorization.slice(7)]; return user ? json({ id: user, user_metadata: {} }) : json({}, 401); }
  if (u.host === 'db.test') return database(u, o);
  if (p === '/identity/v1/oauth2/token') return json({ access_token: 'at:' + (new URLSearchParams(o.body).get('refresh_token') || 'app') });
  const account = o.headers.Authorization.slice('Bearer at:'.length), body = o.body && JSON.parse(o.body);
  sent.push({ method: o.method || 'GET', path: p, account, body });
  return ebay(p, o.method || 'GET', body, account, u);
};
for (const k of ['log', 'info', 'warn', 'error']) console[k] = (...a) => logs.push(a.map(x => x?.stack || (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' '));
async function call(handler, req) {
  const out = {}, res = { setHeader() {}, status: s => { out.status = s; return res; }, json: b => { out.body = b; return res; } };
  await handler({ method: 'POST', headers: { authorization: 'Bearer jwt-a' }, query: {}, ...req }, res);
  return out;
}
const ship = body => call(orders, { body: { account: DROP, ...body } });
const watch = body => call(monitor, { body: { account: DROP, ...body } });
const daily = authorization => call(monitor, { method: 'GET', headers: { authorization } });

const listing = (n, o) => ({ user_id: 'user-a', id: id(n), account_id: DROP, sku: 'SKU' + n, status: 'live', title: 'Item ' + n, price: 40, quantity: 5, cost: 20, data: {}, source: 'Made-up Wholesale', source_url: null, fulfillment: 'wholesale', supplier_id: SUP, supplier_sku: 'W' + n, ebay_offer_id: 'offer' + n, ebay_listing_id: '900' + n, ...o });
const csvOf = (changes = {}, count = 30) => 'SKU,Price,Stock\n' + Array.from({ length: count }, (_, i) => `W${i + 1},${(changes[i + 1] || [20, 9]).join()}`).join('\n');
const ADDRESS = { fullName: '=HYPERLINK("http://x.example","Pat Example")', companyName: '@Example', primaryPhone: { phoneNumber: '+1 555 0100' }, contactAddress: { addressLine1: '12 Invented Road', addressLine2: '-5B', city: 'Sampleville', stateOrProvince: 'IL', postalCode: '00000', countryCode: 'US' } };
const PRIVATE = /Pat Example|Invented Road|Sampleville|555 ?0100|made_up_buyer/;
const line = (n, o) => ({ lineItemId: 'line' + n, legacyItemId: '900' + n, sku: 'SKU' + n, title: 'Item ' + n, quantity: 2, lineItemFulfillmentStatus: 'NOT_STARTED', lineItemFulfillmentInstructions: { shipByDate: '2026-12-23T00:00:00.000Z' }, ...o });
const ebayOrder = (no, ...items) => ({ orderId: no, creationDate: '2026-12-20T10:00:00.000Z', orderPaymentStatus: 'PAID', orderFulfillmentStatus: 'NOT_STARTED', cancelStatus: { cancelState: 'NONE_REQUESTED' }, buyer: { username: 'made_up_buyer' }, lineItems: items, fulfillmentStartInstructions: [{ shippingStep: { shipTo: ADDRESS } }] });

let shop;   // what is on the fake eBay
beforeEach(() => {
  const user = 'user-a';
  db = {
    ebay_accounts: [{ user_id: user, id: AIR, name: 'AirPods', is_default: true }, { user_id: user, id: DROP, name: 'Dropshipping', is_default: false }, { user_id: 'user-b', id: THEIRS, name: 'B', is_default: true }],
    ebay_connections: [], ebay_tokens: [[user, AIR], [user, DROP], ['user-b', THEIRS]].map(([u, a]) => ({ user_id: u, account_id: a, token_enc: encrypt({ u, a, rt: a }) })),
    suppliers: [
      { user_id: user, id: SUP, name: 'Made-up Wholesale', agreement_note: 'Reseller agreement', agreement_date: '2026-11-01', order_method: 'csv', feed_url: 'https://feed.example/list.csv' },
      { user_id: user, id: NODEAL, name: 'No Papers', agreement_note: ' ', agreement_date: null, order_method: 'api', feed_url: null }],
    listings: Array.from({ length: 30 }, (_, i) => listing(i + 1)),
    orders: [], supplier_orders: [], monitor_settings: [], supplier_feeds: [], monitor_items: [], monitor_runs: [], listing_changes: [],
  };
  writes = []; sent = []; logs = []; feed = csvOf();
  shop = { orders: { [DROP]: [ebayOrder('77-00001', line(1), line(2))], [AIR]: [ebayOrder('88-00001', line(3))] }, shipped: {}, offers: {} };
  ebay = (p, method, body, account) => {
    if (p.endsWith('get_shipping_carriers')) return json({ shippingCarriers: [{ shippingCarrier: 'UPS', description: 'UPS' }, { shippingCarrier: 'USPS', description: 'USPS' }] });
    const [, no, fulfil] = p.match(/\/order\/([^/]+)(\/shipping_fulfillment)?$/) || [];
    if (fulfil && method === 'GET') return json({ fulfillments: shop.shipped[no] || [] });
    if (fulfil) { shop.shipped[no] = [{ lineItems: body.lineItems, shipmentTrackingNumber: body.trackingNumber, shippingCarrierCode: body.shippingCarrierCode }]; return new Response(null, { status: 201 }); }
    if (no) { const o = shop.orders[account].find(x => x.orderId === no); return o ? json(o) : json({ errors: [{ message: 'not found' }] }, 404); }
    if (p.endsWith('/fulfillment/v1/order')) return json({ orders: shop.orders[account] || [] });
    if (p.endsWith('/bulk_update_price_quantity')) return json({ responses: body.requests.map(r => ({ offerId: r.offers[0].offerId, statusCode: 200 })) });
    if (p.includes('/inventory/v1/offer/')) return json(shop.offers[p.split('/').pop()] || {});
    throw new Error('unexpected eBay call: ' + p);
  };
  net.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
  net.open = async () => page(feed);
  process.env.CRON_SECRET = 'made-up-cron-secret';
  rules.autoPrices = FL.AUTO_PRICE_CHANGES;   // as shipped, unless a test turns it on
});
const page = (text, o = {}) => ({ statusCode: 200, headers: {}, destroy() {}, async *[Symbol.asyncIterator]() { yield Buffer.from(text); }, ...o });
const changedOnEbay = () => sent.filter(s => s.path.endsWith('bulk_update_price_quantity')).flatMap(s => s.body.requests);
const row = n => db.listings.find(l => l.id === id(n));

// ── The rules ───────────────────────────────────────────────

test('the safety stop: 10% of live listings, at least one', () => {
  assert.deepEqual([0, 5, 10, 19, 20, 29, 100, 995].map(FL.stopLimit), [1, 1, 1, 1, 2, 2, 10, 99]);
  const plan = (out, live) => {
    const watched = Array.from({ length: out + 1 }, (_, i) => listing(i + 1));   // one more that needs no change
    const feeds = new Map([[SUP, FL.readFeed(csvOf(Object.fromEntries(watched.slice(0, out).map((_, i) => [i + 1, [20, 0]])), out + 1))]]);
    return FL.planChanges({ watched, limits: new Map(), feeds, live });
  };
  for (const [out, live, stop] of [[1, 5, false], [2, 5, true], [1, 2, false], [2, 19, true], [2, 20, false], [10, 100, false], [11, 100, true]]) {
    const p = plan(out, live);
    assert.equal(p.changes.length, out); assert.equal(p.stop, stop, `${out} of ${live}`);
  }
});

test('a broken, empty or shrunken list is a failed check, never "out of stock"', () => {
  const wanted = ['W1', 'W2', 'W3'], code = (csv, lastRows = 0) => FL.checkFeed(FL.readFeed(csv), { wanted, lastRows })?.code;
  for (const csv of ['', '\n\n', 'SKU,Price,Stock', '<!doctype html><p>Sign in', 'SKU,Price\nW1,2', 'PK\0\0', 'SKU,Price,Stock\nW1,20,5\n"W2,20,5', 'SKU,Price,Stock\nW1,20,\nW2,n/a,5\nW3,20,5']) assert.equal(code(csv), 'broken', JSON.stringify(csv));
  assert.equal(code(csvOf({}, 60), 100), 'small');
  assert.equal(code(csvOf({}, 70), 100), undefined);
  assert.equal(code(csvOf({ 1: [20, 0], 2: [20, 0], 3: [20, 0] }, 3)), 'all_out');
  assert.equal(code('SKU,Price,Stock\nW1,20,5\nX,20,5'), 'missing');
  // One row that is missing or unreadable is left alone.
  const feeds = new Map([[SUP, FL.readFeed('SKU;Price;Stock\nw1;$1,020.50;In stock\nW2;20;')]]);
  assert.deepEqual(feeds.get(SUP).items.get('W1'), { price: 1020.5, stock: 999 });
  const p = FL.planChanges({ watched: [listing(2), listing(3)], limits: new Map(), feeds, live: 50 });
  assert.equal(p.changes.length, 0); assert.ok(p.seen.every(s => s.note && s.supplier_stock === null));
});

test('a new price is never outside the owner\'s limits', () => {
  let raised = 0, impossible = 0;
  for (let i = 0; i < 4000; i++) {
    const r = k => ((i * 7919 + k * 104729) % 1000) / 1000;   // same numbers every run
    const lim = { min_profit: Math.round(r(1) * 2000) / 100, max_price: Math.round((5 + r(2) * 95) * 100) / 100, ship_cost: Math.round(r(3) * 800) / 100, ship_charged: r(4) > 0.7 ? 4.99 : 0, ad_pct: Math.round(r(5) * 15) };
    const cost = Math.round((1 + r(6) * 60) * 100) / 100, price = Math.round((2 + r(7) * 98) * 100) / 100, next = FL.newPrice(price, cost, lim);
    if (next === null) { impossible++; assert.ok(!FL.withinLimits(lim.max_price, cost, lim), 'only when even the highest price earns too little'); continue; }
    assert.ok(next <= lim.max_price && FL.profitAt(next, cost, lim) >= lim.min_profit - 0.005, JSON.stringify({ price, cost, lim, next }));
    if (FL.withinLimits(price, cost, lim)) assert.equal(next, price, 'left alone when it already fits');
    if (next > price) raised++;
  }
  assert.ok(raised > 100 && impossible > 100, 'both cases were tried');
});

test('spreadsheet formulas in the supplier file are switched off', () => {
  for (const v of ['=1+1', '+1', '-1', '@SUM(A1)', ' =1', '\t=1', '\r\n@x', '＝1']) assert.match(FL.csvCell(v), /^'/, v);
  assert.equal(FL.csvCell('a "b", c'), '"a ""b"", c"');
  assert.equal(FL.csvCell('line\nbreak'), 'line break');
});

test('an item from Amazon or another shop is refused with eBay\'s rule', () => {
  const s = db.suppliers[0];
  for (const o of [{ source: 'Amazon' }, { source: 'amazon.com (prime)' }, { source: 'Walmart' }, { source: '', source_url: 'https://www.amazon.co.uk/dp/X' }, { source: 'x', source_url: 'https://a.co/d/1' }, { source: 'Target' }]) assert.equal(FL.whyNotSupplier(listing(1, o), s), FL.EBAY_RULE, JSON.stringify(o));
  assert.equal(FL.whyNotSupplier(listing(1, { source_url: 'https://target.made-up-wholesale.example/1' }), s), '');
});

// ── Orders ──────────────────────────────────────────────────

test('open orders are read per account, and buyer details are never stored or logged', async () => {
  assert.equal((await ship({ action: 'pull' })).body.open, 1);
  assert.equal((await ship({ action: 'pull' })).body.skipped, true, 'not again within 15 minutes');
  assert.deepEqual(db.orders.map(o => [o.ebay_order_id, o.account_id, o.status, o.data.items.length]), [['77-00001', DROP, 'open', 2]]);
  assert.ok(sent.every(s => s.account === DROP), 'only that account\'s token');
  shop.orders[DROP] = [];
  await ship({ action: 'pull', force: true });
  assert.equal(db.orders[0].status, 'done', 'shipped somewhere else');
  assert.doesNotMatch(JSON.stringify([db, writes, logs]), PRIVATE);
});

test('confirming twice makes one supplier order, and the address is only in the file', async () => {
  await ship({ action: 'pull' });
  const order = { action: 'supplier_order', orderId: '77-00001', supplierId: SUP, via: 'csv' };
  const both = await Promise.all([ship(order), ship(order)]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  assert.equal(both.find(r => r.status === 409).body.code, 'already_ordered');
  assert.equal((await ship(order)).body.code, 'already_ordered');
  assert.equal(db.supplier_orders.length, 2, 'one row per item, once');

  const { csv } = both.find(r => r.status === 200).body, rows = csv.trim().split('\r\n');
  assert.equal(rows.length, 3); assert.match(rows[1], /^77-00001,W1,Item 1,2,"'=HYPERLINK/); assert.match(csv, /12 Invented Road,'-5B,Sampleville/); assert.match(csv, /,'@Example,/);
  assert.equal((await ship({ ...order, again: true })).body.csv, csv, 'a lost file can be downloaded again');
  assert.equal(db.supplier_orders.length, 2);

  ebay = () => json({ errors: [{ errorId: 1, message: 'Pat Example, 12 Invented Road' }], shipTo: ADDRESS }, 500);
  await ship({ ...order, again: true });
  assert.ok(logs.length, 'the failure is logged');
  assert.doesNotMatch(JSON.stringify([db, writes, logs]), PRIVATE, 'not stored and not logged');
});

test('no supplier order without an agreement, for a shop item, a canceled order, or through an API that isn\'t there', async () => {
  await ship({ action: 'pull' });
  const order = { action: 'supplier_order', orderId: '77-00001', supplierId: SUP, via: 'csv' };
  assert.deepEqual([(await ship({ ...order, via: 'api' })).body.code, (await ship({ ...order, via: 'api' })).body.error], ['no_api', FL.NO_API]);
  shop.orders[DROP][0].cancelStatus.cancelState = 'IN_PROGRESS';
  assert.match((await ship(order)).body.error, /asked to cancel/);
  for (const n of [1, 2]) Object.assign(row(n), { source: 'Amazon' });
  assert.equal((await ship(order)).body.error, FL.EBAY_RULE);
  for (const n of [1, 2]) Object.assign(row(n), { source: 'x', supplier_id: NODEAL });
  assert.match((await ship({ ...order, supplierId: NODEAL })).body.error, /no agreement/);
  assert.equal(db.supplier_orders.length, 0);
});

test('sending the same tracking again does nothing, and another number needs a yes', async () => {
  await ship({ action: 'pull' });
  const t = { action: 'tracking', orderId: '77-00001', carrier: 'UPS', number: '1z 999-aa1', lineItemIds: ['line1'] }, posts = () => sent.filter(s => s.method === 'POST' && s.path.endsWith('shipping_fulfillment'));
  assert.equal((await ship(t)).body.already, false);
  assert.deepEqual(posts()[0].body, { lineItems: [{ lineItemId: 'line1', quantity: 2 }], shippingCarrierCode: 'UPS', trackingNumber: '1Z999AA1' });
  assert.equal(db.orders[0].status, 'open', 'the other item still has to go');
  assert.equal((await ship(t)).body.already, true); assert.equal(posts().length, 1);
  const other = { ...t, number: '1Z999BB2' };
  assert.equal((await ship(other)).body.code, 'has_tracking'); assert.equal(posts().length, 1);
  assert.equal((await ship({ ...other, replace: true })).status, 200); assert.equal(posts().length, 2);
  assert.equal((await ship({ ...t, carrier: 'Nobody' })).status, 400);
  assert.equal((await ship({ ...t, lineItemIds: ['line1', 'line9'] })).status, 400);
});

test('tracking only for things in hand or from a supplier with an agreement, never from a store', async () => {
  await ship({ action: 'pull' });
  const t = { action: 'tracking', orderId: '77-00001', carrier: 'UPS', number: '1Z999AA1', lineItemIds: ['line1', 'line2'], inHand: true }, start = copy(db);
  const with1 = async (o, body) => { db = copy(start); if (o) Object.assign(row(1), o); else db.listings = db.listings.filter(l => l.id !== id(1)); return (await ship({ ...t, ...body })).body; };
  for (const o of [{ source: 'Amazon' }, { source_url: 'https://www.walmart.com/ip/1' }, { source: 'Amazon', fulfillment: null }]) assert.match((await with1(o)).error, /not buy from Amazon or another store/, JSON.stringify(o));
  assert.match((await with1({ supplier_id: NODEAL })).error, /no agreement/);
  assert.match((await with1({ supplier_id: null })).error, /no supplier/);
  start.suppliers[0].name = 'Amazon Business'; assert.match((await with1({})).error, /Amazon or another store/, 'a store saved as a supplier'); start.suppliers[0].name = 'Made-up Wholesale';
  assert.equal((await with1(null, { inHand: false })).code, 'say_in_hand', 'not known: the owner has to say so');
  assert.ok(!sent.some(s => s.path.endsWith('shipping_fulfillment')), 'eBay was not called for any of these');
  assert.equal((await with1({ fulfillment: 'in_hand', supplier_id: null }, { inHand: false })).ok, true);
  assert.equal((await with1(null)).ok, true);
});

// ── Price and stock ─────────────────────────────────────────

test('as shipped, no price ever goes to eBay without a click', async () => {
  assert.equal(FL.AUTO_PRICE_CHANGES, false); assert.equal(rules.autoPrices, false);
  const prices = () => changedOnEbay().filter(r => r.offers.some(o => 'price' in o)), auto = { listingId: id(2), mode: 'auto', minProfit: 5, maxPrice: 60 };
  const no = await watch({ action: 'limits', ...auto, autoPrices: true, rules: { autoPrices: true } });
  assert.equal(no.status, 400); assert.equal(no.body.code, 'auto_off'); assert.equal(db.monitor_items.length, 0);

  // Even if a row says automatic, whichever way the check is started.
  for (const n of [2, 3]) db.monitor_items.push({ user_id: 'user-a', listing_id: id(n), account_id: DROP, mode: 'auto', min_profit: 5, max_price: 60, restock_quantity: n === 3 ? 5 : null });
  row(3).quantity = 0;   // back in stock at a higher price
  feed = csvOf({ 1: [20, 0], 2: [34, 9], 3: [34, 9] });
  await watch({ action: 'auto', on: true });
  for (const start of [() => watch({ action: 'check', autoPrices: true }), () => watch({ action: 'check', csv: feed, supplierId: SUP }), () => daily('Bearer made-up-cron-secret')]) {
    assert.equal((await start()).status, 200);
    assert.deepEqual(db.listing_changes.filter(c => c.status === 'suggested').map(c => c.listing_id).sort(), [id(2), id(3)]);
  }
  assert.equal(prices().length, 0); assert.deepEqual([row(2).price, row(3).price, row(3).quantity], [40, 40, 0]);
  assert.equal(row(1).quantity, 0, 'out of stock still goes to 0 by itself');

  const wait = db.listing_changes.find(c => c.status === 'suggested' && c.listing_id === id(2));
  await watch({ action: 'approve_change', changeId: wait.id });
  assert.deepEqual(prices().map(r => +r.offers[0].price.value), [wait.new_price], 'the click sends exactly that one');
});

test('with the switch on: out of stock goes to 0, a price waits for an OK unless the listing is automatic', async () => {
  rules.autoPrices = true;
  db.listings.push(...Array.from({ length: 20 }, (_, i) => listing(100 + i, { fulfillment: 'in_hand', supplier_id: null })), listing(200, { account_id: AIR }));
  await watch({ action: 'limits', listingId: id(2), mode: 'ask', minProfit: 5, maxPrice: 60 });
  await watch({ action: 'limits', listingId: id(3), mode: 'auto', minProfit: 5, maxPrice: 60 });
  assert.equal((await watch({ action: 'limits', listingId: id(4), mode: 'auto', minProfit: 5 })).status, 400, 'automatic needs both limits');
  feed = csvOf({ 1: [20, 0], 2: [34, 9], 3: [34, 9] });
  assert.deepEqual((await watch({ action: 'check' })).body, { status: 'ok', checked: 30, applied: 2, failed: 0, suggested: 1 });

  const [zero, price] = changedOnEbay();
  assert.deepEqual(zero, { sku: 'SKU1', shipToLocationAvailability: { quantity: 0 }, offers: [{ offerId: 'offer1', availableQuantity: 0 }] });
  assert.equal(price.offers[0].offerId, 'offer3'); assert.ok(price.offers[0].price.value > 40 && price.offers[0].price.value <= 60);
  assert.deepEqual([row(1).quantity, row(2).price, row(3).price], [0, 40, +price.offers[0].price.value]);
  const log = db.listing_changes.find(c => c.listing_id === id(1));
  assert.deepEqual([log.status, log.old_quantity, log.new_quantity, !!log.sent_at], ['applied', 5, 0, true]);

  const wait = db.listing_changes.find(c => c.status === 'suggested');
  assert.equal(wait.listing_id, id(2));
  assert.equal((await watch({ action: 'approve_change', changeId: wait.id })).body.applied, 1);
  assert.equal(row(2).price, wait.new_price);
  assert.equal((await watch({ action: 'approve_change', changeId: wait.id })).status, 409, 'once');

  feed = csvOf({ 2: [34, 9], 3: [34, 9] });   // back in stock: only suggested
  assert.deepEqual((await watch({ action: 'check' })).body, { status: 'ok', checked: 30, applied: 0, failed: 0, suggested: 1 });
  assert.equal(row(1).quantity, 0);
  assert.ok(sent.every(s => s.account === DROP)); assert.equal(row(200).quantity, 5);
});

test('too many changes: nothing is changed until the owner says so', async () => {
  feed = csvOf({ 1: [20, 0], 2: [20, 0], 3: [20, 0], 4: [20, 0] });   // 4 of 30
  const r = await watch({ action: 'check' });
  assert.equal(r.body.status, 'stopped'); assert.equal(changedOnEbay().length, 0); assert.ok(db.listings.every(l => l.quantity === 5));
  assert.equal(db.listing_changes.filter(c => c.status === 'held').length, 4, 'the alert shows what would have changed');
  feed = csvOf();
  assert.equal((await watch({ action: 'check' })).body.code, 'stopped');
  assert.equal((await watch({ action: 'approve_change', changeId: db.listing_changes[0].id })).body.code, 'stopped', 'no way around it');
  await watch({ action: 'auto', on: true });
  assert.deepEqual((await daily('Bearer made-up-cron-secret')).body, { checked: 0, skipped: 1, more: false });
  assert.equal(changedOnEbay().length, 0);

  const runId = db.monitor_runs[0].id;
  assert.equal((await call(monitor, { body: { account: AIR, action: 'approve', runId } })).status, 409, 'not from another account');
  assert.deepEqual((await watch({ action: 'approve', runId })).body, { applied: 4, failed: 0, left: 0, error: '' });
  assert.deepEqual([1, 2, 3, 4, 5].map(n => row(n).quantity), [0, 0, 0, 0, 5]);
  assert.equal((await watch({ action: 'approve', runId })).status, 409, 'once');
  assert.equal((await watch({ action: 'check' })).body.status, 'stopped', '4 back in stock at once is also too many');
  await watch({ action: 'dismiss', runId: db.monitor_runs.find(x => !x.resolved_at && x.status !== 'ok').id });
  assert.equal(changedOnEbay().length, 4); assert.ok(!db.listing_changes.some(c => c.status === 'held'));
});

test('a failed check changes nothing and stops the account', async () => {
  assert.equal((await watch({ action: 'check' })).body.status, 'ok');   // the last good list has 30 rows
  for (const bad of ['', '<html>', csvOf({ 1: [20, 0] }, 12), () => { throw new Error('gone'); }, () => page('', { statusCode: 500 })]) {
    if (typeof bad === 'string') feed = bad; else net.open = async () => bad();
    assert.equal((await watch({ action: 'check' })).body.status, 'failed');
    assert.equal((await watch({ action: 'check' })).body.code, 'stopped');
    await watch({ action: 'dismiss', runId: db.monitor_runs.find(r => r.status !== 'ok' && !r.resolved_at).id });
  }
  assert.equal(changedOnEbay().length, 0); assert.equal(db.listing_changes.length, 0); assert.ok(db.listings.every(l => l.quantity === 5));
  assert.equal((await watch({ action: 'check', csv: '', supplierId: SUP })).body.status, 'failed', 'an uploaded file too');
});

test('if eBay goes silent halfway, the next check asks what happened instead of guessing', async () => {
  const answer = ebay;
  ebay = (p, ...a) => { if (p.endsWith('bulk_update_price_quantity')) throw new Error('timeout'); return answer(p, ...a); };
  feed = csvOf({ 1: [20, 0] });
  assert.equal((await watch({ action: 'check' })).body.status, 'failed');
  assert.equal(db.listing_changes[0].status, 'applying'); assert.equal(row(1).quantity, 5);
  ebay = answer; shop.offers.offer1 = { availableQuantity: 0, pricingSummary: { price: { value: '40.00' } } };
  await watch({ action: 'dismiss', runId: db.monitor_runs[0].id });
  assert.equal((await watch({ action: 'check' })).body.applied, 0);
  assert.equal(db.listing_changes[0].status, 'applied'); assert.equal(row(1).quantity, 0); assert.equal(changedOnEbay().length, 1);
});

// ── Feed links, daily run, who may do what ──────────────────

test('a feed link can\'t reach private or local addresses', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:a00:1::', 'nonsense']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['93.184.216.34', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublic(ip), true, ip);

  const opened = [], addresses = { 'feed.example': ['93.184.216.34'], 'inside.example': ['10.0.0.5'], 'mixed.example': ['93.184.216.34', '127.0.0.1'], '127.0.0.1': ['127.0.0.1'], '::1': ['::1'] };
  net.lookup = async h => (addresses[h] || []).map(address => ({ address, family: address.includes(':') ? 6 : 4 }));
  let to = '';
  net.open = async (url, address) => { opened.push(url.hostname + ' ' + address.address); return page('', { statusCode: 302, headers: { location: to } }); };
  for (const link of ['http://feed.example/a', 'ftp://feed.example/a', 'file:///etc/passwd', 'https://feed.example:8443/a', 'https://a:b@feed.example/', 'https://inside.example/a', 'https://mixed.example/a', 'https://127.0.0.1/a', 'https://2130706433/a', 'https://[::1]/a', 'nonsense']) await assert.rejects(readLink(link), { status: 400 }, link);
  assert.deepEqual(opened, []);
  for (to of ['https://inside.example/a', 'http://feed.example/a', 'https://127.0.0.1/']) await assert.rejects(readLink('https://feed.example/a'), { status: 400 }, 'redirect to ' + to);
  assert.ok(opened.every(o => o === 'feed.example 93.184.216.34'), 'connects to the address that was checked');
  to = '/again'; await assert.rejects(readLink('https://feed.example/a'), /too many times/);
  net.open = async () => page('', { async *[Symbol.asyncIterator]() { for (;;) yield Buffer.alloc(1e6); } });
  await assert.rejects(readLink('https://feed.example/a'), { status: 413 });
});

test('the daily run needs the secret, and takes every user who turned it on, once', async () => {
  for (const a of [undefined, '', 'Bearer ', 'Bearer wrong', 'made-up-cron-secret', 'Bearer jwt-a']) assert.equal((await daily(a)).status, 401, String(a));
  delete process.env.CRON_SECRET;
  for (const a of ['Bearer undefined', 'Bearer ', undefined]) assert.equal((await daily(a)).status, 401, 'refused while the variable is missing');
  process.env.CRON_SECRET = 'made-up-cron-secret';

  db.suppliers.push({ ...db.suppliers[0], user_id: 'user-b' });
  db.listings.push(listing(1, { user_id: 'user-b', account_id: THEIRS }), listing(2, { user_id: 'user-b', account_id: THEIRS }), listing(300, { account_id: AIR }));
  await watch({ action: 'auto', on: true });
  await call(monitor, { headers: { authorization: 'Bearer jwt-b' }, body: { account: THEIRS, action: 'auto', on: true } });
  feed = csvOf({ 1: [20, 0] });
  assert.deepEqual((await daily('Bearer made-up-cron-secret')).body, { checked: 2, skipped: 0, more: false });
  assert.deepEqual(sent.map(s => s.account).sort(), [DROP, THEIRS]);
  assert.deepEqual(db.listings.filter(l => l.quantity === 0).map(l => l.user_id).sort(), ['user-a', 'user-b']);
  assert.deepEqual((await daily('Bearer made-up-cron-secret')).body, { checked: 0, skipped: 0, more: false }, 'a second start on the same day does nothing');
});

test('a daily run that runs out of time leaves the rest for the next one', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  db.listings.push(listing(300, { account_id: AIR, supplier_sku: 'W1' }));
  for (const account of [AIR, DROP]) await watch({ account, action: 'auto', on: true });
  net.open = async () => { t.mock.timers.tick(21e3); return page(feed); };   // a slow supplier
  assert.deepEqual((await daily('Bearer made-up-cron-secret')).body, { checked: 1, skipped: 0, more: true });
  assert.deepEqual((await daily('Bearer made-up-cron-secret')).body, { checked: 1, skipped: 0, more: false });
  assert.deepEqual(db.monitor_runs.map(r => r.account_id).sort(), [AIR, DROP], 'each account once');
});

test('one account can\'t touch another\'s orders, listings or suggestions', async () => {
  await ship({ action: 'pull' });
  const air = body => call(monitor, { body: { account: AIR, ...body } });
  assert.equal((await call(orders, { body: { account: AIR, action: 'tracking', orderId: '77-00001', carrier: 'UPS', number: '1Z999AA1', lineItemIds: ['line1'] } })).status, 404);
  assert.equal((await call(orders, { body: { account: AIR, action: 'supplier_order', orderId: '77-00001', supplierId: SUP, via: 'csv' } })).status, 404);
  assert.equal((await air({ action: 'limits', listingId: id(1), mode: 'ask' })).status, 404);
  await watch({ action: 'limits', listingId: id(1), mode: 'ask', minProfit: 5, maxPrice: 60 });
  feed = csvOf({ 1: [34, 9] }); await watch({ action: 'check' });
  const change = db.listing_changes[0];
  assert.equal((await air({ action: 'approve_change', changeId: change.id })).status, 409);
  await air({ action: 'dismiss_change', changeId: change.id });
  assert.equal(db.listing_changes[0].status, 'suggested');
  for (const handler of [orders, monitor]) {
    for (const account of [THEIRS, 'all', undefined, "x' or 1=1"]) assert.ok([400, 404].includes((await call(handler, { body: { account, action: 'pull' } })).status), String(account));
    assert.equal((await call(handler, { headers: {}, body: { account: DROP, action: 'pull' } })).status, 401);
  }
  assert.equal(changedOnEbay().length, 0);
});

test('before the database upgrade the server says so', async () => {
  delete db.monitor_settings;
  assert.equal((await ship({ action: 'pull' })).body.error, 'This page needs the database upgrade first.');
  assert.equal((await watch({ action: 'check' })).body.error, 'This page needs the database upgrade first.');
});

test('the browser can only read these tables', () => {
  const sql = fs.readFileSync(new URL('../supabase/migrations/20261222030000_orders.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  const tables = [...sql.matchAll(/create table public\.(\w+)/g)].map(m => m[1]);
  assert.equal(tables.length, 6);
  for (const t of tables) assert.match(sql, new RegExp(`alter table public\\.${t}\\s+enable row level security`));
  for (const g of sql.match(/grant[^;]+to authenticated;/gs) || []) assert.doesNotMatch(g, /insert|update|delete|all/i);
  assert.match(sql, /revoke insert, update, delete on public\.orders from authenticated/);
  assert.doesNotMatch(sql, /\b(drop|truncate|delete from)\b/i, 'additive only');
});
