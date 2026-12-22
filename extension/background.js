importScripts('profit-core.js', 'research-core.js', 'clean.js', 'match.js', 'finder.js');

// Opens the panel next to the page when the FlipLedger button is clicked. That click is also what lets
// the panel see the title and link of a page that is not eBay or Amazon.
chrome.action.onClicked.addListener(tab => {
  chrome.sidePanel.open({ windowId: tab.windowId });
  chrome.runtime.sendMessage('clicked').catch(() => {});   // nobody listens yet if the panel was closed: it looks by itself when it opens
});

// FlipLedger asks: for the list of results for one product, for one of those results, or for a photo to compare.
// The manifest lets only that site in. Pages are opened one at a time.
let line = Promise.resolve();
const words = (v, most = 300) => (typeof v === 'string' ? v.slice(0, most) : ''), texts = v => (Array.isArray(v) ? v.slice(0, 12).map(x => words(x, 500)) : []);
const product = p => ({ ...Object.fromEntries(['title', 'brand', 'mpn', 'model', 'image', 'stock'].map(k => [k, words(p?.[k], 500)])), photos: texts(p?.photos), codes: texts(p?.codes), price: p?.price ?? null, shipping: p?.shipping ?? null });
chrome.runtime.onMessageExternal.addListener((ask, from, answer) => {
  if (new URL(from.url).origin !== 'https://flipledger-seven.vercel.app') return;
  if (ask?.type === 'hello') return void answer({ version: chrome.runtime.getManifest().version });
  if (ask?.type === 'photo') { FLFinder.photo(words(ask.url, 500)).catch(() => null).then(answer); return true; }
  const windowId = from.tab?.windowId;
  const job = ask?.type === 'list' ? () => FLFinder.list({ id: /^\d{9,15}$/.test(ask.id) ? ask.id : '', title: words(ask.title), image: words(ask.image, 500) }, windowId)
    : ask?.type === 'open' && /^[A-Z0-9]{10}$/.test(ask.item?.id) ? () => FLFinder.open(product(ask.ebay), { ...product(ask.item), id: ask.item.id, url: 'https://www.amazon.com/dp/' + ask.item.id }, windowId) : null;
  if (!job || windowId === undefined) return;
  line = line.then(job).then(answer).catch(() => answer({ state: 'error', site: '' }));
  return true;   // the answer comes later
});
