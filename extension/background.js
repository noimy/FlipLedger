importScripts('profit-core.js', 'research-core.js', 'match.js', 'finds.js');

// Opens the panel next to the page when the FlipLedger button is clicked. That click is also what lets
// the panel see the title and link of a page that is not eBay or Amazon.
chrome.action.onClicked.addListener(tab => {
  chrome.sidePanel.open({ windowId: tab.windowId });
  chrome.runtime.sendMessage('clicked').catch(() => {});   // nobody listens yet if the panel was closed: it looks by itself when it opens
});

/** Opens the finder page, or shows the one that is open already. */
async function showFinder(windowId) {
  const url = chrome.runtime.getURL('products.html'), there = (await chrome.tabs.query({})).find(t => (t.url || t.pendingUrl) === url);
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
  show: (ask, from) => showFinder(from.tab?.windowId),
  add: ask => FLFinds.add(Array.isArray(ask.items) ? ask.items.slice(0, 200) : []),
  finds: async () => ({ finds: (await FLFinds.all()).map(({ id, uid, row, state, sent, price, cost, profit, margin, why, match, ebay, item, options }) => ({ id, uid, row, state, sent: !!sent, price, cost, profit, margin, why, level: match?.level, score: match?.score, ebay: short(ebay), item: short(item), options: (options || []).map(o => ({ ...short(o.item), place: o.place, photo: o.photo, share: o.share, close: o.close })) })) }),
  got: ask => change(ids(ask.ids), f => ({ ...f, sent: Date.now() })),
  drop: ask => change(ids(ask.ids), f => ({ ...f, state: 'dropped' })),
};
chrome.runtime.onMessageExternal.addListener((ask, from, answer) => {
  if (new URL(from.url).origin !== 'https://flipledger-seven.vercel.app' || !Object.hasOwn(ASKS, ask?.type)) return;
  Promise.resolve(ASKS[ask.type](ask, from)).then(answer, err => { console.error(err); answer(null); });
  return true;   // the answer comes later
});
chrome.runtime.onMessage.addListener((m, from) => { if (m?.show === 'finder') showFinder(m.windowId); });
