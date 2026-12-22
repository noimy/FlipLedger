/**
 * The tracker's list: Amazon products behind what you sell, with the price and stock of each time it looked.
 * One entry per product, kept in this browser. Needs FLMatch and FLFinds. The rules work without Chrome, so test/ can run them.
 */
(function (root) {
  'use strict';
  const M = root.FLMatch, F = root.FLFinds, KEY = 'watch:', MOST = 1000, LOG = 60, AGAIN = 20 * 3600e3;
  const store = () => root.chrome.storage.local;
  const text = (v, most) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');
  const dollars = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e6 ? Math.round(v * 100) / 100 : null);
  const idOf = v => { const m = String(v ?? '').toUpperCase().match(/^[A-Z0-9]{10}$/); return m ? m[0] : ''; };

  /** 'in', 'out', or '' when the page doesn't say. Unknown is never taken for sold out. */
  const stockOf = item => (/unavailable|out of stock/i.test(item?.stock || '') ? 'out' : M.total(item) !== null || /in stock|left in stock/i.test(item?.stock || '') ? 'in' : '');
  /** What a look at the page adds. item: what the page said, or null when Amazon no longer shows this product. */
  function record(w, item, now = Date.now()) {
    const stock = item ? stockOf(item) : '', price = item && stock !== 'out' ? M.total(item) : null, next = { ...w, checked: now, stock, gone: !item };
    if (price !== null) { if (w.price && Math.abs(price - w.price) >= 0.01) Object.assign(next, { was: w.price, moved: now }); next.price = price; }
    if (stock !== w.stock && w.checked) next.moved = now;
    if (item?.image && !w.image) next.image = item.image;
    next.log = [...(w.log || []), { at: now, price, stock }].slice(-LOG);
    return next;
  }
  /** Where it stands: 'new', 'gone', 'out', 'unknown', 'thin' (no longer your minimum profit) or 'ok', with the money at today's price. */
  function judge(w, rules) {
    const q = w.sell && w.price ? F.quote(rules, w.sell, w.price) : null;
    return { q, state: !w.checked ? 'new' : w.gone ? 'gone' : w.stock === 'out' ? 'out' : w.stock === '' ? 'unknown' : q && !q.good ? 'thin' : 'ok' };
  }
  const due = (list, now = Date.now()) => list.filter(w => !w.off && now - (w.checked || 0) > AGAIN).sort((a, b) => !!b.live - !!a.live || (a.checked || 0) - (b.checked || 0));

  const all = async () => Object.entries(await store().get(null)).filter(([k]) => k.startsWith(KEY)).map(([, w]) => w).sort((a, b) => a.at - b.at);
  const put = w => store().set({ [KEY + w.id]: w });
  /** Adds products, or renews what you ask for the ones that are there. What you took off stays off. list can come from a web page. */
  async function add(list) {
    const have = new Map((await all()).map(w => [w.id, w])), out = {};
    let added = 0;
    for (const x of list) {
      const id = idOf(x?.id), title = text(x?.title, 300), old = out[KEY + id] || have.get(id), sell = dollars(x?.sell);
      if (!id) continue;
      if (old) { const next = { ...old, sell: sell ?? old.sell, live: typeof x.live === 'boolean' ? x.live : old.live }; if (next.sell !== old.sell || next.live !== old.live) out[KEY + id] = next; continue; }
      if (!title) continue;
      if (have.size + added >= MOST) break;
      out[KEY + id] = { id, title, image: /^https:\/\//.test(x.image) ? text(x.image, 500) : '', sell, live: x.live === true, at: Date.now() + added, checked: 0, price: null, stock: '', log: [] };
      added++;
    }
    if (Object.keys(out).length) await store().set(out);
    return { added };
  }
  root.FLWatch = { KEY, idOf, stockOf, record, judge, due, all, put, add };
})(globalThis);
