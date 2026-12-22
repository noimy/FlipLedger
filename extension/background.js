importScripts('profit-core.js', 'research-core.js', 'match.js', 'finds.js', 'scan.js', 'watch.js');

// Opens the panel next to the page when the FlipLedger button is clicked. That click is also what lets
// the panel see the title and link of a page that is not eBay or Amazon.
chrome.action.onClicked.addListener(tab => {
  chrome.sidePanel.open({ windowId: tab.windowId });
  chrome.runtime.sendMessage('clicked').catch(() => {});   // nobody listens yet if the panel was closed: it looks by itself when it opens
});

/** Opens the hunter or the scanner, or shows the one that is open already. */
const PAGES = { finder: 'products.html', scanner: 'competitors.html', tracker: 'tracker.html' };
async function showFinder(windowId, which = 'finder') {
  const url = chrome.runtime.getURL(PAGES[which]), there = (await chrome.tabs.query({})).find(t => (t.url || t.pendingUrl) === url);
  if (there) { await chrome.tabs.update(there.id, { active: true }); await chrome.windows.update(there.windowId, { focused: true }); }
  else {
    // FlipLedger can run in a window of its own, as an app. That can't hold tabs, so the finder goes to a normal one.
    const own = windowId === undefined ? null : await chrome.windows.get(windowId).catch(() => null);
    const normal = own?.type === 'normal' ? own : (await chrome.windows.getAll({ windowTypes: ['normal'] })).sort((a, b) => b.focused - a.focused)[0];
    if (normal) { await chrome.tabs.create({ url, windowId: normal.id }); await chrome.windows.update(normal.id, { focused: true }); } else await chrome.windows.create({ url });
  }
  return { ok: true };
}

// FlipLedger can put products into the finder's list and read what came out. It can't start a search: only the button on
// the finder page does that. The manifest lets no other site in.
const ids = v => (Array.isArray(v) ? v.map(String).filter(x => /^\d{9,15}$/.test(x)).slice(0, 600) : []);
const short = i => i && { id: i.id, url: i.url, title: i.title, image: i.image, price: i.price ?? null, shipping: i.shipping ?? null, sold: i.sold || '' };
async function change(list, how) { const have = await FLFinds.all(); for (const f of have.filter(f => list.includes(f.id))) await FLFinds.put(how(f)); return { ok: true }; }
const ASKS = {
  hello: () => ({ version: chrome.runtime.getManifest().version }),
  show: (ask, from) => showFinder(from.tab?.windowId, Object.hasOwn(PAGES, ask.page) ? ask.page : 'finder'),
  sellers: ask => FLScan.add(Array.isArray(ask.names) ? ask.names.slice(0, 200) : []),
  scans: async () => ({ sellers: (await FLScan.all()).map(({ name, scanned, items }) => ({ name, scanned, items: items.length })) }),
  watch: ask => FLWatch.add(Array.isArray(ask.items) ? ask.items.slice(0, 500) : []),
  watched: async () => ({ items: (await FLWatch.all()).filter(w => !w.off).map(({ id, live, price, was, moved, stock, gone, checked }) => ({ id, live: !!live, price, was: was ?? null, moved: moved || 0, stock, gone: !!gone, checked })) }),
  add: ask => FLFinds.add(Array.isArray(ask.items) ? ask.items.slice(0, 200) : []),
  finds: async () => ({ finds: (await FLFinds.all()).map(({ id, uid, row, state, sent, name, price, cost, profit, margin, why, match, ebay, item, options }) => ({ id, uid, row, state, sent: !!sent, name, price, cost, profit, margin, why, level: match?.level, score: match?.score, ebay: short(ebay), item: short(item), options: (options || []).map(o => ({ ...short(o.item), place: o.place, photo: o.photo, share: o.share, close: o.close })) })) }),
  got: ask => change(ids(ask.ids), f => ({ ...f, sent: Date.now() })),
  drop: ask => change(ids(ask.ids), f => ({ ...f, state: 'dropped' })),
};
chrome.runtime.onMessageExternal.addListener((ask, from, answer) => {
  if (new URL(from.url).origin !== 'https://flipledger-seven.vercel.app' || !Object.hasOwn(ASKS, ask?.type)) return;
  Promise.resolve(ASKS[ask.type](ask, from)).then(answer, err => { console.error(err); answer(null); });
  return true;   // the answer comes later
});

