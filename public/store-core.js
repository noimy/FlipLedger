/**
 * Rules for the Store tools page: twins among live listings, which Amazon product is behind a listing, what an offer
 * leaves you, and how fast a new account may grow. No page access and no network. Needs FLLister and FLProfit.
 */
(function (root) {
  'use strict';
  const L = root.FLLister, MIN_OFF = 5, MAX_OFF = 60, AUTO_MOST = 5;

  /** One page of eBay's answer to GetMyeBaySelling: { items, pages, total }. */
  function readActive(xml) {
    const list = (String(xml).match(/<ActiveList>[\s\S]*?<\/ActiveList>/) || [''])[0];
    const pick = (s, tag) => (s.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`)) || [])[1] || '';
    const text = s => s.replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => { const c = parseInt(n, x ? 16 : 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    const items = [...list.matchAll(/<Item>([\s\S]*?)<\/Item>/g)].map(([, raw]) => {
      const s = raw.replace(/<Variations>[\s\S]*?<\/Variations>/, ''), price = parseFloat(pick(s, 'CurrentPrice') || pick(s, 'BuyItNowPrice')), left = parseInt(pick(s, 'QuantityAvailable') || pick(s, 'Quantity'), 10);
      return { id: pick(s, 'ItemID'), title: text(pick(s, 'Title')), sku: text(pick(s, 'SKU')), price: price > 0 ? price : null, quantity: Number.isFinite(left) ? left : null, watchers: parseInt(pick(s, 'WatchCount'), 10) || 0, image: text(pick(s, 'GalleryURL')), auction: /^Chinese$/.test(pick(s, 'ListingType')), choices: raw.includes('<Variations>') };
    }).filter(i => /^\d+$/.test(i.id));
    const count = (list.match(/<PaginationResult>[\s\S]*?<\/PaginationResult>/) || [''])[0];
    return { items, pages: parseInt(pick(count, 'TotalNumberOfPages'), 10) || (items.length ? 1 : 0), total: parseInt(pick(count, 'TotalNumberOfEntries'), 10) || items.length };
  }

  /** The Amazon product behind a listing, from the link in FlipLedger or from the SKU, where many sellers keep it. '' if unknown. */
  function asinOf(item, listing) {
    const link = String(listing?.source_url || '').match(/amazon\.[a-z.]+\/(?:.*\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})(?![A-Z0-9])/i);
    return link ? link[1].toUpperCase() : (String(item?.sku || '').toUpperCase().match(/(?:^|[^A-Z0-9])(B0[A-Z0-9]{8})(?![A-Z0-9])/) || [])[1] || '';
  }

  /** Groups of listings that look like the same product, whichever account they are on. */
  function twins(items) {
    const words = items.map(i => new Set(String(i.title).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])), of = items.map((_, n) => n);
    const top = n => { while (of[n] !== n) n = of[n]; return n; };
    for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) {
      if (top(a) === top(b)) continue;
      const [small, big] = words[a].size < words[b].size ? [words[a], words[b]] : [words[b], words[a]];
      let shared = 0; for (const w of small) if (big.has(w)) shared++;
      if (shared >= big.size * 0.5 && L.sameTitle(items[a].title, items[b].title)) of[top(b)] = top(a);
    }
    const groups = new Map();
    items.forEach((i, n) => { const g = top(n); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); });
    return [...groups.values()].filter(g => g.length > 1);
  }

  /** The price with so many percent off, and the profit if the cost is known. */
  function offer(price, percent, cost, shipCost) {
    const off = Math.min(MAX_OFF, Math.max(MIN_OFF, Math.round(+percent) || MIN_OFF)), to = Math.round(price * (100 - off)) / 100;
    return { off, to, profit: cost === null || cost === undefined ? null : root.FLProfit.quote({ price: to, cost, shippingCost: shipCost || 0, salesTaxPct: 8 }).profit };
  }

  /** Warm-up: 1 on the first day of listing, then 2, 4, 8 and so on, never more than the owner's own limit. published: dates of all earlier listings. */
  function warmLimit(published, limit, now = Date.now()) {
    const day = t => new Date(t).toISOString().slice(0, 10), today = day(now);
    return Math.min(limit, 2 ** Math.min(10, new Set(published.filter(Boolean).map(day).filter(d => d < today)).size));
  }

  root.FLStore = { MIN_OFF, MAX_OFF, AUTO_MOST, readActive, asinOf, twins, offer, warmLimit };
})(globalThis);
