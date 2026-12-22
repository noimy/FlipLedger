importScripts('profit-core.js', 'research-core.js', 'clean.js', 'match.js', 'finder.js');

// Opens the panel next to the page when the FlipLedger button is clicked. That click is also what lets
// the panel see the title and link of a page that is not eBay or Amazon.
chrome.action.onClicked.addListener(tab => {
  chrome.sidePanel.open({ windowId: tab.windowId });
  chrome.runtime.sendMessage('clicked').catch(() => {});   // nobody listens yet if the panel was closed: it looks by itself when it opens
});

// FlipLedger asks for one product at a time. The manifest lets only that site in, and it gets the result and nothing else.
let line = Promise.resolve();
chrome.runtime.onMessageExternal.addListener((ask, from, answer) => {
  if (new URL(from.url).origin !== 'https://flipledger-seven.vercel.app') return;
  if (ask?.type === 'hello') return void answer({ version: chrome.runtime.getManifest().version });
  if (ask?.type !== 'find' || !from.tab) return;
  const words = v => (typeof v === 'string' ? v.slice(0, 300) : '');
  const item = { id: /^\d{9,15}$/.test(ask.id) ? ask.id : '', title: words(ask.title), image: words(ask.image) };
  line = line.then(() => FLFinder.findListing(item, from.tab.windowId)).then(r => answer(r.item ? { state: r.state, ebay: r.ebay, level: r.match.level, score: r.match.score, reasons: r.match.reasons, item: { id: r.item.id, url: r.item.url, title: r.item.title, image: r.item.image, price: r.item.price, shipping: r.item.shipping } } : r))
    .catch(() => answer({ state: 'error', site: '' }));
  return true;   // the answer comes later
});