// ── The buttons on eBay and Amazon pages (buttons.js) ─────────
// The page is read again for every press: what the page itself says about it is not trusted.
const readTab = async tab => (await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] }))[0]?.result;
const nextTo = (tab, url) => chrome.tabs.create({ url, index: tab.index + 1, windowId: tab.windowId, openerTabId: tab.id });
const dollars = n => (n < 0 ? '-$' : '$') + Math.abs(n).toFixed(2), one = n => (n === 1 ? 'seller' : 'sellers');
/** The Amazon product this eBay search was opened for, if it was. */
async function searchedFor(tab) {
  const { target } = await chrome.storage.local.get('target');
  if (target?.site !== 'amazon') return null;
  const words = u => new URL(u).searchParams.get('_nkw');
  return FLMatch.searches(target).some(s => words(s.url) && words(s.url) === words(tab.url)) ? target : null;
}
async function describe(tab) {
  const { buttons = true } = await chrome.storage.local.get('buttons');
  if (!buttons) return { off: true };
  const page = await readTab(tab), rules = await FLFinds.rules(), total = i => FLMatch.total(i);
  const competitors = { label: 'Competitors', action: 'scanner' };
  if (page?.site === 'amazon' && page.kind === 'item') {
    const cost = total(page.item), price = FLFinds.marked(cost, rules.markup || 60), q = FLFinds.quote(rules, price, cost);
    return { text: q ? [`${rules.markup || 60}% markup: sell for `, dollars(price), ', profit ', dollars(q.profit)] : ['No price on this page'], buttons: [{ label: 'Search on eBay', action: 'other', main: true }, competitors] };
  }
  if (page?.site === 'amazon' && page.kind === 'list') return { text: ['Pick a product to see who sells it on eBay'], buttons: [competitors], marks: page.items.map(i => ({ id: i.id, label: 'Search on eBay', action: 'other' })) };
  if (page?.site === 'ebay' && page.kind === 'list') {
    const target = await searchedFor(tab), names = FLScan.sellersOn(page.items, target && total(target)), have = (await FLScan.all()).map(s => s.name), fresh = names.filter(n => !have.includes(n)).length;
    const marks = page.items.map(i => ({ id: i.id, label: 'Search on Amazon', action: 'other' }));
    if (page.seller) return { text: have.includes(page.seller) ? ['', page.seller, ' is in your competitors'] : ['', page.seller.replace(/^str\//, '')], buttons: [!have.includes(page.seller) && FLScan.valid(page.seller) && { label: 'Add seller', action: 'sellers', main: true }, competitors].filter(Boolean), marks };
    return { text: ['', String(names.length), target && total(target) !== null ? ` ${one(names.length)} above Amazon's ${dollars(total(target))}` : ` ${one(names.length)} on this page`], buttons: [fresh > 0 && { label: `Add ${fresh} ${one(fresh)}`, action: 'sellers', main: true }, { ...competitors, label: `Competitors (${have.length})` }].filter(Boolean), marks };
  }
  if (page?.site === 'ebay' && page.kind === 'item') {
    const seller = page.item.seller, known = (await FLScan.all()).some(s => s.name === seller);
    return { text: [seller ? 'Sold by ' : '', seller.replace(/^str\//, '')], buttons: [{ label: 'Search on Amazon', action: 'other', main: true }, { label: 'Sales history', action: 'history' }, { label: 'To the hunter', action: 'hunt' }, FLScan.valid(seller) && !known && { label: 'Add seller', action: 'sellers' }].filter(Boolean) };
  }
  return { text: [], buttons: [] };
}
const DO = {
  scanner: (ask, tab) => showFinder(tab.windowId, 'scanner'),
  async other(ask, tab) {
    const page = await readTab(tab), item = page.item || page.items?.find(i => i.id === ask.id);
    if (!item) return { said: 'Not found' };
    await chrome.storage.local.set({ target: item });
    let url = FLMatch.searches(item)[0].url;
    if (item.site === 'amazon') url += '&LH_BIN=1&LH_ItemCondition=1000&LH_PrefLoc=1&_ipg=120';
    await nextTo(tab, url);
  },
  async sellers(ask, tab) {
    const page = await readTab(tab), target = page.kind === 'list' && !page.seller ? await searchedFor(tab) : null;
    const { added, total } = await FLScan.add(page.kind === 'item' ? [page.item.seller] : page.seller ? [page.seller] : FLScan.sellersOn(page.items || [], target && FLMatch.total(target)));
    return { said: `${added} added, ${total} in all` };
  },
  async history(ask, tab) { const page = await readTab(tab); if (page.item) await nextTo(tab, FLScan.historyLink(page.item.id)); },
  async hunt(ask, tab) { const page = await readTab(tab), got = await FLFinds.add([page.item]); return { said: got.added ? 'In the hunter' : 'There already' }; },
};
chrome.runtime.onMessage.addListener((m, from, answer) => {
  if (Object.hasOwn(PAGES, m?.show)) { showFinder(m.windowId, m.show); return; }
  if (!from.tab || from.frameId !== 0 || !/^https:\/\/www\.(ebay|amazon)\.com\//.test(from.url || '')) return;
  const work = m?.page ? describe(from.tab) : Object.hasOwn(DO, m?.do) ? DO[m.do](m, from.tab) : null;
  if (!work) return;
  Promise.resolve(work).then(x => answer(x ?? {}), err => { console.error(err); answer(null); });
  return true;
});
