/**
 * Is this the same product? Compares an eBay listing with an Amazon product and says why.
 * No page access and no network in here, so test/ can run it on its own. The panel uses it as FLMatch.
 * Needs FLResearch (research-core.js) for cleaning up titles.
 */
(function (root) {
  'use strict';
  const R = root.FLResearch;

  const UNITS = [
    ['in', 'inches|inch|in(?!\\s*-?\\s*\\d)|"|”|\'\''], ['ft', 'feet|foot|ft'], ['cm', 'cm'], ['mm', 'mm'], ['oz', 'fl\\.? ?oz|ounces?|oz'], ['lb', 'pounds?|lbs?'], ['kg', 'kg'], ['ml', 'ml'],
    ['l', 'liters?|litres?|l'], ['gal', 'gallons?|gal'], ['qt', 'quarts?|qt'], ['gb', 'gb'], ['tb', 'tb'], ['mah', 'mah'], ['w', 'watts?|w'], ['v', 'volts?|v'],
    ['tier', 'tiers?'], ['bin', 'bins?'], ['pair', 'pairs?'], ['step', 'steps?'], ['drawer', 'drawers?'],
  ];
  const COLORS = ['black', 'white', 'gray', 'silver', 'gold', 'red', 'blue', 'navy', 'green', 'yellow', 'orange', 'purple', 'pink', 'brown', 'beige', 'teal', 'clear', 'bronze', 'copper', 'ivory'];
  const norm = s => String(s ?? '').toLowerCase().normalize('NFKC').replace(/\bgrey\b/g, 'gray');
  const key = s => norm(s).replace(/[^\p{L}\p{N}]/gu, '');

  /** Sizes and amounts in a title: { in: [12, 8], pack: [2] } */
  function measures(title) {
    const t = norm(title), out = {};
    const add = (unit, n) => { (out[unit] ??= []).push(+n); };
    for (const [unit, names] of UNITS) for (const m of t.matchAll(new RegExp(`(?<![\\w.])(\\d+(?:\\.\\d+)?)\\s*-?\\s*(?:${names})(?![\\p{L}\\p{N}])`, 'gu'))) add(unit, m[1]);
    for (const m of t.matchAll(/(?<![\w.])(\d{1,4})\s*-?\s*(?:packs?|pk|pcs?|pieces?|count|ct)\b|\b(?:pack|set|lot|box|case)\s+of\s+(\d{1,4})\b/g)) add('pack', m[1] || m[2]);
    return out;
  }
  /** Part numbers such as WH-1000XM5: letters and digits mixed, but not "12in" or "4k". */
  const parts = title => new Set((norm(title).match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu) || []).map(key)
    .filter(w => w.length >= 5 && w.length <= 20 && /\d/.test(w) && /\p{L}/u.test(w) && !/^\d+(?:inch|inches|pack|pcs|pieces|count|ounce|ounces|pounds?|gallons?|watts?|volts?|feet|foot|mah|led|leds|way|modes?|speeds?|years?|x\d+)$/.test(w)));
  const words = title => new Set(R.cleanPhrase(title).length ? norm(title).split(/[^\p{L}\p{N}.]+/u).map(w => w.replace(/^\.+|\.+$/g, '')).filter(w => w.length > 1 || /\d/.test(w))
    .filter(w => !/^(?:an?|and|the|for|with|of|to|by|in|on|your|from|or|new|free|shipping|sale|brand|seller|usa?)$/.test(w)).map(w => (w.length > 3 ? w.replace(/(?<!s)s$/, '') : w)) : []);
  const colors = title => new Set(norm(title).split(/[^a-z]+/).filter(w => COLORS.includes(w)));
  const weight = w => (/\d/.test(w) ? 2 : 1);
  const heft = set => [...set].reduce((n, w) => n + weight(w), 0);
  const both = (a, b) => [...a].filter(x => b.has(x));
  const code = c => String(c).replace(/\D/g, '').replace(/^0+/, '');

  /**
   * a and b: { title, brand, mpn, model, codes }. alike: how far apart the two pictures are (0 to 64), if that is known.
   * photos: how many of a's photos b has too.
   * { level: 'exact' | 'likely' | 'unsure' | 'different', score: 0-100, reasons: [{ good, text }], against: how much says it is another product }
   */
  function compare(a, b, alike = null, photos = 0) {
    const reasons = [], say = (good, text) => reasons.push({ good, text });
    const wa = words(a.title), wb = words(b.title), common = both(wa, wb);
    const share = Math.min(wa.size, wb.size) < 3 ? 0 : heft(common) / Math.min(heft(wa), heft(wb));
    let score = share * 70, against = 0, sameCode = false, samePart = false;
    if (share >= 0.8) say(true, 'The titles say nearly the same'); else if (share >= 0.5) say(true, 'The titles share many words'); else say(false, 'The titles share few words');

    const ca = (a.codes || []).map(code), cb = (b.codes || []).map(code);
    if (ca.length && cb.length) {
      sameCode = ca.some(c => cb.includes(c));
      if (sameCode) say(true, 'Same barcode'); else { against++; say(false, 'The barcodes are different'); }
    }
    const brandA = key(a.brand), brandB = key(b.brand), inTitle = (brand, title) => brand.length > 1 && (` ${norm(title).replace(/[^\p{L}\p{N}]+/gu, ' ')} `).includes(` ${norm(brand).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `);
    let sameBrand = !!brandA && brandA === brandB;
    if (!sameBrand && ((brandA && !brandB && inTitle(a.brand, b.title)) || (brandB && !brandA && inTitle(b.brand, a.title)))) sameBrand = true;
    if (sameBrand) { score += 10; say(true, `Same brand: ${a.brand || b.brand}`); } else if (brandA && brandB) { against++; say(false, `Different brands: ${a.brand} and ${b.brand}`); }

    const own = x => [x.mpn, x.model].map(key).filter(k => k.length >= 4 && /\d/.test(k)), pa = parts(a.title), pb = parts(b.title);
    const everyA = new Set([...own(a), ...pa]), everyB = new Set([...own(b), ...pb]), shared = both(everyA, everyB);
    if (shared.length) { samePart = true; score += 25; say(true, `Same model number: ${shared[0].toUpperCase()}`); }
    else if (pa.size && pb.size) { against++; say(false, 'The model numbers in the titles are different'); }

    const ma = measures(a.title), mb = measures(b.title);
    for (const unit of Object.keys({ ...ma, ...mb })) {
      const x = ma[unit], y = mb[unit], name = unit === 'pack' ? '' : ' ' + unit;
      if (x && y) {
        if (!x.some(n => y.includes(n))) { against++; say(false, unit === 'pack' ? `Different number in the pack: ${x[0]} and ${y[0]}` : `Different size: ${x[0]}${name} and ${y[0]}${name}`); }
      } else if (unit === 'pack' && (x || y)[0] > 1) { against += 0.5; say(false, `Only one of them says it is a pack of ${(x || y)[0]}`); }
    }
    const colorA = colors(a.title), colorB = colors(b.title);
    if (colorA.size && colorB.size && !both(colorA, colorB).length) { against += 0.5; say(false, `Different color: ${[...colorA][0]} and ${[...colorB][0]}`); }

    if (photos > 1) { score += 45; say(true, `${photos} of the same photos`); }
    else if (photos && !(alike <= 8)) { score += 25; say(true, 'One of the same photos'); }
    else if (alike !== null) {
      if (alike <= 8) { score += 35; say(true, 'Same picture'); } else if (alike <= 14) { score += 15; say(true, 'The pictures look alike'); }
    }
    score = Math.max(0, Math.min(100, Math.round(score - against * 25)));
    const level = sameCode && against < 1 ? 'exact' : samePart && sameBrand && !against ? 'exact' : against < 1 && score >= 65 ? 'likely' : score >= 35 ? 'unsure' : 'different';
    return { level, score: level === 'exact' ? Math.max(score, 95) : score, reasons, against, share };
  }

  /** Best match first. pictures: item id → distance to the target's picture. */
  const rank = (target, items, pictures = new Map()) => items.map((item, i) => ({ item, i, match: compare(target, item, pictures.get(item.id) ?? null) }))
    .sort((x, y) => y.match.score - x.match.score || x.i - y.i);

  /** From a ranked list: the best match, or a cheaper one that fits just as well. null when nothing with a price looks like it. */
  function best(ranked) {
    const able = ranked.filter(x => x.match.level !== 'different' && total(x.item) !== null), top = able[0];
    return top ? able.filter(x => x.match.level === top.match.level && x.match.score >= top.match.score - 5).reduce((a, b) => (total(b.item) < total(a.item) ? b : a)) : null;
  }

  /**
   * Is it clearly the same product, so that nobody has to be asked? match: from compare(). photos: how alike they are to the
   * model, 0 to 1. On real listing photos lookalikes scored 0.5 to 0.8 and the same photo 0.94 and up. A photo alone is not
   * enough: sellers use one photo for several sizes and packs, so nothing may speak against it.
   */
  function same(match, photos) {
    if (match.level === 'exact') return true;
    const top = Math.max(0, ...photos), twins = photos.filter(p => p >= 0.94).length;
    return !match.against && (twins > 1 || (top >= 0.94 && match.share >= 0.35) || (top >= 0.88 && match.share >= 0.65));
  }
  /** For sorting what a person chooses from: photos first, then words, and Amazon's own order. From about 0 to 1.15. */
  const CLOSE = 0.45;
  function closeness(match, photos, place) {
    const words = match.share || 0, first = Math.max(0, 8 - place) / 8 * 0.15;
    return Math.max(0, (photos.length ? Math.max(...photos) * 0.6 + words * 0.4 : words) + first - (match.against || 0) * 0.1);
  }

  const LABEL = { exact: 'Exact match', likely: 'Likely match', unsure: 'Not sure', different: 'Probably something else' };

  /** What to look for on the other site: by name, and by barcode or model number if the page has one. */
  function searches(item) {
    const on = item.site === 'ebay' ? R.amazonLink : phrase => 'https://www.ebay.com/sch/i.html?_nkw=' + encodeURIComponent(phrase);
    // To Amazon the whole name goes, as if you had copied it: Amazon sorts out itself which words count
    const whole = String(item.title ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}\s.,'"&+%/()-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200), byName = item.site === 'ebay' ? whole : R.cleanPhrase(item.title);
    const part = item.mpn || (/\d/.test(item.model || '') ? item.model : ''), out = [{ by: 'name', url: on(byName || item.title.slice(0, 80)) }];
    if (item.codes?.length) out.push({ by: 'barcode', url: on(item.codes[0]) });
    if (part) out.push({ by: 'model number', url: on(`${item.brand || ''} ${part}`.trim()) });
    return out;
  }
  /** The first words only, for when the whole title finds nothing: sellers fill titles with words nobody else uses. '' if it is short already. */
  function shortSearch(item) {
    const all = R.cleanPhrase(item.title).split(' ');
    return all.length > 6 ? R.amazonLink(all.slice(0, 5).join(' ')) : '';
  }
  /** seller: a username, or "str/<shop>". Sold items can only be looked up by username: '' for a shop. */
  function sellerLink(seller, sold) {
    if (/^str\//.test(seller)) return sold ? '' : 'https://www.ebay.com/str/' + encodeURIComponent(seller.slice(4));
    return 'https://www.ebay.com/sch/i.html?_ssn=' + encodeURIComponent(seller) + (sold ? '&LH_Sold=1&LH_Complete=1' : '');
  }

  /** What the buyer pays, or what it costs to buy: price and shipping. Shipping that isn't shown counts as 0. */
  const total = item => (item.price === null || item.price === undefined ? null : Math.round((item.price + (item.shipping || 0)) * 100) / 100);

  /**
   * What a page of sold results says about demand. today: 2026-12-21. null when nothing on it can be counted.
   * One listing counts once, however many it sold, and results that match fewer words are left out.
   */
  function demand(items, today) {
    const sold = items.filter(i => i.soldOn && total(i) !== null), rows = sold.filter(i => !i.loose);
    if (!rows.length) return null;
    const prices = rows.map(total).sort((a, b) => a - b), at = f => prices[Math.round((prices.length - 1) * f)];
    const recent = rows.filter(i => (Date.parse(today) - Date.parse(i.soldOn)) / 864e5 <= 30).length;
    return { count: rows.length, recent, sellers: new Set(rows.map(i => i.seller).filter(Boolean)).size, low: at(0.25), middle: at(0.5), high: at(0.75), left: sold.length - rows.length };
  }

  /** A spreadsheet runs cells that start with = + - @ as formulas, so those get a ' in front. */
  const cell = v => { let s = String(v ?? '').replace(/[\r\n\t]+/g, ' '); if (typeof v !== 'number' && /^\s*[=+\-@]/.test(s)) s = "'" + s; return /[",;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = rows => '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
  /** The columns the Research page in FlipLedger reads. */
  const listCsv = items => csv([['Title', 'Price', 'Shipping', 'Image', 'Link', 'Seller', 'Sold'], ...items.map(i => [i.title, i.price ?? '', i.shipping ?? '', i.image, i.url, i.seller || '', i.sold || ''])]);
  const foundCsv = found => csv([['Title', 'Match', 'Cost', 'Your price', 'Shipping you pay', 'Profit', 'eBay link', 'Buy link', 'Saved'], ...found.map(f => [f.ebay?.title || f.amazon?.title || '', f.confidence, f.cost ?? '', f.price ?? '', f.shipping ?? '', f.profit ?? '', f.ebay?.url || '', f.amazon?.url || '', f.at])]);

  root.FLMatch = { LABEL, measures, compare, rank, best, same, closeness, CLOSE, searches, shortSearch, sellerLink, total, demand, csv, listCsv, foundCsv };
})(globalThis);
