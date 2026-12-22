/**
 * Runs the extension in a real Chrome, on made-up eBay and Amazon pages:   npm run test:extension
 * Not part of `npm test`, because it needs Chrome on the computer. Set CHROME to its path if it isn't found.
 *
 * It is a separate Chrome with an empty profile and no window. Every address is answered from this file and all
 * other connections are blocked, so the real sites never see any of it. SHOTS=<folder> saves pictures of the panel.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const CHROME = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!CHROME) { console.error('Chrome was not found. Set CHROME to its path.'); process.exit(1); }
const EXTENSION = path.resolve(fileURLToPath(new URL('../extension', import.meta.url)));

// ── Made-up pictures: a lamp, the same lamp smaller with more white around it, and something else ──
function png(size, colorAt) {
  const rows = Buffer.alloc((size * 3 + 1) * size, 255);
  for (let y = 0; y < size; y++) { rows[y * (size * 3 + 1)] = 0; for (let x = 0; x < size; x++) { const c = colorAt(x / size, y / size); if (c) rows.set(c, y * (size * 3 + 1) + 1 + x * 3); } }
  const crc = b => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const lamp = (x, y) => (y < .4 && Math.abs(x - .5) < .15 + y * .7 ? [230, 180 - y * 200, 60] : Math.abs(x - .5) < .04 && y < .9 ? [60, 60, 70] : y >= .9 && Math.abs(x - .5) < .3 ? [40 + x * 90, 40, 50] : null);
const PICTURES = {
  lamp: png(200, lamp), lampSmall: png(160, (x, y) => (x > .2 && x < .8 && y > .2 && y < .8 ? lamp((x - .2) / .6, (y - .2) / .6) : null)),
  mug: png(200, (x, y) => (x > .15 && x < .7 && y > .2 && y < .85 ? [30, 90 + y * 120, 160 - x * 60] : x >= .7 && x < .9 && y > .35 && y < .65 ? [20, 60, 120] : null)),
};

// ── Made-up pages, built like the real ones ─────────────────
const TITLE = 'Brightwell BW-2040 LED Desk Lamp 12 inch Dimmable USB Charging White';
const card = (id, title, price, more, image) => `<li data-listingid="${id}" class="s-card s-card--horizontal"><div class="su-card-container"><div class="su-media"><a class="s-card__link image-treatment" href="https://www.ebay.com/itm/${id}?_skw=lamp&hash=item1"><img class="s-card__image" src="https://i.ebayimg.com/images/g/${image}/s-l500.png" alt="${title}"></a></div>
  <div class="su-card-container__content"><a class="s-card__link" href="https://www.ebay.com/itm/${id}?_skw=lamp"><div role="heading" aria-level="3" class="s-card__title"><span class="su-styled-text primary">${title}</span> <span class="clipped">Opens in a new window or tab</span></div></a>
  <div class="s-card__attribute-row"><span class="su-styled-text strikethrough s-card__price">$99.99</span> <span class="su-styled-text primary bold s-card__price">${price}</span></div>${more}</div></div></li>`;
const row = t => `<div class="s-card__attribute-row"><span class="su-styled-text">${t}</span></div>`;
const PAGES = {
  'www.ebay.com/sch/i.html': `<title>desk lamp for sale | eBay</title><main><ul class="srp-results">${[
    '<li class="s-card"><a class="s-card__link" href="https://www.ebay.com/itm/123456?x=1"><div role="heading">Shop on eBay</div></a><span class="s-card__price">$20.00</span></li>',
    card('110000000001', TITLE, '$39.99', row('Free delivery in 3-4 days') + row('1.2K+ sold') + row('lamp_outlet 99.2% positive (12.3K)'), 'lamp'),
    card('110000000002', 'New Listing Coffee Mug 16 oz Blue Ceramic', '$8.50', row('+$5.25 delivery') + row('14 sold') + row('mugs.and-more 100% positive (51)'), 'mug'),
    card('110000000003', '&lt;img src=x onerror="window.hacked=1"&gt; Lamp Shade', '$12.00 to $19.00', row('Shipping not specified'), 'mug'),
  ].join('')}</ul></main>`,
  // As seen on the real page: a notification above the results, loose matches at the end of them, and a row of other things below
  'www.ebay.com/sch/sold': `<title>sold lamps | eBay</title><div class="notifications"><li><a href="https://www.ebay.com/itm/110000000090">Your offer</a><span class="price">$5.00</span></li></div><main><ul class="srp-results">${[
    ['110000000011', '$36.00', 'Dec 20, 2026', 'shop_a'], ['110000000012', '$40.00', 'Dec 2, 2026', 'shop_b'], ['110000000013', '$44.00', 'Jan 5, 2026', 'shop_b'],
  ].map(([id, p, day, who]) => card(id, 'Desk Lamp Dimmable ' + id.slice(-2), p, row(`Sold  ${day}`) + row('Free delivery') + row(who + ' 99.2% positive (1.3K)'), 'lamp')).join('')}<li class="srp-river-answer srp-river-answer--REWRITE_START"><div>Results matching fewer words</div></li>
    ${card('110000000014', 'Lava Lamp', '$9.00', row('Sold  Dec 19, 2026') + row('Free delivery') + row('shop_c 100% positive (9)'), 'mug')}</ul>
    <div class="srp-main-below-river"><ul class="carousel__list"><li class="carousel__snap-point"><a href="https://www.ebay.com/itm/110000000091"><h3>Porch Goose Outfit</h3></a><span class="price">$48.25</span><span>77 sold</span></li></ul></div></main>`,
  'www.ebay.com/str/lampoutlet': `<title>Lamp Outlet | eBay Stores</title><main><div class="srp"><ul>
    <li class="s-item"><div class="s-item__image"><a href="https://www.ebay.com/itm/Old-Layout-Lamp/110000000001?hash=x"><img src="https://i.ebayimg.com/images/g/lamp/s-l225.png"></a></div><div class="s-item__info"><a class="s-item__link" href="https://www.ebay.com/itm/110000000001"><h3 class="s-item__title"><span class="LIGHT_HIGHLIGHT">New Listing</span>${TITLE}</h3></a><span class="s-item__price">$39.99</span><span class="s-item__shipping">Free shipping</span></div></li>
    <li class="s-item"><div class="s-item__info"><a class="s-item__link" href="https://www.ebay.com/itm/110000000004"><h3 class="s-item__title">Floor Lamp 60 in Black</h3></a><span class="s-item__price">$59.00</span><span class="s-item__shipping">+$12.00 shipping</span></div></li></ul></div></main>`,
  'www.ebay.com/itm/110000000005': '<title>Garden Hose | eBay</title><main><h1>Garden Hose Expandable 50 ft Green</h1><div class="x-price-primary">US $20.00</div></main>', 'www.ebay.com/itm/110000000006': '<title>Hose Reel | eBay</title><main><h1>Hose Reel Wall Mount</h1><div class="x-price-primary">US $30.00</div></main>',
  'www.ebay.com/itm/110000000001': `<title>${TITLE} | eBay</title><script type="application/ld+json">{"@type":"Product","name":"x","gtin13":"0712345678904","offers":{"price":"39.99"}}</script><main id="mainContent">
    <div class="ux-image"><img src="https://ir.ebaystatic.com/f/sale.png"></div><div class="ux-image-carousel"><img src="https://i.ebayimg.com/images/g/lamp/s-l1600.png"><img data-src="https://i.ebayimg.com/images/g/mug/s-l1600.png"></div><h1 class="x-item-title__mainTitle"><span>${TITLE}</span></h1><div class="x-sellercard-atf"><a href="https://www.ebay.com/str/lampoutlet?_trksid=1">Lamp Outlet</a><a href="https://www.ebay.com/sch/i.html?_ssn=lamp_outlet&store_name=lampoutlet">Seller's other items</a></div>
    <div class="x-price-primary"><span>US $39.99</span></div><div><span>More than 10 available</span><span>1,204 sold</span></div><div class="ux-labels-values ux-labels-values--shipping"><div class="ux-labels-values__labels">Shipping:</div><div class="ux-labels-values__values">Free Standard Shipping. See details</div></div>
    <div class="ux-labels-values ux-labels-values--brand"><div class="ux-labels-values__labels">Brand</div><div class="ux-labels-values__values">Brightwell</div></div><div class="ux-labels-values"><div class="ux-labels-values__labels">MPN</div><div class="ux-labels-values__values">Does Not Apply</div></div></main>`,
  'www.amazon.com/s': `<title>Amazon.com : lamp</title><div class="s-main-slot">${[
    ['B0TESTMUG1', 'Ceramic Coffee Mug, 16 oz, Blue', '9.99', 'mug', ''], ['B0TESTLMP2', 'Brightwell BW-3060 LED Desk Lamp 16 inch Dimmable White', '21.99', 'mug', ''],
    ['B0TESTLMP1', 'LED Desk Lamp, 12 inch, Dimmable, USB Charging Port, BW-2040, White', '17.49', 'lampSmall', 'FREE delivery Tue, Dec 29'],
  ].map(([id, t, p, img, ship]) => `<div data-asin="${id}" data-component-type="s-search-result"><img class="s-image" src="https://m.media-amazon.com/images/I/${img}.png" alt="${t}"><h2 class="a-size-mini"><span>Brightwell</span></h2><a href="/x/dp/${id}/ref=sr_1_1"><h2 aria-label="${t}"><span>${t}</span></h2></a><span class="a-icon-alt">4.5 out of 5 stars</span> <span class="a-price a-text-price"><span class="a-offscreen">$49.99</span></span><span class="a-price"><span class="a-offscreen">$${p}</span><span aria-hidden="true">$${p}</span></span><div>${ship}</div><div>1K+ bought in past month</div></div>`).join('')}<div data-asin=""></div></div>`,
  'www.amazon.com/dp/B0TESTLMP1': `<title>Amazon.com: Lamp</title><div id="chat"><h1 id="title">Chat history</h1></div><div id="imgTagWrapperId"><img id="landingImage" src="https://m.media-amazon.com/images/I/lampSmall.png"></div><div id="altImages"><img src="https://m.media-amazon.com/images/I/mug._AC_US40_.png"></div><h1><span id="productTitle"> LED Desk Lamp, 12 inch, Dimmable, USB Charging Port, BW-2040, White </span></h1><a id="bylineInfo">Visit the Brightwell Store</a>
    <div id="corePriceDisplay_desktop_feature_div"><span class="a-price a-text-price"><span class="a-offscreen">$49.99</span></span><span class="a-price"><span class="a-offscreen"> </span><span aria-hidden="true"><span class="a-price-symbol">$</span><span class="a-price-whole">17<span class="a-price-decimal">.</span></span><span class="a-price-fraction">49</span></span></span></div><div id="mir-layout-DELIVERY_BLOCK">FREE delivery Tuesday, December 29</div><div id="availability">In Stock</div>
    <table id="productDetails_detailBullets_sections1"><tr><th>Item model number</th><td>BW-2040</td></tr><tr><th>UPC</th><td>712345678904</td></tr></table>`,
  'www.amazon.com/robot': '<title>Amazon.com</title><form method="get" action="/errors/validateCaptcha"><input id="captchacharacters"></form>',
  'flipledger-seven.vercel.app/photos.html': fs.readFileSync(new URL('../public/photos.html', import.meta.url), 'utf8').replace(/<!DOCTYPE html>/, ''),
  'www.acme-supplies.test/p/1': '<title>Desk Lamp | Acme Supplies</title><h1>Desk Lamp</h1>',
};
// What a seller sold lately, and when one of the things was bought. Days before today, so that it stays true
const ago = n => new Date(Date.now() - n * 864e5), MON = d => d.toLocaleDateString('en-US', { month: 'short' });
PAGES.sold = `<title>Items for sale by lamp_outlet | eBay</title><main><ul class="srp-results">${[['110000000001', TITLE, '$39.99', 2, 'lamp'], ['110000000021', 'LEGO City Set', '$55.00', 3, 'mug'], ['110000000022', 'Blue Coffee Mug 16 oz Ceramic Large', '$24.00', 4, 'mug'], ['110000000023', 'Sold long ago', '$24.00', 80, 'mug']].map(([id, t, p, n, img]) => card(id, t, p, row(`Sold  ${MON(ago(n))} ${ago(n).getDate()}, ${ago(n).getFullYear()}`) + row('Free delivery') + row('lamp_outlet 99.2% positive (12.3K)'), img)).join('')}</ul></main>`;
PAGES['www.ebay.com/bin/purchaseHistory'] = `<title>Item Purchase History</title><main><table class="app-table__table"><tr><th>User ID</th><th>Buy it now price</th><th>Quantity</th><th>Date of purchase</th></tr>${[[2, 1], [9, 3], [70, 5]].map(([n, q]) => `<tr><td>a***b (12)</td><td>US $39.99</td><td>${q}</td><td>${ago(n).getDate()} ${MON(ago(n))} ${ago(n).getFullYear()} at 8:37:24am PST</td></tr>`).join('')}</table></main>`;
PAGES['www.amazon.com/Best-Sellers-Lamps/zgbs/lamps'] = `<title>Best Sellers</title><div class="p13n-desktop-grid">${[['B0TESTLMP1', 'LED Desk Lamp, 12 inch, Dimmable, USB Charging Port, BW-2040, White', '17.49', 'lampSmall'], ['B0TESTMUG1', 'Ceramic Coffee Mug, 16 oz, Blue', '9.99', 'mug']].map(([id, t, p, img]) => `<div id="gridItemRoot"><div class="zg-grid-general-faceout"><a href="/x/dp/${id}/ref=zg_1"><img alt="${t}" src="https://m.media-amazon.com/images/I/${img}.png"></a><a href="/x/dp/${id}/ref=zg_1"><span><div>${t}</div></span></a><span class="_cDEzb_p13n-sc-price">$${p}</span></div></div>`).join('')}</div>`;
const asked = [];
function answer(url) {
  const u = new URL(url), page = PAGES[u.searchParams.get('LH_Sold') && u.searchParams.get('_ssn') ? 'sold' : u.hostname + u.pathname], picture = PICTURES[(u.pathname.match(/\/(lampSmall|lamp|mug)[/.]/) || [])[1]];
  asked.push(u.hostname + u.pathname);
  // Stands in for the model: a photo is read through the extension, and lamps look like lamps
  if (u.pathname === '/photo-check.js') return { type: 'text/javascript', body: Buffer.from(`FLPhotoCheck = { works: () => true, compare: async (mine, theirs, get) => { for (const p of [...mine, ...theirs]) if (!/^data:image/.test(await get(p))) throw new Error('no photo ' + p); const lamp = s => /lamp/i.test(s); return theirs.map(t => (mine.some(m => lamp(m) === lamp(t)) ? 0.97 : 0.2)); } }`) };
  if (picture) return { type: 'image/png', body: picture };
  return { type: 'text/html; charset=utf-8', body: Buffer.from('<!DOCTYPE html><html><body>' + (page ?? '<title>empty</title>') + '</body></html>') };
}

// ── Chrome, over its debugging pipe ─────────────────────────
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-chrome-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND', '--window-size=1200,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let nextId = 0, rest = Buffer.alloc(0); const waiting = new Map(), targets = new Map(), problems = [];
function send(method, params = {}, sessionId) {
  const id = ++nextId;
  chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  return new Promise((ok, no) => { waiting.set(id, { ok, no, method }); setTimeout(() => { if (waiting.delete(id)) no(new Error('Chrome did not answer: ' + method)); }, 15e3).unref(); });
}
async function event({ method, params: p, sessionId }) {
  if (method === 'Target.attachedToTarget') {
    const s = p.sessionId; targets.set(p.targetInfo.targetId, { ...p.targetInfo, session: s });
    await Promise.all([send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] }, s), send('Runtime.enable', {}, s), send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, s)].map(x => x.catch(() => {})));
    send('Runtime.runIfWaitingForDebugger', {}, s).catch(() => {});
  } else if (method === 'Target.targetInfoChanged') Object.assign(targets.get(p.targetInfo.targetId) || {}, p.targetInfo);
  else if (method === 'Target.detachedFromTarget') { for (const [k, t] of targets) if (t.session === p.sessionId) targets.delete(k); }
  else if (method === 'Fetch.requestPaused') {
    const { type, body } = answer(p.request.url);
    send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: type }], body: body.toString('base64') }, sessionId).catch(() => {});
  } else if (method === 'Runtime.exceptionThrown') problems.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
}
chrome.stdio[4].on('data', d => {
  rest = Buffer.concat([rest, d]);
  for (let i; (i = rest.indexOf(0)) >= 0;) {
    const m = JSON.parse(rest.subarray(0, i).toString('utf8')); rest = rest.subarray(i + 1);
    if (!m.id) { event(m).catch(() => {}); continue; }
    const w = waiting.get(m.id); waiting.delete(m.id);
    if (m.error) w?.no(new Error(`${w.method}: ${m.error.message}`)); else w?.ok(m.result);
  }
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function run(session, expression, more = {}) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, ...more }, session);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function until(what, check) { for (let i = 0; i < 250; i++) { const v = await check().catch(() => null); if (v) return v; await sleep(100); } throw new Error('Never happened: ' + what); }

let checks = 0;
const step = name => { checks++; console.log('✔ ' + name); };
try {
  await send('Target.setDiscoverTargets', { discover: true });
  await send('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] });   // for the whole browser: a tab opened behind the page starts loading before it can be asked
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  const { id } = await send('Extensions.loadUnpacked', { path: EXTENSION });
  const front = await until('a first tab', async () => [...targets.values()].find(t => t.type === 'page'));
  // The panel as a tab of the same window, behind the page: the same file, the same rights
  const made = await send('Target.createTarget', { url: `chrome-extension://${id}/panel.html`, background: true });
  const panel = await until('the panel', async () => targets.get(made.targetId));
  const P = (code, more) => run(panel.session, code, more);
  await until('the panel is ready', () => P(`!!document.querySelector('#main')?.children.length`));
  await P(`(async () => { const t = (await chrome.tabs.query({})).find(t => !t.url?.startsWith('chrome-extension')); await chrome.tabs.update(t.id, { active: true }); })()`);
  await send('Emulation.setDeviceMetricsOverride', { width: 380, height: 900, deviceScaleFactor: 1, mobile: false }, panel.session);
  const text = () => P(`document.getElementById('main').innerText`);
  const see = (what, re) => until(what, async () => { const t = await text(); return re.test(t) && t; });
  const active = () => P(`chrome.tabs.query({ active: true }).then(t => t[0].url)`);
  const visit = url => P(`chrome.tabs.query({ active: true }).then(t => chrome.tabs.update(t[0].id, { url: ${JSON.stringify(url)} })).then(() => 1)`);
  const press = (label, n = 0) => P(`(() => { const b = [...document.querySelectorAll('#main button, nav button')].filter(b => b.textContent.startsWith(${JSON.stringify(label)}))[${n}]; if (!b) throw new Error('no button ' + ${JSON.stringify(label)}); b.click(); return 1; })()`);
  // A tab behind another one can't be photographed, so its contents are copied to a window of their own
  const shot = async name => {
    if (!process.env.SHOTS) return;
    const html = await P(`(() => { const d = document.documentElement.cloneNode(true), now = document.querySelectorAll('input, select'); d.querySelectorAll('input, select').forEach((e, i) => { if (e.tagName === 'SELECT') e.options[now[i].selectedIndex]?.setAttribute('selected', ''); else { e.setAttribute('value', now[i].value); e.toggleAttribute('checked', now[i].checked); } }); d.querySelectorAll('script').forEach(s => s.remove()); return d.outerHTML; })()`);
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true }), copy = await until('the copy', async () => targets.get(targetId));
    await send('Emulation.setDeviceMetricsOverride', { width: 380, height: 900, deviceScaleFactor: 1, mobile: false }, copy.session);
    await send('Page.setDocumentContent', { frameId: targetId, html }, copy.session); await sleep(500);
    assert.ok(await run(copy.session, 'document.documentElement.scrollWidth <= innerWidth'), name + ' fits the width');
    const height = Math.min(2400, await run(copy.session, 'document.documentElement.scrollHeight'));
    fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: 380, height, scale: 1 } }, copy.session)).data, 'base64'));
    await send('Target.closeTarget', { targetId });
  };
  const store = key => P(`chrome.storage.local.get(${JSON.stringify(key)}).then(x => x[${JSON.stringify(key)}])`);

  await visit('https://www.ebay.com/sch/i.html?_nkw=desk+lamp');
  let t = await see('the eBay results', /Brightwell/);
  assert.equal(await P(`document.querySelectorAll('#main .item').length`), 3, 'the "Shop on eBay" filler is left out');
  assert.match(t, /Brightwell BW-2040[^\n]*White\s+\$39\.99 free shipping · 1\.2K\+ sold/); assert.match(t, /\nCoffee Mug 16 oz Blue Ceramic\s+\$8\.50 \+ \$5\.25 shipping · 14 sold/); assert.match(t, /Buy under \$\d/);
  assert.match(t, /<img src=x onerror=/); assert.equal(await P('window.hacked'), undefined);
  assert.match(t, /1 of these look like winners/, 'the mug is too cheap and the shade has no sales'); await press('Add 1 to the finder'); await see('it was added', /1 added to the product finder/); await press('Add 1 to the finder'); await see('only once', /0 added to the product finder, 1 there already/);
  await shot('1-ebay-list'); step('eBay search: titles, prices, shipping and sold counts, and a nasty title stays text');

  await press('Find the first 3 on Amazon');
  assert.match(await see('the line', /2 waiting/), /Searching Amazon/);
  await until('all three', async () => /^Not sure\s+on Amazon/.test(await P(`document.getElementById('auto-110000000003').innerText`)));
  assert.equal(await active(), 'https://www.ebay.com/sch/i.html?_nkw=desk+lamp', 'your page stays in front'); assert.equal(await P(`chrome.tabs.query({}).then(t => t.filter(x => /amazon/.test(x.url)).length)`), 0, 'its tabs are closed');
  assert.match(await P(`document.getElementById('auto-110000000001').innerText`), /^Likely match\s+on Amazon[^]*BW-2040[^]*\$17\.49 free shipping[^]*\$1\d\.\d\d profit if you sell for \$39\.99/);
  assert.match(await P(`document.getElementById('auto-110000000002').innerText`), /Ceramic Coffee Mug[^]*Delivery cost not shown/);
  assert.match(await text(), /All looked up/); await shot('7-found'); step('Amazon is searched behind the page, one product after the other, with the best match and the profit');

  await visit('https://www.ebay.com/sch/sold?_nkw=desk+lamp&LH_Sold=1'); t = await see('the sold results', /sold listing/);
  assert.equal(await P(`document.querySelectorAll('#main .item').length`), 4, 'no notification and nothing from the row below'); assert.doesNotMatch(t, /Goose|Your offer/);
  const days = [...'2026-12-20,2026-12-02,2026-01-05'.split(',')].filter(d => (Date.parse(new Date().toLocaleDateString('en-CA')) - Date.parse(d)) / 864e5 <= 30).length;
  assert.match(t, new RegExp(`3 sold listings, ${days} in the last 30 days`)); assert.match(t, /The middle one went for \$40\.00/); assert.match(t, /At \$40\.00, buy under \$\d+\.\d\d to make/); assert.match(t, /From 2 sellers/); assert.match(t, /1 result left out/); assert.match(t, /last sold Dec 20/); assert.doesNotMatch(t, /\d sold · last/, 'the price before "Sold Dec 20" is not a number sold');
  await P(`(() => { const s = document.querySelector('#main input[type=search]'); s.value = 'dimmable 11'; s.dispatchEvent(new Event('input')); })()`); assert.match(await text(), /1 sold listing, /, 'the summary follows the search box');
  await shot('6-sold'); step('sold results: how many, when and for how much, without the ones eBay adds');
  await visit('https://www.ebay.com/sch/i.html?_nkw=desk+lamp'); await see('the eBay results again', /Coffee Mug/);

  await press('Open Amazon');
  await until('Amazon opens', async () => (await active()).startsWith('https://www.amazon.com/s?k=Brightwell%20BW-2040%20LED%20Desk%20Lamp'));
  t = await see('the picture comparison', /Same picture/);
  const order = await P(`[...document.querySelectorAll('#main .badge')].map(b => b.textContent)`);
  assert.match(await P(`document.querySelectorAll('#main .item .name')[1].textContent`), /BW-2040/, 'the right lamp comes first, not the one Amazon put first');
  assert.match(t, /\nBrightwell BW-3060/, 'the brand is not written twice'); assert.equal(order[0], 'Likely match'); assert.ok(order.slice(1).every(x => /Not sure|something else/.test(x)), order.join());
  assert.match(t, /Different size: 12 in and 16 in/); assert.match(t, /\$1\d\.\d\d profit if you sell for \$39\.99/); assert.match(t, /\$17\.49/); assert.doesNotMatch(t, /\$49\.99/, 'not the crossed-out price');
  await shot('2-amazon-matches'); step('Amazon results are sorted by how well they match, with reasons and profit');

  await press('Compare');
  t = await see('the comparison', /How sure are you/);
  assert.equal(await active(), 'https://www.amazon.com/dp/B0TESTLMP1'); assert.match(t, /Same brand: Brightwell/); assert.match(t, /Exact match/);
  assert.deepEqual(await P(`['cost', 'price'].map(x => document.getElementById('c-' + x).value)`), ['17.49', '39.99']);
  const profit = await P(`document.querySelector('#main .out b').textContent`);
  assert.equal(profit, await P(`'$' + FLProfit.quote({ cost: 17.49, price: 39.99, salesTaxPct: 8 }).profit.toFixed(2)`));
  assert.match(t, /only be listed once you have them in hand/);
  await until('the pictures are compared', async () => /Same picture/.test(await text()));
  await shot('3-compare'); step('one product next to the other: exact match, and the same profit as in FlipLedger');

  await press('Keep in my list');
  assert.equal((await store('found')).length, 1);
  await press('Save to FlipLedger');
  const saved = await until('FlipLedger opens', async () => [...targets.values()].find(x => x.url.startsWith('https://flipledger-seven.vercel.app/#save='))?.url);   // the extension itself may not see this address
  await until('FlipLedger is loaded', async () => asked.includes('flipledger-seven.vercel.app/'));
  const sent = JSON.parse(Buffer.from(saved.split('#save=')[1], 'base64url').toString('utf8'));
  assert.deepEqual(sent, { v: 1, url: 'https://www.amazon.com/dp/B0TESTLMP1', title: TITLE, source: 'amazon', cost: 17.49, price: 39.99, shipping: 0, ebay: 'https://www.ebay.com/itm/110000000001', confidence: 'exact' });
  assert.equal((await store('found')).length, 1, 'the same match is kept once');
  await press('My list'); await see('my list', /Sells for \$39\.99 · costs \$17\.49/); await shot('4-my-list'); await press('This page');
  step('the match goes to FlipLedger with both links, and stays in the list once');

  await P(`chrome.storage.local.set({ x: 1 })`);
  await visit('https://www.ebay.com/itm/110000000001'); t = await see('the eBay product', /Barcode/);
  assert.match(t, /Brand: Brightwell · Barcode: 0712345678904/); assert.match(t, /\$39\.99 free shipping · 1,204 sold · More than 10 available/); assert.match(t, /Seller: lamp_outlet/, 'the username, not the name of the shop'); assert.doesNotMatch(t, /Does Not Apply/i);
  assert.match(await P(`document.getElementById('auto-110000000001').innerText`), /Likely match/, 'found before, so not searched again');
  assert.match(await P(`document.querySelector('#main .item img').src`), /^https:\/\/i\.ebayimg\.com\/images\/g\/lamp\//, 'the photo of the product, not the sale icon before it');
  await shot('5-ebay-item'); await press('By barcode'); await until('a search by barcode', async () => (await active()) === 'https://www.amazon.com/s?k=0712345678904'); await see('its results', /Looking for this eBay item/);
  await visit('https://www.amazon.com/dp/B0TESTLMP1'); t = await see('the barcode match', /Same barcode/); assert.match(t, /Exact match/);
  step('an eBay product page: barcode, brand, seller, stock, and a match by barcode');

  await visit('https://www.ebay.com/str/lampoutlet'); t = await see('the shop', /Floor Lamp/);
  assert.match(t, /Shop: lampoutlet/); assert.doesNotMatch(t, /What they sold/); assert.match(t, /\$59\.00 \+ \$12\.00 shipping/); assert.equal(await P(`document.querySelectorAll('#main .card.item').length`), 2); assert.match(t, /Find the next 1 on Amazon/, 'the lamp was looked up before');
  await P(`document.querySelectorAll('#main input[type=checkbox]').forEach(c => c.click())`); await press('Go through the ticked ones');
  await see('the first of two', /Next item \(1 left\)/); await press('Next item'); await until('the second', async () => /Floor%20Lamp/.test(await active()));
  await see('the second one, looked for', /Looking for this eBay item[^]*Floor Lamp 60 in Black[^]*Compare/);
  assert.equal((await store('queue')).length, 0); step('a seller\'s shop in the older layout, going through ticked items one click at a time');

  await press('Stop'); await visit('https://www.amazon.com/dp/B0TESTLMP1'); await see('the Amazon product', /Model: BW-2040/); await press('Find on eBay');
  await until('eBay opens', async () => (await active()).startsWith('https://www.ebay.com/sch/i.html?_nkw=LED%20Desk%20Lamp')); t = await see('eBay sellers of it', /Likely match|Exact match/); step('the other way round: from Amazon to who sells it on eBay');

  await press('Stop'); await visit('https://www.ebay.com/itm/110000000005'); await see('a product opened by you is looked up by itself', /Nothing like it on the first page/);
  await P(`document.getElementById('by-itself').click()`); assert.equal(await P(`chrome.storage.local.get().then(x => JSON.stringify(x).includes('"byItself":false'))`), true, 'the switch is remembered'); await visit('https://www.ebay.com/itm/110000000006'); await see('the next one', /Open Amazon/); await sleep(800);
  assert.equal(await P(`document.getElementById('auto-110000000006').innerText`), ''); step('an eBay product is looked up when you open it, unless you switch that off');

  const shop = PAGES['www.amazon.com/s']; PAGES['www.amazon.com/s'] = PAGES['www.amazon.com/robot'];
  await visit('https://www.ebay.com/str/lampoutlet'); await see('the shop again', /Floor Lamp/); const before = asked.filter(a => a === 'www.amazon.com/s').length;
  await P(`document.querySelectorAll('#main input[type=checkbox]').forEach(c => { if (!c.checked) c.click(); })`); await press('Find the ticked 2 on Amazon'); await until('the robot check comes to the front', async () => (await active()).startsWith('https://www.amazon.com/s')); await sleep(3500);
  assert.equal(asked.filter(a => a === 'www.amazon.com/s').length, before + 1, 'the rest is not tried'); PAGES['www.amazon.com/s'] = shop; step('a robot check stops the search and is shown to you');
  await visit('https://www.amazon.com/robot'); await see('the robot check', /Answer it on the page yourself/); step('a robot check is left to you');
  await visit('https://www.acme-supplies.test/p/1'); await see('another shop', /click the FlipLedger button/); step('other shops: nothing is read without a click');

  // FlipLedger asks, the extension looks: the real link file, in a page at FlipLedger's address
  const LINK = fs.readFileSync(new URL('../public/extension-link.js', import.meta.url), 'utf8'), inPage = async (code, at = 'https://flipledger-seven.vercel.app/') => { const tab = [...targets.values()].filter(x => x.type === 'page' && x.url.startsWith(at)).at(-1); if (!tab) throw new Error('No tab at ' + at); return run(tab.session, code); };
  const SHOP = 'https://www.ebay.com/str/lampoutlet';
  await visit('https://www.ebay.com/str/lampoutlet'); await see('the shop once more', /Floor Lamp/); await inPage(LINK + ';1', SHOP);
  assert.equal(await inPage('FLExtension.hello()', SHOP), null, 'no other site gets an answer');
  await visit('https://flipledger-seven.vercel.app/?2'); await until('FlipLedger again', () => inPage('location.search === "?2" && location.host === "flipledger-seven.vercel.app" && document.readyState === "complete"')); await inPage(LINK + ';1');
  assert.deepEqual(await inPage('FLExtension.hello()'), { version: JSON.parse(fs.readFileSync(path.join(EXTENSION, 'manifest.json'), 'utf8')).version });
  // The whole way, as a person goes: a best seller on Amazon, who sells it on eBay, what else they sold, how often
  const at = url => [...targets.values()].filter(x => x.type === 'page' && x.url.startsWith(url)).at(-1), on = async (url, code) => run(at(url).session, code);
  const bar = "[...document.querySelectorAll('[data-flipledger]')].map(e => e.shadowRoot).find(r => r.querySelector('.bar'))", tapBar = (url, label) => on(url, `[...(${bar}).querySelectorAll('button')].find(b => b.textContent.startsWith(${JSON.stringify(label)})).click()`), barText = url => on(url, `(${bar})?.querySelector('.bar').innerText || ''`);
  const photoOf = async (name, url) => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, at(url).session)).data, 'base64')); };
  const BEST = 'https://www.amazon.com/Best-Sellers-Lamps/zgbs/lamps', FOUND = 'https://www.ebay.com/sch/i.html';
  await P("chrome.storage.local.set({ target: null }).then(() => 1)"); await visit(BEST); await until('buttons on the best sellers', () => on(BEST, "document.querySelectorAll('span[data-flipledger]').length === 2")); await photoOf('11-best-sellers', BEST);
  await on(BEST, "document.querySelector('span[data-flipledger]').shadowRoot.querySelector('button').click()"); await until('eBay opens', async () => (await active()).startsWith(FOUND)); assert.match(await active(), /LH_ItemCondition=1000/);
  assert.match(await until('the bar', () => barText(FOUND)), /1\s+seller above Amazon's \$17\.49/, 'the mug seller asks less than Amazon does for the lamp'); assert.equal(await on(FOUND, "document.querySelectorAll('span[data-flipledger]').length"), 3); await photoOf('12-sellers', FOUND);
  await tapBar(FOUND, 'Add 1 seller'); await until('it is added', async () => /1 added, 1 in all/.test(await barText(FOUND))); assert.equal(await on(FOUND, 'window.hacked'), undefined);
  await tapBar(FOUND, 'Competitors'); const scanPage = await until('the scanner', async () => at(`chrome-extension://${id}/competitors.html`)), C = code => run(scanPage.session, code); await until('its list', async () => /lamp_outlet\s+Not scanned/.test(await C('document.body.innerText')));
  const peek = async (name, width = 1280) => { await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, scanPage.session); await sleep(400); assert.ok(await C('document.documentElement.scrollWidth <= innerWidth'), name + ' fits the width'); if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: await C('document.documentElement.scrollHeight'), scale: 1 } }, scanPage.session)).data, 'base64')); };
  await C("document.getElementById('start').click()"); await until('it is scanned', async () => /2 of 3 products/.test(await C("document.getElementById('found').innerText")) && !!await C("document.getElementById('start')"));   // LEGO is left out, and the one of 80 days ago
  await C("document.getElementById('count').click()"); await until('it is counted', async () => /4 in 30 days\s+9 in all, last [A-Z][a-z]{2} \d/.test(await C("document.getElementById('list').innerText")) && !!await C("document.getElementById('start')")); assert.doesNotMatch(await C('document.body.innerText'), /a\*\*\*b/, 'no buyers');
  await C("(() => { const e = document.getElementById('f-count'); e.value = 3; e.dispatchEvent(new Event('change')); })()"); assert.equal(await C("document.querySelectorAll('.line').length"), 2); await peek('13-scanner'); await peek('13-scanner-phone', 390);
  await C("document.getElementById('send').click()"); await until('they are in the hunter', async () => /1 product sent to the product hunter/.test(await C("document.getElementById('done').innerText")) && /All sent/.test(await C("document.getElementById('act').innerText")));
  assert.equal(await P("FLFinds.all().then(l => l.map(f => f.id + f.ebay.sold).sort().join())"), '1100000000011.2K+,1100000000224'); await P("chrome.storage.local.remove('find:110000000022').then(() => 1)"); await C('chrome.tabs.getCurrent().then(t => void chrome.tabs.remove(t.id))').catch(() => {});
  await visit('https://flipledger-seven.vercel.app/?3'); await until('FlipLedger once more', () => inPage('location.search === "?3" && document.readyState === "complete"')); await inPage(LINK + ';1');
  step('his way of working: best seller, its sellers, what they sold, how often, and on to the hunter');

  // The finder: FlipLedger adds a product, the owner presses Start once
  assert.deepEqual(await inPage("FLExtension.add([{ id: '110000000005', title: 'Garden Hose Expandable 50 ft Green', price: 20, shipping: 0 }, { id: 'x', title: 'nothing' }])"), { added: 1, known: 0, full: false });
  await P("chrome.windows.create({ type: 'popup', url: 'https://flipledger-seven.vercel.app/?app' }).then(() => 1)"); await until('FlipLedger as an app', () => inPage('location.search === "?app" && document.readyState === "complete"')); await inPage(LINK + ';1');   // a window without tabs, like the installed app
  assert.deepEqual(await inPage("FLExtension.show()"), { ok: true }); const page = await until('the finder', async () => [...targets.values()].find(x => x.type === 'page' && x.url.endsWith('/products.html'))), Q = code => run(page.session, code);
  assert.equal(await Q("chrome.windows.getCurrent().then(w => w.type)"), 'normal', 'the finder needs a window with tabs'); await inPage("FLExtension.show()"); assert.equal([...targets.values()].filter(x => x.type === 'page' && x.url.endsWith('/products.html')).length, 1, 'one finder page, not two');
  await until('its list', async () => /Waiting\s*2/.test(await Q('document.body.innerText'))); await sleep(500); const quiet = asked.length; await sleep(1200); assert.equal(asked.length, quiet, 'nothing is opened before Start');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, page.session);
  const snap = async (name, width = 1280) => { await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, page.session); await sleep(400); assert.ok(await Q('document.documentElement.scrollWidth <= innerWidth'), name + ' fits the width'); if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: await Q('document.documentElement.scrollHeight'), scale: 1 } }, page.session)).data, 'base64')); };
  await snap('8-finder-waiting');
  const tabs = await P('chrome.tabs.query({}).then(t => t.length)');
  await Q(`(() => { const w = document.getElementById('words'); w.value = 'desk lamp'; w.dispatchEvent(new Event('input')); document.getElementById('start').click(); })()`);
  await until('the run is over', async () => /^Start$/.test(await Q("document.getElementById('start')?.textContent || ''")) && (await inPage('FLExtension.finds()')).finds.every(f => f.state !== 'new'));
  const { finds } = await inPage('FLExtension.finds()'), lampFind = finds.find(f => f.id === '110000000001');
  assert.deepEqual([lampFind.state, lampFind.item.id, lampFind.item.price, lampFind.cost, lampFind.level, lampFind.sent], ['good', 'B0TESTLMP1', 17.49, 18.89, 'exact', false]); assert.equal(finds.length, 2, 'the search for "desk lamp" found the one that was there already');
  assert.equal(finds.find(f => f.id === '110000000005').state, 'none'); assert.equal(await Q("document.getElementById('words').value"), '', 'a search that is done leaves the box');
  assert.ok(asked.includes('flipledger-seven.vercel.app/photos.html')); assert.equal(await Q('FLPhotos.works()'), true, 'the photos were compared');
  assert.match(await Q("document.getElementById('t-good').click(), document.getElementById('list').innerText"), /BW-2040[^]*\$39\.99[^]*\$17\.49[^]*\$1\d\.\d\d\s+\d\d\.\d% margin/); await snap('9-finder-good'); await snap('9-finder-phone', 390);
  assert.equal(await P('chrome.tabs.query({}).then(t => t.length)'), tabs, 'its tabs are closed'); step('the finder: one press searches eBay and Amazon, compares words and photos, and keeps what makes money');

  // A question: the same lamp, but the page no longer gives a barcode or a model number
  const exact = PAGES['www.amazon.com/dp/B0TESTLMP1']; PAGES['www.amazon.com/dp/B0TESTLMP1'] = exact.replace(/<table[^]*<\/table>/, '').replace(/BW-2040, /, '').replace(/lampSmall/g, 'mug').replace('12 inch', '12 inch, Pack of 2'); const looks = PICTURES.lampSmall; PICTURES.lampSmall = PICTURES.mug; const shelf = PAGES['www.amazon.com/s']; PAGES['www.amazon.com/s'] = shelf.replace(/lampSmall/g, 'mug');
  await Q("FLFinds.all().then(l => FLFinds.put({ ...FLFinds.fresh({ id: '110000000001', title: 'Lamp' }) }))"); await until('it waits', async () => /1 product waiting/.test(await Q("document.getElementById('status').textContent"))); await Q("document.getElementById('start').click()");
  await until('the question', () => Q("!document.getElementById('question').hidden")); await until('it is done', () => Q("!!document.getElementById('start')")); assert.match(await Q("document.getElementById('question').innerText"), /Which one is the same product[^]*First on Amazon/); assert.equal(await Q("document.querySelectorAll('.option').length"), 3); assert.match(await Q("document.getElementById('question').innerText"), /Ceramic Coffee Mug/, 'a page without a name keeps the one from the search'); assert.doesNotMatch(await Q("document.getElementById('question').innerText"), /empty|chat history/i); await snap('10-finder-question'); await snap('10-finder-question-phone', 390);
  await Q("[...document.querySelectorAll('.option button')].find(b => /USB Charging/.test(b.innerText)).click()"); await until('it is a match', async () => (await inPage('FLExtension.finds()')).finds.find(f => f.id === '110000000001').state === 'good'); PAGES['www.amazon.com/dp/B0TESTLMP1'] = exact; PAGES['www.amazon.com/s'] = shelf; PICTURES.lampSmall = looks;
  await inPage("FLExtension.got(['110000000001'])"); await until('it says so', async () => /In FlipLedger/.test(await Q("document.getElementById('list').innerText"))); step('an unsure one waits until you click the right one, and FlipLedger takes the good ones');

  const list = PAGES['www.amazon.com/s']; PAGES['www.amazon.com/s'] = PAGES['www.amazon.com/robot']; await inPage("FLExtension.add([{ id: '110000000006', title: 'Hose Reel Wall Mount', price: 30 }, { id: '110000000004', title: 'Floor Lamp', price: 59 }])"); const tries = asked.filter(a => a === 'www.amazon.com/s').length;
  await until('they wait', async () => /2 products waiting/.test(await Q("document.getElementById('status').textContent"))); await Q("document.getElementById('start').click()"); await until('it stops', async () => /Amazon wants to check that a person is there/.test(await Q("document.getElementById('trouble').textContent"))); await sleep(3500);
  assert.equal(asked.filter(a => a === 'www.amazon.com/s').length, tries + 1, 'nothing more is tried'); assert.match(await Q("document.getElementById('status').textContent"), /2 products waiting/, 'and nothing is lost'); PAGES['www.amazon.com/s'] = list; step('a robot check stops the finder and is left to you');

  // The tracker: what is live is followed, and a page that says "unavailable" means sold out
  await inPage("FLExtension.watch([{ id: 'B0TESTMUG1', title: 'Blue mug', sell: 24, live: true }])"); PAGES['www.amazon.com/dp/B0TESTMUG1'] = '<title>Mug</title><h1 id="title">Ceramic Coffee Mug, 16 oz, Blue</h1><div id="availability">Currently unavailable.</div>';
  assert.deepEqual(await inPage("FLExtension.show('tracker')"), { ok: true }); const track = await until('the tracker', async () => at(`chrome-extension://${id}/tracker.html`)), R = code => run(track.session, code);
  await until('both are followed', async () => /Check 2/.test(await R("document.getElementById('run').innerText"))); const calm = asked.length; await sleep(1200); assert.equal(asked.length, calm, 'nothing is opened before Check');
  await R("document.getElementById('start').click()"); await until('it has looked', async () => /Check again/.test(await R("document.getElementById('run').innerText")) && /Needs a look\s*1/.test(await R("document.getElementById('tabs').innerText")));
  assert.match(await R("document.getElementById('list').innerText"), /Blue mug[^]*Live on eBay[^]*Sold out on Amazon/); const saw = (await inPage('FLExtension.watched()')).items; assert.deepEqual(saw.map(w => [w.id, w.stock, w.price, w.live]).sort(), [['B0TESTLMP1', 'in', 17.49, false], ['B0TESTMUG1', 'out', null, true]]);
  for (const [name, width] of [['14-tracker', 1280], ['14-tracker-phone', 390]]) { await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }, track.session); await sleep(400); assert.ok(await R('document.documentElement.scrollWidth <= innerWidth'), name + ' fits the width'); if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, track.session)).data, 'base64')); }
  step('the tracker: follows what is live, and sees what sold out');

  assert.deepEqual(problems, [], 'no errors in the panel');
  const hosts = new Set(asked.map(a => a.split('/')[0]));
  assert.deepEqual([...hosts].sort(), ['flipledger-seven.vercel.app', 'i.ebayimg.com', 'ir.ebaystatic.com', 'm.media-amazon.com', 'www.acme-supplies.test', 'www.amazon.com', 'www.ebay.com']);
  console.log(`\n${checks} checks passed in Chrome`);
} catch (err) {
  console.error('\n✖ ' + (err.stack || err)); if (problems.length) console.error('In the panel:', problems); console.error('Last pages:', asked.slice(-6)); process.exitCode = 1;
} finally {
  await send('Browser.close').catch(() => {}); chrome.kill();
  await sleep(500); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
