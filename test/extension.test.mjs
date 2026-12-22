// Run with:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const file = f => new URL('../extension/' + f, import.meta.url);
const text = f => fs.readFileSync(file(f), 'utf8');
const ctx = vm.createContext({ URL, TextEncoder, btoa });
for (const f of ['profit-core.js', 'research-core.js', 'clean.js', 'match.js']) vm.runInContext(text(f), ctx);
const M = ctx.FLMatch;
const { sourceOf, cleanUrl, cleanTitle, saveLink } = ctx.FLClean;
const unpack = link => JSON.parse(Buffer.from(link.split('#save=')[1], 'base64url').toString('utf8'));

test('it may only see eBay and Amazon pages, and the tab it is clicked on', () => {
  const m = JSON.parse(text('manifest.json'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual([...m.permissions].sort(), ['activeTab', 'scripting', 'sidePanel', 'storage']);
  assert.deepEqual([...m.host_permissions].sort(), ['https://*.amazon.com/*', 'https://*.ebay.com/*', 'https://i.ebayimg.com/*', 'https://m.media-amazon.com/*']);
  for (const k of ['optional_permissions', 'optional_host_permissions', 'content_scripts']) assert.equal(m[k], undefined, k);
  assert.deepEqual(m.externally_connectable, { matches: ['https://flipledger-seven.vercel.app/*'] }, 'only FlipLedger may ask it something');
  const id = [...createHash('sha256').update(Buffer.from(m.key, 'base64')).digest('hex').slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
  assert.ok(fs.readFileSync(new URL('../public/extension-link.js', import.meta.url), 'utf8').includes(`'${id}'`), 'the app asks for the id that follows from the key');
  for (const f of ['page.js', 'match.js', 'clean.js', 'background.js']) assert.doesNotMatch(text(f), /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|\.click\(|eval\(/, f + ' loads nothing and clicks nothing');
  assert.doesNotMatch(text('panel.js'), /fetch\(/); assert.equal(text('finder.js').match(/fetch\(/g).length, 1, 'only the pictures that are compared');
  for (const f of ['page.js', 'panel.js']) assert.doesNotMatch(text(f), /(inner|outer)HTML\s*=|insertAdjacentHTML|document\.write|eval\(/, f + ' never turns text from a page into HTML');
  assert.doesNotMatch(text('panel.js') + text('background.js') + text('finder.js'), /setInterval|chrome\.alarms/, 'no timers: a search starts from a click or from a product you open');
  assert.doesNotMatch(text('panel.html'), /https?:\/\/|<script>|\son\w+=/, 'nothing loaded from elsewhere, no inline scripts (Chrome blocks them)');
  for (const [size, icon] of Object.entries(m.icons)) {
    const png = fs.readFileSync(file(icon));
    assert.equal(png.toString('latin1', 1, 4), 'PNG'); assert.equal(png.readUInt32BE(16), +size); assert.equal(png.readUInt32BE(20), +size);
  }
  for (const f of [m.side_panel.default_path, m.background.service_worker, 'page.js', ...[...text('panel.html').matchAll(/src="([^"]+)"/g)].map(x => x[1])]) assert.ok(fs.existsSync(file(f)), f);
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
