/**
 * The finder's list: eBay products, each with the Amazon product it was matched with and what is left after all costs.
 * Kept in this browser, one entry per product, so that the finder page, the panel and FlipLedger never write over each other.
 * Needs FLMatch and FLProfit. The rules work without Chrome, so test/ can run them on their own.
 */
(function (root) {
  'use strict';
  const M = root.FLMatch, P = root.FLProfit;
  /** What counts as worth selling. Percentages and dollars; the owner can change them on the finder page. */
  const RULES = Object.freeze({ profit: 5, margin: 10, sold: 10, low: 15, high: 150, buyTax: 8, tax: 8, ad: 0, ship: 0, markup: 0 });

  // ── Is it worth selling? ───────────────────────────────────
  const cents = n => Math.round(n * 100) / 100;
  /** price: what your buyer pays. store: what Amazon asks, before the sales tax you pay there. */
  function quote(rules, price, store) {
    if (!(price > 0) || !(store > 0)) return null;
    const cost = cents(store * (1 + rules.buyTax / 100)), q = P.quote({ price, cost, shippingCost: rules.ship, adPct: rules.ad, salesTaxPct: rules.tax });
    return { cost, profit: q.profit, margin: q.marginPct, roi: q.roiPct, good: q.profit >= rules.profit && q.marginPct >= rules.margin };
  }
  /** The most Amazon may ask for it. 0: nothing works at this price. */
  const mostToPay = (rules, price) => Math.floor((P.maxCost({ price, shippingCost: rules.ship, adPct: rules.ad, salesTaxPct: rules.tax, minProfit: rules.profit, minMarginPct: rules.margin }) || 0) / (1 + rules.buyTax / 100) * 100) / 100;
  /** What Amazon asks plus your markup, up to the next .99: $12.99 and 80% is $23.99. */
  const marked = (store, markup) => (store > 0 ? cents(Math.ceil(cents(store * (1 + markup / 100) + 0.01)) - 0.01) : null);
  /** Your own price if you set one, or your markup if you use that, otherwise what the eBay listing asks. */
  const priceOf = (f, rules) => (f.own > 0 ? f.own : (rules?.markup > 0 && f.item && marked(M.total(f.item), rules.markup)) || M.total(f.ebay));
  /** Works out the money again, and with it where the product belongs. */
  function settle(f, rules) {
    const price = priceOf(f, rules), q = f.item && quote(rules, price, M.total(f.item));
    if (!q) return f;
    return { ...f, price, cost: q.cost, profit: q.profit, margin: q.margin, roi: q.roi, state: !q.good ? 'thin' : f.sure ? 'good' : 'ask' };
  }

  // ── Does it look like a winner? ────────────────────────────
  const soldCount = s => (parseFloat(String(s || '').replace(/,/g, '')) || 0) * (/K/i.test(s) ? 1e3 : /M/i.test(s) ? 1e6 : 1);
  // Brands that report other sellers or need approval, and things that are one of a kind: no shop has those in a shelf
  const NO_GO = /\b(nike|adidas|jordan|yeezy|apple|iphone|airpods?|samsung|sony|playstation|nintendo|xbox|bose|beats|dyson|lego|disney|pok[eé]mon|barbie|hot wheels|funko|gucci|prada|louis vuitton|chanel|coach|rolex|yeti|stanley|north face|patagonia|lululemon|crocs|ugg|oakley|ray-?ban|harley|snap-on|milwaukee|dewalt|makita)\b/i;
  const ONE_OFF = /\b(vintage|antique|custom|handmade|personali[sz]ed|signed|autograph(?:ed)?|trading card|graded|psa|coin|stamp|oem|genuine|refurbished|for parts|untested|lot of|wholesale lot|gift card|digital|download|supplements?|vitamins?)\b/i;
  const risky = title => NO_GO.test(title) || ONE_OFF.test(title);
  /**
   * { ok, score, why }: sells often, new, at a price that leaves room, and the kind of thing Amazon has.
   * It goes by what an eBay page of results shows. That it can be bought on Amazon is only known after looking.
   */
  function winner(item, rules) {
    const price = M.total(item), sold = soldCount(item.sold), no = why => ({ ok: false, score: 0, why });
    if (price === null) return no('no price');
    if (item.used) return no('not new');
    if (item.loose) return no('not what was searched for');
    if (item.abroad) return no('ships from abroad');
    if (price < rules.low || price > rules.high) return no('price outside your range');
    if (sold < rules.sold) return no('too few sold');
    if (NO_GO.test(item.title)) return no('a brand that is risky to resell');
    if (ONE_OFF.test(item.title)) return no('one of a kind or restricted');
    return { ok: true, why: '', score: Math.round(Math.min(60, Math.log10(sold) * 18) + (item.shipping === 0 ? 15 : 0) + (price >= 20 && price <= 90 ? 25 : 10)) };
  }
  const winners = (items, rules, most = Infinity) => items.map(item => ({ item, w: winner(item, rules) })).filter(x => x.w.ok).sort((a, b) => b.w.score - a.w.score).slice(0, most).map(x => x.item);

  /** An eBay search for new Buy It Now items in your price range from the US. "@name" is a seller. */
  function searchLink(words, rules) {
    const seller = words.match(/^@\s*(\S+)$/), q = new URLSearchParams(seller ? { _ssn: seller[1] } : { _nkw: words });
    for (const [k, v] of Object.entries({ LH_BIN: 1, LH_ItemCondition: 1000, LH_PrefLoc: 1, _udlo: rules.low, _udhi: rules.high, _ipg: 120 })) q.set(k, v);
    return 'https://www.ebay.com/sch/i.html?' + q;
  }

  /**
   * A title of your own, 80 characters at most: the words of the listing that sells, then what Amazon adds to them.
   * No brand names of others are added, and nothing twice.
   */
  function titleFor(ebay, amazon) {
    const seen = new Set(), out = [], brand = new Set(String(amazon?.brand || '').toLowerCase().split(/\s+/).filter(Boolean)), key = w => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/(?<=\p{L}{3})s$/u, '');
    for (const [from, title] of [[ebay, ebay?.title], [amazon, String(amazon?.title || '').split(/[,|(]/).slice(0, 3).join(' ')]]) for (const w of root.FLResearch.cleanPhrase(title || '').split(' ')) {
      const k = key(w);
      if (!k || seen.has(k) || (from === amazon && (brand.has(w.toLowerCase()) || NO_GO.test(w))) || [...out, w].join(' ').length > 80) continue;
      seen.add(k); out.push(/^[a-z]/.test(w) && w.length > 3 ? w[0].toUpperCase() + w.slice(1) : w);
    }
    return out.join(' ');
  }

  // ── Keeping them ───────────────────────────────────────────
  const MOST = 1000, KEY = 'find:', store = () => root.chrome.storage.local;
  const text = (v, most) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : '');
  const dollars = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e6 ? cents(v) : null);
  const photo = v => (/^https:\/\//.test(v) ? text(v, 500) : '');
  /** One product as it is first kept, or null if there is nothing to look for. from may be anything: it can come from a web page. */
  function fresh(from) {
    const id = String(from?.id ?? ''), title = text(from?.title, 300);
    if (!/^\d{9,15}$/.test(id) || !title) return null;
    return {
      id, uid: root.crypto.randomUUID(), at: Date.now(), state: 'new', row: /^[0-9a-f-]{36}$/i.test(from.row) ? from.row : '', own: dollars(from.own) || null,
      ebay: { site: 'ebay', id, url: 'https://www.ebay.com/itm/' + id, title, image: photo(from.image), price: dollars(from.price), shipping: dollars(from.shipping), sold: text(from.sold, 20), seller: text(from.seller, 64) },
    };
  }
  const all = async () => Object.entries(await store().get(null)).filter(([k]) => k.startsWith(KEY)).map(([, f]) => f).sort((a, b) => a.at - b.at);
  const put = f => store().set({ [KEY + f.id]: f });
  const remove = ids => store().remove(ids.map(id => KEY + id));
  /** Adds what isn't there yet. Dropped ones stay dropped. { added, known, full } */
  async function add(list) {
    const have = await all(), ids = new Set(have.map(f => f.id)), out = {}, over = have.length + list.length - MOST;
    // Full: the oldest ones that are finished make room
    const gone = over > 0 ? have.filter(f => f.sent || /dropped|none/.test(f.state)).slice(0, over).map(f => f.id) : [], room = MOST - have.length + gone.length;
    if (gone.length) await remove(gone);
    let known = 0;
    for (const x of list) { const f = fresh(x); if (!f) continue; if (ids.has(f.id)) { known++; continue; } ids.add(f.id); if (Object.keys(out).length < room) out[KEY + f.id] = f; }
    const added = Object.keys(out).length;
    if (added) await store().set(out);
    return { added, known, full: added >= room };
  }
  const rules = async () => { const kept = (await store().get('rules')).rules || {}; return Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, dollars(kept[k]) ?? v])); };

  root.FLFinds = { RULES, KEY, quote, mostToPay, marked, priceOf, settle, soldCount, risky, titleFor, winner, winners, searchLink, fresh, all, put, remove, add, rules };
})(globalThis);
