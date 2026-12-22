// Run with:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const file = f => new URL('../extension/' + f, import.meta.url);
const text = f => fs.readFileSync(file(f), 'utf8');
const box = {}, ctx = vm.createContext({ URL, URLSearchParams, TextEncoder, btoa, crypto: globalThis.crypto, chrome: { storage: { local: { get: async k => (k === null ? { ...box } : { [k]: box[k] }), set: async o => void Object.assign(box, structuredClone(o)), remove: async list => list.forEach(k => delete box[k]) } } } });
for (const f of ['profit-core.js', 'research-core.js', 'clean.js', 'match.js', 'finds.js', 'scan.js', 'runner.js', 'watch.js', 'titles.js']) vm.runInContext(text(f), ctx);
const M = ctx.FLMatch, F = ctx.FLFinds, RUN = ctx.FLRunner, SC = ctx.FLScan, plain = v => JSON.parse(JSON.stringify(v));
const { sourceOf, cleanUrl, cleanTitle, saveLink } = ctx.FLClean;
const unpack = link => JSON.parse(Buffer.from(link.split('#save=')[1], 'base64url').toString('utf8'));

test('it may only see eBay and Amazon pages, and the tab it is clicked on', () => {
  const m = JSON.parse(text('manifest.json'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual([...m.permissions].sort(), ['activeTab', 'scripting', 'sidePanel', 'storage', 'unlimitedStorage']);
  assert.deepEqual([...m.host_permissions].sort(), ['https://*.amazon.com/*', 'https://*.ebay.com/*', 'https://i.ebayimg.com/*', 'https://m.media-amazon.com/*']);
  for (const k of ['optional_permissions', 'optional_host_permissions']) assert.equal(m[k], undefined, k);
  assert.deepEqual(m.content_scripts, [{ matches: ['https://www.ebay.com/*', 'https://www.amazon.com/*'], js: ['buttons.js'], run_at: 'document_idle' }], 'on the pages themselves only the buttons');
  assert.deepEqual(m.externally_connectable, { matches: ['https://flipledger-seven.vercel.app/*'] }, 'only FlipLedger may ask it something');
  const id = [...createHash('sha256').update(Buffer.from(m.key, 'base64')).digest('hex').slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
  assert.ok(fs.readFileSync(new URL('../public/extension-link.js', import.meta.url), 'utf8').includes(`'${id}'`), 'the app asks for the id that follows from the key');
  for (const f of ['page.js', 'match.js', 'clean.js', 'background.js', 'finds.js', 'runner.js', 'photos.js', 'scan.js', 'competitors.js', 'buttons.js', 'ui.js', 'watch.js', 'tracker.js', 'titles.js']) assert.doesNotMatch(text(f), /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|\.click\(|eval\(/, f + ' loads nothing and clicks nothing');
  assert.doesNotMatch(text('panel.js') + text('products.js'), /fetch\(/); assert.equal(text('finder.js').match(/fetch\(/g).length, 1, 'only the pictures that are compared');
  for (const f of ['page.js', 'panel.js', 'products.js', 'competitors.js', 'tracker.js', 'buttons.js', 'ui.js', 'photos.js']) assert.doesNotMatch(text(f), /(inner|outer)HTML\s*=|insertAdjacentHTML|document\.write|eval\(/, f + ' never turns text from a page into HTML');
  assert.doesNotMatch(text('panel.js') + text('background.js') + text('finder.js') + text('products.js') + text('runner.js') + text('competitors.js') + text('buttons.js'), /setInterval|chrome\.alarms/, 'no timers: a search starts from a click or from a product you open');
  for (const f of ['panel.html', 'products.html', 'competitors.html', 'tracker.html']) assert.doesNotMatch(text(f).replace('href="https://flipledger-seven.vercel.app/#finds"', ''), /https?:\/\/|<script>|\son\w+=/, 'nothing loaded from elsewhere, no inline scripts (Chrome blocks them)');
  assert.doesNotMatch(text('background.js'), /FLFinder|FLRunner|runner\.js|finder\.js/, 'FlipLedger can fill the list and read it, but never start a search');
  assert.ok(fs.readFileSync(new URL('../public/photos.html', import.meta.url), 'utf8').includes(`chrome-extension://${id}'`), 'the photo page listens to this extension only');
  for (const [size, icon] of Object.entries(m.icons)) {
    const png = fs.readFileSync(file(icon));
    assert.equal(png.toString('latin1', 1, 4), 'PNG'); assert.equal(png.readUInt32BE(16), +size); assert.equal(png.readUInt32BE(20), +size);
  }
  for (const f of [m.side_panel.default_path, m.background.service_worker, 'page.js', 'buttons.js', ...[...(text('panel.html') + text('products.html') + text('competitors.html') + text('tracker.html')).matchAll(/src="([^"]+)"/g)].map(x => x[1])]) assert.ok(fs.existsSync(file(f)), f);
});

test('the profit math and the title cleaning are the same files as in the app', () => {
  for (const f of ['profit-core.js', 'research-core.js']) assert.ok(fs.readFileSync(file(f)).equals(fs.readFileSync(new URL('../public/' + f, import.meta.url))), `copy public/${f} to extension/${f}`);
});

// ── Is it the same product? ─────────────────────────────────
const is = (a, b, alike) => { const r = M.compare(typeof a === 'string' ? { title: a } : a, typeof b === 'string' ? { title: b } : b, alike); return { ...r, why: r.reasons.map(x => (x.good ? '+' : '-') + x.text).join(' | ') }; };
const LAMP = 'Brightwell BW-2040 LED Desk Lamp 12 inch Dimmable USB White';

test('the same barcode, or the same brand and model number, is an exact match', () => {
  assert.equal(is({ title: LAMP, codes: ['0712345678904'] }, { title: 'Desk Lamp', codes: ['712345678904'] }).level, 'exact', 'a leading zero is the same barcode');
  assert.equal(is({ title: LAMP, brand: 'Brightwell' }, { title: 'LED Desk Lamp White', brand: 'BRIGHTWELL', model: 'BW2040' }).level, 'exact');
  assert.equal(is({ title: LAMP, brand: 'Brightwell' }, 'Brightwell LED Desk Lamp BW-2040').level, 'exact');
  assert.notEqual(is(LAMP, 'LED Desk Lamp BW-2040').level, 'exact', 'no brand given: likely at most');
});
test('one difference that matters is enough to say it is not the same', () => {
  for (const [a, b, why] of [
    [LAMP, 'Brightwell BW-3060 LED Desk Lamp 12 inch Dimmable USB White', /-The model numbers/], [LAMP, LAMP.replace('12 inch', '16"'), /-Different size: 12 in and 16 in/],
    ['Paper Towels Kitchen Rolls 6 Pack', 'Paper Towels Kitchen Rolls Pack of 12', /-Different number in the pack: 6 and 12/], [{ title: LAMP, codes: ['0712345678904'] }, { title: LAMP, codes: ['0712345678911'] }, /-The barcodes/],
    [{ title: 'LED Desk Lamp White', brand: 'Brightwell' }, { title: 'LED Desk Lamp White', brand: 'Otherbrand' }, /-Different brands/],
  ]) { const r = is(a, b, 2); assert.match(r.why, why); assert.ok(!['exact', 'likely'].includes(r.level), `${r.level}: ${r.why}`); }
  assert.match(is('Ceramic Mug Blue 16 oz', 'Ceramic Mug Red 16 oz').why, /-Different color: blue and red/);
  assert.equal(is('Ceramic Mug Blue 16 oz', LAMP).level, 'different');
});
test('the picture helps, but does not decide on its own', () => {
  assert.ok(is('LED Desk Lamp Dimmable', 'Dimmable Reading Light for Desk', 3).score > is('LED Desk Lamp Dimmable', 'Dimmable Reading Light for Desk', 40).score);
  assert.notEqual(is('Ceramic Mug Blue', LAMP, 0).level, 'exact');
  assert.equal(is('', '', 0).level === 'exact', false);
  const photos = n => M.compare({ title: 'LED Desk Lamp Dimmable' }, { title: 'Dimmable Reading Light for Desk' }, 40, n);
  assert.ok(photos(3).score > photos(1).score && photos(1).score > photos(0).score); assert.match(photos(3).reasons.map(r => r.text).join(), /3 of the same photos/);
  assert.ok(!['exact', 'likely'].includes(M.compare({ title: LAMP }, { title: LAMP.replace('12 inch', '16 inch') }, 0, 5).level), 'the same photos in another size is another product');
});
test('sizes and packs are read from titles', () => {
  const sizes = t => JSON.parse(JSON.stringify(M.measures(t)));
  assert.deepEqual(sizes('Lamp 12" x 8 in, 2-Pack'), { in: [12, 8], pack: [2] }); assert.deepEqual(sizes('Set of 4 mugs 16oz'), { oz: [16], pack: [4] });
  assert.deepEqual(sizes('Winter mix 90 minutes'), {}); assert.deepEqual(sizes('Cable 6.6ft'), { ft: [6.6] });
});
test('the best match comes first, and the page order decides between equals', () => {
  const items = [{ id: '1', title: 'Mug' }, { id: '2', title: LAMP }, { id: '3', title: 'Spoon' }, { id: '4', title: LAMP }];
  assert.deepEqual([...M.rank({ title: LAMP }, items)].map(x => x.item.id), ['2', '4', '1', '3']);
  assert.equal(M.rank({ title: LAMP }, items, new Map([['4', 1]]))[0].match.reasons.some(r => r.text === 'Same picture'), true);
});

test('clearly the same: a photo and words that agree, and nothing against it', () => {
  const same = (photos, share, more) => M.same({ level: 'unsure', against: 0, share, ...more }, photos);
  assert.ok(same([], 0, { level: 'exact' }), 'a barcode is enough'); assert.ok(same([0.3, 0.95], 0.4)); assert.ok(same([0.95, 0.96], 0.1), 'two of the same photos'); assert.ok(same([0.9], 0.7));
  assert.ok(!same([0.95], 0.2), 'one photo with other words'); assert.ok(!same([0.8], 0.9), 'a lookalike'); assert.ok(!same([], 1), 'never without the photos');
  assert.ok(!same([0.99, 0.99], 0.9, { against: 0.5 }), 'another color or pack');
  assert.ok(is('8-Tier Over the Door Pantry Organizer', '9-Tier Over the Door Pantry Organizer').against, 'tiers are a size too');
  const near = (photos, share, place, against = 0) => M.closeness({ share, against }, photos, place);
  assert.ok(near([0.9], 0.5, 5) > near([0.5], 0.5, 5)); assert.ok(near([0.6], 0.5, 0) > near([0.6], 0.5, 9), "Amazon's order counts"); assert.ok(near([0.6], 0.5, 0) >= M.CLOSE);
});

// ── The product finder ──────────────────────────────────────
const RULES = { ...F.RULES };
test('worth selling: profit after fees and the tax you pay, and both minimums count', () => {
  const q = F.quote(RULES, 39.99, 17.49);
  assert.equal(q.cost, 18.89, '17.49 and 8% tax'); assert.equal(q.profit, ctx.FLProfit.quote({ price: 39.99, cost: 18.89, salesTaxPct: 8 }).profit); assert.equal(q.good, true);
  assert.equal(F.quote({ ...RULES, profit: 50 }, 39.99, 17.49).good, false); assert.equal(F.quote({ ...RULES, margin: 90 }, 39.99, 17.49).good, false);
  assert.equal(F.quote(RULES, null, 5), null); assert.equal(F.quote(RULES, 20, null), null);
  for (const price of [15, 22.5, 39.99, 120]) { const most = F.mostToPay(RULES, price); assert.ok(F.quote(RULES, price, most).good, 'the most it says still works at ' + price); assert.equal(F.quote(RULES, price, most + 0.03).good, false, 'and a little more does not'); }
  assert.equal(F.mostToPay(RULES, 5), 0);
  const f = { state: 'thin', sure: true, own: null, ebay: { price: 39.99, shipping: 0 }, item: { price: 17.49, shipping: 0 } };
  assert.equal(F.settle(f, RULES).state, 'good'); assert.equal(F.settle({ ...f, sure: false }, RULES).state, 'ask'); assert.equal(F.settle({ ...f, own: 25 }, RULES).state, 'thin', 'your own price goes first');
});
test('winners: new, sold often, in the price range, and no risky brands', () => {
  const item = more => ({ id: '1', title: 'Drawer Organizer Bamboo', price: 29.99, shipping: 0, sold: '1.2K+', ...more }), why = more => F.winner(item(more), RULES).why;
  assert.equal(why(), ''); assert.equal(why({ sold: '9' }), 'too few sold'); assert.equal(why({ sold: '10+' }), ''); assert.equal(why({ sold: '' }), 'too few sold');
  assert.equal(why({ used: true }), 'not new'); assert.equal(why({ abroad: true }), 'ships from abroad'); assert.equal(why({ price: 9 }), 'price outside your range'); assert.equal(why({ price: null }), 'no price');
  assert.match(why({ title: 'Nike Air Shoes' }), /brand/); assert.match(why({ title: 'Vintage Lamp' }), /one of a kind/);
  assert.deepEqual([...F.winners([item({ id: 'a', sold: '12' }), item({ id: 'b' }), item({ id: 'c', price: 500 })], RULES)].map(x => x.id), ['b', 'a'], 'the best seller first');
  const u = new URL(F.searchLink('drawer & organizer', RULES)); assert.deepEqual([u.host, u.searchParams.get('_nkw'), u.searchParams.get('_udlo'), u.searchParams.get('LH_ItemCondition')], ['www.ebay.com', 'drawer & organizer', '15', '1000']);
  assert.equal(new URL(F.searchLink('@some_shop', RULES)).searchParams.get('_ssn'), 'some_shop');
});
test('the list: only eBay products get in, once, and dropped ones stay out', async () => {
  assert.deepEqual(plain(await F.add([{ id: '110000000001', title: ' A  lamp ', price: 20, image: 'javascript:x', own: 'x', extra: 1 }, { id: '110000000001', title: 'again' }, { id: '../x', title: 'x' }, { id: '110000000002', title: '' }, null])), { added: 1, known: 1, full: false });
  const [f] = await F.all(); assert.deepEqual([f.ebay.title, f.ebay.image, f.own, f.state, f.ebay.url], ['A lamp', '', null, 'new', 'https://www.ebay.com/itm/110000000001']);
  await F.put({ ...f, state: 'dropped' }); assert.equal((await F.add([{ id: '110000000001', title: 'A lamp' }])).added, 0);
  await F.add(Array.from({ length: 1100 }, (_, n) => ({ id: String(120000000000 + n), title: 'x' }))); assert.equal((await F.all()).length, 1000, 'it never grows past its limit');
  assert.ok(!(await F.all()).some(x => x.id === '110000000001'), 'a finished one makes room'); await F.remove((await F.all()).map(x => x.id)); assert.equal((await F.all()).length, 0);
});

test('your markup: from what Amazon asks up to the next .99, and your own price goes first', () => {
  assert.equal(F.marked(12.99, 80), 23.99); assert.equal(F.marked(10, 60), 16.99); assert.equal(F.marked(14.99375, 60), 23.99, 'exactly on it stays'); assert.equal(F.marked(null, 60), null);
  const f = { state: 'good', sure: true, own: null, ebay: { price: 45, shipping: 0 }, item: { price: 20, shipping: 0 } }, at = more => F.settle({ ...f, ...more }, { ...RULES, markup: 80 });
  assert.equal(at().price, 36.99); assert.equal(at({ own: 40 }).price, 40); assert.equal(F.settle(f, RULES).price, 45, 'no markup: what the listing asks'); assert.equal(at({ item: { price: 12, shipping: 0 } }).state, F.quote(RULES, 21.99, 12).good ? 'good' : 'thin', 'the profit is at your price');
});
test('titles: the words that sell first, then what Amazon adds, 80 characters at most and nothing twice', () => {
  const t = F.titleFor({ title: '🔥Bamboo Drawer Organizer Expandable' }, { title: 'Pipishell Bamboo Expandable Drawer Organizers, Kitchen Utensil Holder, Adjustable Cutlery Tray with 9 Compartments, Grey', brand: 'Pipishell' });
  assert.match(t, /^Bamboo Drawer Organizer Expandable Kitchen Utensil Holder/); assert.ok(t.length <= 80, t); assert.doesNotMatch(t, /Pipishell|Organizers|🔥/); assert.equal(F.titleFor({ title: 'Lamp' }, null), 'Lamp');
  assert.doesNotMatch(F.titleFor({ title: 'Phone Stand' }, { title: 'Desk Stand for iPhone and Samsung' }), /iphone|samsung/i, 'no big brands added');
});

// ── Competitors ─────────────────────────────────────────────
test('sellers of one product: each once, and above the Amazon price if that is known', () => {
  const by = (seller, price, more) => ({ seller, price, shipping: 0, ...more }), items = [by('a.shop', 20), by('a.shop', 22), by('b-shop', 13), by('str/lamps', 30), by('c_shop', 30, { used: true }), by('d_shop', 30, { abroad: true }), by('e_shop', 30, { loose: true }), by('f_shop', 10, { shipping: 9 }), by('', 20), by('g', 20)];
  assert.deepEqual([...SC.sellersOn(items)], ['a.shop', 'b-shop', 'f_shop']); assert.deepEqual([...SC.sellersOn(items, 12.99)], ['a.shop', 'f_shop'], 'b-shop asks what Amazon asks');
  const u = new URL(SC.soldLink('a&b')); assert.deepEqual([u.host, u.searchParams.get('_ssn'), u.searchParams.get('LH_Sold')], ['www.ebay.com', 'a&b', '1']);
});
test('what they sold: one line for the same thing, counted over 30 days, and the filters', () => {
  const day = '2026-12-22', got = [{ id: '1', title: 'Lamp', price: 20, shipping: 0, soldOn: '2026-12-20', seller: 'x', extra: 1 }, { id: '2', title: 'Old', price: 20, soldOn: '2026-10-01' }, { id: '3', title: 'No date', price: 20, soldOn: '' }, { id: '4', title: 'Loose', price: 20, soldOn: '2026-12-20', loose: true }];
  assert.deepEqual(plain(SC.kept(got, 30, day)), [{ id: '1', title: 'Lamp', price: 20, shipping: 0, soldOn: '2026-12-20' }]);
  assert.equal(SC.recent([{ day: '2026-12-20', n: 2 }, { day: '2026-11-22', n: 1 }, { day: '2026-11-21', n: 5 }], day), 3);
  const i = (id, title, price, soldOn, count) => ({ id, title, price, shipping: 0, soldOn, ...(count === undefined ? {} : { count }) });
  const sellers = [{ name: 'a', items: [i('1', 'Bamboo Tray', 20, '2026-12-20'), i('2', 'Nike Socks', 30, '2026-12-19', 9), i('3', 'Hook Rack', 40, '2026-12-01', 5)] }, { name: 'b', items: [i('4', 'BAMBOO  tray!', 22, '2026-12-10', 4), i('5', 'Cup', 8, '2026-12-21', 1)] }, { name: 'c' }];
  const see = show => SC.together(sellers, show), ids = show => [...see(show).lines].map(l => l.id);
  assert.equal(see().all, 4); assert.deepEqual([...see({ sort: 'sellers' }).lines[0].sellers], ['a', 'b'], 'the same title is one line'); assert.equal(see({ sort: 'sellers' }).lines[0].count, 4);
  assert.deepEqual(ids({ count: 3, sort: 'sold' }), ['2', '3', '4']); assert.deepEqual(ids({ count: 3, brands: true, sort: 'sold' }), ['3', '4']); assert.deepEqual(ids({ low: 10, high: 35, words: 'tray bamboo' }), ['4']);
});
test('the list of sellers: usernames only, each once', async () => {
  assert.deepEqual(plain(await SC.add(['lamp_outlet', 'lamp_outlet', 'str/x', '<b>', 5, 'b.shop'])), { added: 2, total: 2 }); assert.deepEqual(plain(await SC.add(['b.shop'])), { added: 0, total: 2 });
  const [s] = await SC.all(); await SC.put({ ...s, scanned: 1, items: [{ id: '7' }] }); await SC.setCount('7', 3); assert.equal((await SC.all())[0].items[0].count, 3);
  await SC.remove(['lamp_outlet', 'b.shop']); assert.equal((await SC.all()).length, 0);
});

/** A made-up shelf: what Amazon shows for a search, in its order, and what each product's own page says. */
function looking(shelf, more = {}) {
  const opened = [], searched = [], item = id => ({ id, site: 'amazon', url: 'https://www.amazon.com/dp/' + id, title: id, image: 'i' + id, photos: ['i' + id], shipping: 0, price: shelf[id].price });
  const match = id => ({ level: 'unsure', score: 50, against: 0, share: 0.5, reasons: [], ...shelf[id].match });
  const site = {
    listing: async e => ({ state: 'found', ebay: { ...e, photos: ['mine'] } }), search: async (e, urls) => { searched.push(...urls); return { state: 'found', ranked: Object.keys(shelf).map((id, place) => ({ item: item(id), match: match(id), place })) }; },
    open: async (e, i) => { opened.push(i.id); return shelf[i.id].gone ? { state: 'none' } : { state: 'found', item: item(i.id), match: { ...match(i.id), ...shelf[i.id].page } }; }, ...more,
  };
  const photos = async (mine, theirs) => theirs.map(u => shelf[u.slice(1)].alike ?? 0.6);
  return { opened, searched, go: (f, extra) => RUN.look(f, { site, photos, rules: RULES, ...extra }) };
}
const FIND = { id: '110000000001', state: 'new', own: null, ebay: { site: 'ebay', id: '110000000001', title: 'Desk Lamp', price: 39.99, shipping: 0 } };
const shown = f => Array.from(f.options || [], o => o.item.id);
test('one product from start to end: the clear match is taken, and one without profit says so', async () => {
  const w = looking({ WRONG: { price: 5, alike: 0.1 }, GONE: { price: 12, alike: 0.96, gone: true }, RIGHT: { price: 17.49, alike: 0.96, page: { level: 'exact' } } });
  const f = await w.go(FIND); assert.deepEqual([f.state, f.item.id, f.cost, f.match.level], ['good', 'RIGHT', 18.89, 'exact']); assert.ok(!w.opened.includes('WRONG')); assert.equal(f.options, undefined);
  assert.equal((await looking({ A: { price: 17.49, alike: 0.96 }, B: { price: 15, alike: 0.97 } }).go(FIND)).item.id, 'B', 'of two that are the same, the cheaper one');
  const dear = await looking({ OTHER: { price: 9, alike: 0.3 }, DEAR: { price: 38, alike: 0.99 } }).go(FIND); assert.deepEqual([dear.state, dear.item.id], ['thin', 'DEAR'], 'not "no match"'); assert.ok(dear.profit < 5);
  const all = await looking({ A: { price: 38 }, B: { price: 45 } }).go(FIND); assert.equal(all.state, 'thin'); assert.match(all.why, /costs too much/);
  assert.match((await looking({}).go({ ...FIND, ebay: { ...FIND.ebay, price: 5 } })).why, /Too cheap/); assert.match((await looking({}).go(FIND)).why, /nothing for it/);
});
test('not sure: the first ones on Amazon are always there to choose from, even if nothing seems to fit', async () => {
  const shelf = { FIRST: { price: 15, alike: 0.4, match: { level: 'different', share: 0.1, against: 1 } } }; for (const n of 'ABCDEFG') shelf[n] = { price: 14 };
  const w = looking(shelf), f = await w.go(FIND); assert.equal(f.state, 'ask'); assert.ok(shown(f).includes('FIRST'), 'the first one that popped up'); assert.ok(shown(f).length <= 8); assert.ok(w.opened.length <= 3);
  const yes = RUN.answer(f, 'FIRST', RULES); assert.deepEqual([yes.state, yes.match.level, yes.item.id, yes.options], ['good', 'likely', 'FIRST', undefined]);
  assert.equal(RUN.answer(f, null, RULES).state, 'none'); assert.equal(RUN.answer({ ...f, ebay: { ...f.ebay, price: 16 } }, 'FIRST', RULES).state, 'thin');
  const none = await looking({ X: { price: 9, alike: 0.1, match: { share: 0.1 } } }).go(FIND); assert.equal(none.state, 'none'); assert.deepEqual(shown(none), ['X'], 'and it can still be looked at');
  const page = await looking({ A: { price: 15, alike: 0.96, page: { against: 1 } } }).go(FIND); assert.equal(page.state, 'ask', 'its own page says another size: a person looks');
  const again = await looking({ A: { price: 15, alike: 0.96 } }).go({ ...f, state: 'new', why: 'x' }); assert.deepEqual([again.state, again.options, again.why], ['good', undefined, undefined], 'nothing of the first try is left');
});
test('a robot check ends it at once, and stopping leaves nothing half done', async () => {
  const shelf = { A: { price: 15 } }, check = async () => ({ state: 'check' });
  for (const [step, where] of [['listing', 'ebay'], ['search', 'amazon'], ['open', 'amazon']]) { const f = await looking(shelf, { [step]: check }).go(FIND); assert.deepEqual([f.state, f.site], ['check', where], step); }
  assert.equal(await looking(shelf).go(FIND, { stopped: () => true }), null);
  const title = '🔥Adjustable Bamboo Kitchen Drawer Organizer Expandable Cutlery Tray Holder for Utensils 13" Large New', w = looking({}); await w.go({ ...FIND, ebay: { ...FIND.ebay, title } });
  assert.equal(w.searched.length, 2, 'nothing found with every word: once more with the first five'); assert.equal(new URL(w.searched[0]).searchParams.get('k'), title.slice(2), 'the whole name, as you would copy it');
});

test('searches go to the other site, sellers to eBay, and nowhere else', () => {
  const item = { site: 'ebay', title: LAMP, brand: 'Brightwell', mpn: 'BW 2040&x', codes: ['0712345678904'] };
  const links = x => Array.from(M.searches(x), s => [s.by, s.url]);
  assert.deepEqual(links(item).map(x => x[0]), ['name', 'barcode', 'model number']);
  assert.equal(links(item)[2][1], 'https://www.amazon.com/s?k=Brightwell%20BW%202040%26x');
  assert.ok(links({ ...item, site: 'amazon' }).every(x => x[1].startsWith('https://www.ebay.com/sch/i.html?_nkw=')));
  assert.equal(links({ site: 'ebay', title: 'Mug' }).length, 1);
  assert.equal(M.sellerLink('a&b', true), 'https://www.ebay.com/sch/i.html?_ssn=a%26b&LH_Sold=1&LH_Complete=1');
  assert.deepEqual([M.sellerLink('str/lampoutlet'), M.sellerLink('str/lampoutlet', true)], ['https://www.ebay.com/str/lampoutlet', '']);
});
test('the one picked by itself: the best match, or a cheaper one that fits as well', () => {
  const x = (id, price, level, score, shipping = 0) => ({ item: { id, price, shipping }, match: { level, score } });
  const pick = (...list) => M.best(list)?.item.id ?? null;
  assert.equal(pick(x('a', 20, 'likely', 90), x('b', 15, 'likely', 87), x('c', 5, 'likely', 70), x('d', 1, 'unsure', 60)), 'b');
  assert.equal(pick(x('a', 20, 'likely', 90), x('b', 15, 'likely', 90, 9)), 'a', 'shipping counts');
  assert.equal(pick(x('a', null, 'exact', 99), x('b', 9, 'unsure', 50)), 'b'); assert.equal(pick(x('a', 9, 'different', 20)), null); assert.equal(pick(), null);
});
test('demand: counts only real matches, by day, and says what was left out', () => {
  const sold = (price, soldOn, seller, more) => ({ price, shipping: 0, soldOn, seller, ...more });
  const items = [sold(40, '2026-12-20', 'a'), sold(50, '2026-12-01', 'b'), sold(60, '2026-11-21', 'b'), sold(70, '2026-11-20', ''), sold(9, '2026-12-20', 'c', { loose: true }), sold(null, '2026-12-20', 'd'), sold(5, '', 'e')];
  assert.deepEqual({ ...M.demand(items, '2026-12-21') }, { count: 4, recent: 3, sellers: 2, low: 50, middle: 60, high: 60, left: 1 });
  assert.equal(M.demand([sold(9, '2026-12-20', 'c', { loose: true })], '2026-12-21'), null); assert.equal(M.demand([], '2026-12-21'), null);
});
test('totals and downloads', () => {
  assert.equal(M.total({ price: 8.5, shipping: 5.25 }), 13.75); assert.equal(M.total({ price: 8.5, shipping: null }), 8.5); assert.equal(M.total({ price: null, shipping: 2 }), null);
  const rows = M.listCsv([{ title: '=HYPERLINK("x")', price: 8.5, shipping: null, image: '', url: 'https://www.ebay.com/itm/1', seller: '-a', sold: '14' }]).split('\r\n');
  assert.equal(rows[1], `"'=HYPERLINK(""x"")",8.5,,,https://www.ebay.com/itm/1,'-a,14`);
  const read = ctx.FLResearch.parseCsv ? ctx.FLResearch.parseCsv(M.listCsv([{ title: 'Mug, blue', price: 8.5, shipping: 0, image: '', url: 'https://www.ebay.com/itm/110000000001' }])) : null;
  if (read) assert.ok(JSON.stringify(read).includes('Mug, blue'));
});

test('the source comes from the real host name', () => {
  for (const [url, source] of [
    ['https://www.amazon.com/dp/B0TEST1234', 'amazon'], ['https://smile.amazon.co.uk/x', 'amazon'], ['https://www.ebay.com/itm/123456789012', 'ebay'], ['https://ebay.de/', 'ebay'],
    ['https://amazon.com.example.net/dp/B0TEST1234', 'other'], ['https://notamazon.com/', 'other'], ['https://shop.example/amazon.com', 'other'], ['https://ebay.com@shop.example/', 'other'],
    ['chrome://extensions', 'other'], ['', 'other'], [undefined, 'other'],
  ]) assert.equal(sourceOf(url), source, url);
});

test('links lose their tracking and still open the same product', () => {
  for (const [url, clean] of [
    ['https://www.amazon.com/Example-Lamp-Desk/dp/B0TEST1234/ref=sr_1_3?crid=1&keywords=lamp&tag=x-20&th=1#reviews', 'https://www.amazon.com/dp/B0TEST1234'],
    ['https://www.amazon.com/gp/product/b0test1234?psc=1', 'https://www.amazon.com/dp/B0TEST1234'],
    ['https://www.amazon.co.uk/gp/aw/d/B0TEST1234/', 'https://www.amazon.co.uk/dp/B0TEST1234'],
    ['https://www.ebay.com/itm/123456789012?_trkparms=abc&hash=item1:g:x&mkcid=1', 'https://www.ebay.com/itm/123456789012'],
    ['https://www.ebay.com/itm/Example-Desk-Lamp/123456789012?var=5', 'https://www.ebay.com/itm/123456789012'],
    ['https://supplier.example/p?id=42&utm_source=mail&utm_medium=x&gclid=abc&color=red#top', 'https://supplier.example/p?id=42&color=red'],
    ['https://supplier.example/p?ref=9913&q=a%20b', 'https://supplier.example/p?ref=9913&q=a%20b'],
    ['https://supplier.example/#/product/42', 'https://supplier.example/#/product/42'],
    ['https://name:secret@supplier.example/p', 'https://supplier.example/p'],
    ['https://amazon.com.example.net/x/dp/B0TEST1234?utm_id=1', 'https://amazon.com.example.net/x/dp/B0TEST1234'],
  ]) assert.equal(cleanUrl(url), clean);
  const long = 'x'.repeat(3000);
  assert.equal(cleanUrl('https://supplier.example/p?session=' + long), 'https://supplier.example/p');
  assert.equal(cleanUrl('https://supplier.example/' + long), null);
  for (const bad of ['chrome://newtab/', 'file:///C:/list.html', 'javascript:alert(1)', 'about:blank', '', undefined]) assert.equal(cleanUrl(bad), null, String(bad));
});

test('titles lose the site name and nothing else', () => {
  const amazon = 'https://www.amazon.com/dp/B0TEST1234', ebay = 'https://www.ebay.com/itm/123456789012', shop = 'https://www.acme-supplies.com/p/1';
  for (const [title, url, clean] of [
    ['Amazon.com: Desk Lamp, 12" : Office Products', amazon, 'Desk Lamp, 12"'], ['Amazon.com : Dog Bowl : Pet Supplies', amazon, 'Dog Bowl'], ['Amazon.co.uk: Lamp', 'https://www.amazon.co.uk/dp/B0TEST1234', 'Lamp'],
    ['Lamp: Large, Black', amazon, 'Lamp: Large, Black'],
    ['(2) Desk Lamps - New | eBay', ebay, '(2) Desk Lamps - New'], ['Desk Lamp for sale online | eBay', ebay, 'Desk Lamp'], ['eBay tote bag', ebay, 'eBay tote bag'],
    ['Desk Lamp - Blue | Acme Supplies', shop, 'Desk Lamp - Blue'], ['Desk Lamp - Blue', shop, 'Desk Lamp - Blue'], ['Desk  Lamp\n', shop, 'Desk Lamp'],
    ['', shop, ''], [undefined, undefined, ''],
  ]) assert.equal(cleanTitle(title, url), clean);
  assert.equal(cleanTitle('💡'.repeat(400), shop), '💡'.repeat(300));
});

test('the save link carries exactly the product, after the #, in any language', () => {
  const link = saveLink({ url: 'https://www.ebay.com/itm/123456789012?x=1', title: 'Lámpara “30 cm” 台灯 💡 <b>&? | eBay', cost: '12.50', price: '29.999', shipping: '' });
  assert.match(link, /^https:\/\/flipledger-seven\.vercel\.app\/#save=[A-Za-z0-9_-]+$/);
  assert.deepEqual(unpack(link), { v: 1, url: 'https://www.ebay.com/itm/123456789012', title: 'Lámpara “30 cm” 台灯 💡 <b>&?', source: 'ebay', cost: 12.5, price: 30, shipping: null });
  const matched = unpack(saveLink({ url: 'https://www.amazon.com/dp/B0TEST1234?tag=x', title: 'Lamp', cost: 1, price: 2, shipping: 0, ebay: 'https://www.ebay.com/itm/123456789012?hash=1', confidence: 'likely' }));
  assert.deepEqual([matched.source, matched.ebay, matched.confidence], ['amazon', 'https://www.ebay.com/itm/123456789012', 'likely']);
  assert.equal('ebay' in unpack(saveLink({ url: 'https://shop.example/1', title: 'Lamp', ebay: 'https://shop.example/itm/123456789012' })), false);
  const longest = saveLink({ url: 'https://supplier.example/' + 'x'.repeat(1970), title: '💡'.repeat(400), cost: '99999.99', price: '99999.99', shipping: '99999.99' });
  assert.ok(longest.split('#save=')[1].length < 8000, 'FlipLedger ignores anything longer');
  const empty = unpack(saveLink({ url: 'https://www.amazon.com/dp/B0TEST1234', title: '', cost: 'abc', price: '-3', shipping: '0' }));
  assert.deepEqual([empty.source, empty.cost, empty.price, empty.shipping], ['amazon', null, null, 0]);
});

// ── The tracker ─────────────────────────────────────────────
test('the tracker: sold out, dearer and too little profit are told apart, and unknown is never sold out', async () => {
  const W = ctx.FLWatch, item = (price, stock) => ({ id: 'B0TESTLMP1', price, shipping: 0, stock }), w = { id: 'B0TESTLMP1', title: 'Lamp', sell: 39.99, price: null, stock: '', checked: 0, log: [] };
  assert.equal(W.stockOf(item(null, 'Currently unavailable.')), 'out'); assert.equal(W.stockOf(item(9.99, 'Temporarily out of stock.')), 'out'); assert.equal(W.stockOf(item(9.99, '')), 'in'); assert.equal(W.stockOf(item(null, '')), '');
  let a = W.record(w, item(17.49, 'In Stock'), 1000);
  assert.deepEqual([a.price, a.stock, W.judge(a, RULES).state], [17.49, 'in', 'ok']);
  a = W.record(a, item(31, 'In Stock'), 2000);
  assert.deepEqual([a.was, a.price, a.moved, W.judge(a, RULES).state], [17.49, 31, 2000, 'thin']);
  a = W.record(a, item(null, 'Currently unavailable.'), 3000);
  assert.deepEqual([a.price, W.judge(a, RULES).state, a.log.length], [31, 'out', 3], 'the last price is kept');
  assert.equal(W.judge(W.record(a, null, 4000), RULES).state, 'gone'); assert.equal(W.judge(W.record(w, item(null, ''), 5000), RULES).state, 'unknown'); assert.equal(W.judge(w, RULES).state, 'new');
  assert.deepEqual(plain(await W.add([{ id: 'b0testlmp1', title: 'Lamp', sell: 39.99, live: true }, { id: 'nope', title: 'x' }, { id: 'B0TESTMUG1' }])), { added: 1 });
  await W.put({ ...(await W.all())[0], off: true });
  assert.deepEqual(plain(await W.add([{ id: 'B0TESTLMP1', live: false }])), { added: 0 }); const [kept] = await W.all();
  assert.deepEqual([kept.live, kept.off, kept.sell], [false, true, 39.99], 'taken off stays off');
  assert.deepEqual(plain(W.due([{ id: 'a', checked: 0 }, { id: 'b', checked: 9e13 }, { id: 'c', checked: 0, live: true }, { id: 'd', off: true }], 9e13)).map(x => x.id), ['c', 'a']);
});
test('a title by the AI is only used when every word is in the two names', () => {
  const ok = t => ctx.FLTitles.checked(t, { title: 'Desk Lamp LED Dimmable White 12 inch USB' }, { title: 'Brightwell LED Desk Lamps, Dimmable, USB-C Port', brand: 'Brightwell' });
  assert.equal(ok('LED Desk Lamp Dimmable, White 12 inch with USB Port'), 'LED Desk Lamp Dimmable White 12 inch with USB Port');
  assert.equal(ok('LED Desk Lamp Waterproof White'), '', 'a word that is in neither'); assert.equal(ok('Brightwell LED Desk Lamp White'), '', 'a brand'); assert.equal(ok('Desk Lamp'), '', 'too short');
  assert.equal(ok('LED Desk Lamp Lamp White USB'), 'LED Desk Lamp White USB', 'no word twice'); assert.equal(ok(null), '');
});
test('counting keeps the total too, also when two products are counted at once', async () => {
  await SC.put({ name: 'two', at: 1, items: [{ id: '1' }, { id: '2' }] });
  await Promise.all([SC.setCount('1', 3, 9), SC.setCount('2', 4, 40)]);
  assert.deepEqual(plain((await SC.all()).find(s => s.name === 'two').items), [{ id: '1', count: 3, ever: 9 }, { id: '2', count: 4, ever: 40 }]);
  assert.equal(SC.ever([{ n: 1 }, { n: 5 }]), 6);
});
