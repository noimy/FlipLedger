/**
 * Competitors: eBay sellers to look at, and what each of them sold. One entry per seller, kept in this browser.
 * Needs FLMatch and FLFinds. The rules work without Chrome, so test/ can run them on their own.
 */
(function (root) {
  'use strict';
  const M = root.FLMatch, F = root.FLFinds, KEY = 'seller:', MOST = 1000, DAY = 864e5;
  const store = () => root.chrome.storage.local;
  /** A username. Not "str/<shop>": what a shop sold can't be looked up by the shop's name. */
  const valid = name => typeof name === 'string' && /^[\w.-]{2,64}$/.test(name);

  /**
   * Who sells it on a page of eBay results, each once. store: what Amazon asks for it, if that is known. Then only sellers who
   * ask at least a tenth more count: those are the ones who may buy it there and sell it on.
   */
  function sellersOn(items, store = null) {
    const names = new Set();
    for (const i of items) {
      const price = M.total(i);
      if (!valid(i.seller) || i.loose || i.used || i.abroad || price === null || (store > 0 && price < store * 1.1)) continue;
      names.add(i.seller);
    }
    return [...names];
  }
  /** Everything new that a seller sold, the latest first. */
  const soldLink = name => 'https://www.ebay.com/sch/i.html?' + new URLSearchParams({ _ssn: name, LH_Sold: 1, LH_Complete: 1, LH_BIN: 1, LH_ItemCondition: 1000, _sop: 13, _ipg: 240 });
  const historyLink = id => 'https://www.ebay.com/bin/purchaseHistory?item=' + id;
  const age = (day, today) => (Date.parse(today) - Date.parse(day)) / DAY;
  /** What is worth keeping of a page of sold items. */
  const kept = (items, days, today) => items.filter(i => i.soldOn && !i.loose && M.total(i) !== null && age(i.soldOn, today) <= days)
    .map(({ id, title, image, price, shipping, soldOn }) => ({ id, title, image, price, shipping, soldOn }));
  /** How many were bought in the last 30 days. sales: [{ day, n }] */
  const recent = (sales, today) => sales.filter(s => age(s.day, today) <= 30).reduce((n, s) => n + s.n, 0);

  /** Everything eBay's history of it shows. */
  const ever = sales => sales.reduce((n, s) => n + s.n, 0);

  /**
   * One list out of what all sellers sold. The same thing from several sellers is one line, with how many of them sold it:
   * copied titles are how one of them follows the other. show: { count, low, high, words, brands, sort }
   */
  function together(sellers, show = {}) {
    const lines = new Map(), byId = new Map();
    for (const s of sellers) for (const i of s.items || []) {
      const key = byId.get(i.id) || i.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(), l = lines.get(key);
      byId.set(i.id, key);
      if (!l) { lines.set(key, { ...i, seller: s.name, sellers: [s.name] }); continue; }
      if (!l.sellers.includes(s.name)) l.sellers.push(s.name);
      const best = (i.count ?? -1) > (l.count ?? -1) || ((i.count ?? -1) === (l.count ?? -1) && i.soldOn > l.soldOn);
      if (best) Object.assign(l, i, { seller: s.name });
    }
    const words = String(show.words || '').toLowerCase().split(/\s+/).filter(Boolean);
    const fits = [...lines.values()].filter(l => {
      const price = M.total(l), title = l.title.toLowerCase();
      return price >= (show.low || 0) && price <= (show.high || Infinity) && words.every(w => title.includes(w)) && !(show.brands && F.risky(l.title));
    });
    const sold = l => l.count ?? 1, enough = l => sold(l) >= (show.count || 1);
    const order = { ever: (a, b) => (b.ever ?? sold(b)) - (a.ever ?? sold(a)), sold: (a, b) => sold(b) - sold(a) || b.sellers.length - a.sellers.length || (a.soldOn < b.soldOn ? 1 : -1), sellers: (a, b) => b.sellers.length - a.sellers.length || sold(b) - sold(a), day: (a, b) => (a.soldOn < b.soldOn ? 1 : a.soldOn > b.soldOn ? -1 : 0), price: (a, b) => M.total(b) - M.total(a) }[show.sort] || (() => 0);
    return { all: lines.size, uncounted: fits.filter(l => l.count === undefined), lines: fits.filter(enough).sort(order) };
  }

  // ── Keeping them ───────────────────────────────────────────
  const all = async () => Object.entries(await store().get(null)).filter(([k]) => k.startsWith(KEY)).map(([, s]) => s).sort((a, b) => a.at - b.at);
  const put = s => store().set({ [KEY + s.name]: s });
  const remove = names => store().remove(names.map(n => KEY + n));
  /** { added, total } */
  async function add(names) {
    const have = new Set((await all()).map(s => s.name)), out = {};
    for (const name of names) if (valid(name) && !have.has(name) && have.size < MOST) { have.add(name); out[KEY + name] = { name, at: Date.now() + Object.keys(out).length, scanned: 0, items: [] }; }
    const added = Object.keys(out).length;
    if (added) await store().set(out);
    return { added, total: have.size };
  }
  /** Writes how many were sold to every seller who has the item. */
  let turn = Promise.resolve();   // one after the other: two products of one seller can be counted at the same time
  const setCount = (id, count, ever) => (turn = turn.catch(() => {}).then(async () => { for (const s of await all()) if (s.items.some(i => i.id === id)) await put({ ...s, items: s.items.map(i => (i.id === id ? { ...i, count, ...(ever === undefined ? {} : { ever }) } : i)) }); }));

  root.FLScan = { KEY, valid, sellersOn, soldLink, historyLink, kept, recent, ever, together, all, put, remove, add, setCount };
})(globalThis);
