// Logic for the research page. No page elements and no network in here, so it can be tested on its own.
// extension/research-core.js must stay an exact copy of this file (a test checks it).
(function () {
  'use strict';

  // eBay's US top-level categories.
  const CATEGORIES = {
    20081: 'Antiques', 550: 'Art', 2984: 'Baby', 267: 'Books & Magazines', 12576: 'Business & Industrial', 625: 'Cameras & Photo',
    15032: 'Cell Phones & Accessories', 11450: 'Clothing, Shoes & Accessories', 11116: 'Coins & Paper Money', 1: 'Collectibles',
    58058: 'Computers/Tablets & Networking', 293: 'Consumer Electronics', 14339: 'Crafts', 237: 'Dolls & Bears', 6000: 'eBay Motors',
    45100: 'Entertainment Memorabilia', 99: 'Everything Else', 172008: 'Gift Cards & Coupons', 26395: 'Health & Beauty', 11700: 'Home & Garden',
    281: 'Jewelry & Watches', 11232: 'Movies & TV', 11233: 'Music', 619: 'Musical Instruments & Gear', 1281: 'Pet Supplies',
    870: 'Pottery & Glass', 10542: 'Real Estate', 316: 'Specialty Services', 888: 'Sporting Goods', 64482: 'Sports Mem, Cards & Fan Shop',
    260: 'Stamps', 1305: 'Tickets & Experiences', 220: 'Toys & Hobbies', 3252: 'Travel', 1249: 'Video Games & Consoles',
  };
  const CONFIDENCE = ['exact', 'likely', 'unsure'];
  // eBay's API License Agreement (developer.ebay.com/join/api-license-agreement) asks for written permission before its data
  // is used to suggest prices, or to say something about a particular seller. So live eBay results are shown, but only
  // prices you type or import are calculated with. Turn these on only after eBay has said yes in writing.
  const EBAY_ALLOWS = { suggestPrices: false, scoreSellers: false };
  const MAX_PRICE = 1e6;

  const cents = n => Math.round(n * 100) / 100;
  const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  // Titles from outside. The page escapes them as well; this only keeps leftovers of a web page out of the name.
  const plainTitle = v => text(String(v ?? '').slice(0, 5000).replace(/<(script|style)\b[^>]*>[\s\S]*?(<\/\1>|$)/gi, ' ').replace(/<\/?[a-z!][^>]*(>|$)/gi, ' '), 300);

  /** "$1,299.00", "12,99", "Free", "10 to 20" (the lower one). null if there is no usable amount. */
  function money(v) {
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= MAX_PRICE ? cents(v) : null;
    if (typeof v !== 'string') return null;
    const s = v.slice(0, 60).trim();
    if (/^free\b/i.test(s)) return 0;
    const m = s.match(/^[^\d.,-]*(\d[\d.,]*|[.,]\d+)/);   // a minus sign before the number means no match
    if (!m) return null;
    let n = m[1].replace(/[.,]+$/, '');
    if (/^\d+(\.\d{3})*,\d{1,2}$/.test(n)) n = n.replace(/\./g, '').replace(',', '.');
    return money(Number(n.replace(/,/g, '')));
  }

  // ── Links ──────────────────────────────────────────────────

  /** The link itself if it is a plain http(s) web address, otherwise ''. */
  function safeUrl(v) {
    const s = typeof v === 'string' ? v.trim().replace(/'/g, '%27') : '';
    return s.length <= 2000 && /^https?:\/\/([a-z0-9-]+\.)+[a-z0-9-]{2,}(:\d{1,5})?([/?#][^\s<>"`\\]*)?$/i.test(s) ? s : '';
  }
  /** Goes by the link, never by what someone says it is. Same rule as in the database (research_items_amazon_marked). */
  function sourceOf(url) {
    if (/^https?:\/\/([a-z0-9-]+\.)*(amazon\.[a-z.]+|amzn\.(to|com|eu|asia)|a\.co)(:\d+)?([/?#]|$)/i.test(url || '')) return 'amazon';
    if (/^https?:\/\/([a-z0-9-]+\.)*ebay\.[a-z.]+(:\d+)?([/?#]|$)/i.test(url || '')) return 'ebay';
    return 'other';
  }
  const ebayItemId = url => (sourceOf(url) === 'ebay' && String(url).match(/\/itm\/(?:[^/?#]+\/)?(\d{9,15})(?=[/?#]|$)/) || [])[1] || '';

  const amazonLink = phrase => 'https://www.amazon.com/s?k=' + encodeURIComponent(phrase);
  const soldLink = phrase => 'https://www.ebay.com/sh/research?marketplace=EBAY-US&tabName=SOLD&keywords=' + encodeURIComponent(phrase);
  const supplierLink = (template, phrase) => safeUrl(String(template).split('{q}').join(encodeURIComponent(phrase)));

  /** A supplier's search link. {q} may only come after the site's name, so a phrase can never change which site opens. */
  function readSupplier(name, template) {
    const n = text(name, 41), t = String(template ?? '').trim();
    if (!n) return { error: 'Give the supplier a name.' };
    if (n.length > 40) return { error: 'Use a name of 40 characters or fewer.' };
    if (!/^https?:\/\//i.test(t)) return { error: 'The link has to start with https:// or http://' };
    if (!t.includes('{q}')) return { error: 'Put {q} in the link where the search words go, for example https://supplier.example/search?q={q}' };
    if (t.length > 500 || !/^https?:\/\/[a-z0-9.-]+(:\d+)?[/?]/i.test(t) || !supplierLink(t, 'test')) return { error: 'That link does not work. Search for something on the supplier\'s site, copy the address, and replace the search words with {q}.' };
    return { name: n, url_template: t };
  }

  /** What was typed as the seller: a username, or a link to their profile. */
  function readSeller(v) {
    const s = String(v ?? '').trim().slice(0, 2000);
    const link = s.match(/\/usr\/([^/?#\s]+)/) || s.match(/[?&]_s(?:sn|asl)=([^&#\s]+)/);
    let name = link ? link[1] : s;
    if (link) { try { name = decodeURIComponent(name); } catch { /* leave as it is */ } }
    return name.replace(/^@/, '');
  }
  /** An eBay category number from its number, its link, or the name of a top-level category. '' if it is none of these. */
  function categoryId(v) {
    const s = String(v ?? '').trim();
    if (/^\d{1,10}$/.test(s)) return s;
    const link = s.match(/[?&]_sacat=(\d{1,10})/) || s.match(/ebay\.[a-z.]+\/b\/[^?#]*?\/(\d{1,10})(?=[/?#]|$)/i);
    if (link) return link[1];
    return Object.keys(CATEGORIES).find(id => CATEGORIES[id].toLowerCase() === s.toLowerCase()) || '';
  }

  // ── Search phrase ──────────────────────────────────────────

  const SIZE = '(?:\\d{0,2}x{1,4}[sl]|xx?s|[sml]|small|medium|large)';
  const FILLER = [
    /\bnew\s+(?:with|without|in|w)\s*\/?\s*(?:tags?|box|package|packaging|case)\b/gi, /\bfactory\s+sealed\b/gi,
    // "new" on its own says nothing, but it is part of these names
    /\b(?:brand[\s-]*)?new\b(?!\s+(?:balance|era|york|yorker|jersey|england|orleans|zealand|mexico|hampshire|holland|world|order|super|nintendo\s+[23]ds|testament|wave|age|kids|found|glory|line|directions|vegas)\b)/gi,
    /\b(?:nwt|nwot|nwob|nib|nwb|bnib|bnwt|nos|oem\s+quality)\b/gi,
    /\b(?:(?:fast|quick|super)\s*(?:&|and|\+)?\s*)?free\s+(?:(?:fast|priority|expedited|standard|economy|us|usa|first|class|\d|day)[\s-]+){0,3}(?:shipping|ship|shipment|delivery|postage|returns?|gifts?)\b/gi,
    /\b(?:fast|quick|same[- ]day|next[- ]day|\d[- ]day)\s+(?:shipping|ship|shipment|delivery|dispatch|handling)\b/gi,
    /\bships?\s+(?:fast|free|today|now|same\s+day|from\s+(?:the\s+)?usa?)\b/gi,
    /\b(?:us|usa|uk|american)\s+(?:seller|stock|ship(?:per|ping)?|warehouse)\b/gi,
    /\b(?:best|great|low|lowest|good)\s+(?:price|deal|offer|value|quality)\b/gi,
    /\b(?:high|top|premium|superior)\s+quality\b/gi,
    /\b(?:hot|clearance|on|for|big|flash)\s+sale\b/gi,
    /\b(?:(?:100\s*%\s*)?(?:genuine|authentic|original)|must\s+(?:see|have)|read\s+desc(?:ription)?|in\s+hand|in\s+stock|limited\s+time|you\s+pick|choose\s+(?:your\s+)?(?:size|color|colour|style)s?|perfect\s+gift|great\s+gift|gift\s+idea)\b/gi,
    /\bl@@k\b/gi, /\bsale\s*!/gi, /\b(?:LOOK|WOW|SALE|READ|RARE|HTF)\b/g,
    // Clothing and shoe sizes. Measurements such as 12x16, 55" or "size 10 mm" describe the product and stay.
    new RegExp(`\\bsizes?\\s*:?\\s*${SIZE}(?:\\s*(?:-|/|to|,)\\s*${SIZE})*(?![\\w'])`, 'gi'),
    /\b(?:us\s+)?sizes?\s*:?\s*(?:us\s*)?\d{1,2}(?:\.5|\s+[1357]\/[248])?(?:\s*(?:-|to)\s*\d{1,2}(?:\.5)?)?(?:\s+us\b)?(?![\w.])(?!\s*(?:x|×|"|in\b|inch|ft\b|cm\b|mm\b|gal|oz|lb))/gi,
    /(?<![\w'])(?:XX?S|S|M|L|\d?X{1,4}L)(?:\s*[-\/,\s]\s*(?:XX?S|S|M|L|\d?X{1,4}L))+(?![\w'])/g,
    /\b(?:all|multi(?:ple)?|various|assorted|many)\s+(?:sizes?|colou?rs?|styles?)\b/gi,
  ];
  const SMALL_WORDS = new Set(['a', 'an', 'and', 'the', 'for', 'with', 'w', 'of', 'to', 'by', 'in', 'on', 'your', 'from', 'or', '&', '+']);

  /** A short search phrase from a listing title. A starting point: the owner can change it. */
  function cleanPhrase(title) {
    let s = plainTitle(title).replace(/[™®©℠]/g, ' ').normalize('NFKC');   // also turns "fancy" letters into plain ones
    for (const re of FILLER) s = s.replace(re, ' ');
    s = s.replace(/[^\p{L}\p{N}\s.'"&+%/-]/gu, ' ');                        // emojis, stars, brackets
    const words = [];
    for (let w of s.split(/\s+/)) {
      w = w.replace(/^[^\p{L}\p{N}.&+]+|[^\p{L}\p{N}"+%&]+$/gu, '').replace(/^\.+(?!\d)/, '').replace(/^"+|(?<!\d)"+$/g, '');
      if (!w || (SMALL_WORDS.has(w.toLowerCase()) && w !== 'A' && !(w === 'in' && /\d$/.test(words[words.length - 1])))) continue;   // "Vitamin A", "5 in"
      const again = words.findIndex(x => x.toLowerCase() === w.toLowerCase());
      if (again >= 0 && again !== words.length - 1 && !/^(\d|new$)/i.test(w)) continue;
      words.push(w);
      if (words.length === 10) break;
    }
    while (words.join(' ').length > 100) words.pop();                       // eBay reads 100 characters at most
    return words.join(' ');
  }
  const wordsOf = s => new Set(cleanPhrase(s).toLowerCase().split(' ').filter(Boolean));
  /** How much of the phrase is in this title: 0 to 1. */
  function alike(phrase, title) {
    const want = [...wordsOf(phrase)], have = wordsOf(title);
    return want.length ? want.filter(w => have.has(w)).length / want.length : 0;
  }

  // ── Dropshipper score ──────────────────────────────────────

  const NEEDED = 10;   // listings that show a fact before anything is concluded from it
  const topCategory = i => {
    const known = (i.categories || []).find(c => CATEGORIES[c.id]);
    if (known) return CATEGORIES[known.id];
    const c = String(i.category || ''), first = c.split(/\s*[>›|:]\s*/)[0];
    return first !== c || Object.values(CATEGORIES).includes(c) ? first : '';
  };

  /**
   * How many signs of dropshipping a shop's listings show, 0 to 100. A guess from public listings, not a fact about the shop.
   * { enough:false, why } when there is too little to go on, otherwise { enough:true, score, label, reasons:[{points, text}], unknown:[…] }
   */
  function score({ items = [], total = 0 } = {}) {
    if (items.length < NEEDED) return { enough: false, message: 'Not enough listings to judge', why: `There ${items.length === 1 ? 'is 1 listing' : `are ${items.length} listings`} here. It takes at least ${NEEDED}.` };
    const reasons = [], unknown = [];
    let possible = 0;
    const check = (missing, max, seen, judge) => {
      if (seen.length < NEEDED) return missing && unknown.push(missing);
      possible += max;
      const [points, why] = judge(seen) || [];
      if (points) reasons.push({ points, max, text: why });
    };
    const step = (n, ...steps) => (steps.find(([from]) => n >= from) || [0, 0])[1];
    const tally = list => [...list.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);
    const pct = (a, b) => Math.round(a / b * 100) + '%';

    const withTop = items.filter(topCategory), named = items.filter(i => i.category);
    if (withTop.length >= NEEDED) check('categories', 25, withTop, seen => {
      const kinds = tally(seen.map(topCategory));
      return [step(kinds.length, [8, 25], [5, 20], [3, 10]), `Sells in ${kinds.length} different main categories, such as ${kinds.slice(0, 3).map(k => k[0]).join(', ')}.`];
    });
    // Only the name of the narrowest category is known: several of those can belong together, so it takes more of them.
    else check('categories', 25, named, seen => { const n = tally(seen.map(i => i.category)).length; return [step(n, [20, 20], [10, 10]), `The listings are in ${n} different categories.`]; });

    check('delivery dates', 25, items.filter(i => i.country === 'US' && Number.isFinite(i.deliveryDays)), seen => {
      const slow = seen.filter(i => i.deliveryDays > 12).length;
      return [step(slow / seen.length, [.6, 25], [.3, 15]), `${slow} of ${seen.length} listings say the item is in the US but may take more than 12 days to arrive.`];
    });
    check('item locations', 10, items.filter(i => i.place), seen => {
      const n = tally(seen.map(i => i.place)).length;
      return [step(n, [6, 10], [3, 5]), `Items ship from ${n} different areas.`];
    });
    check('', 10, named, seen => {
      const by = new Map();
      for (const i of seen) {
        const w = (cleanPhrase(i.title).split(' ')[0] || '').toLowerCase();
        if (!/^\p{L}[\p{L}\p{N}&'-]{2,}$/u.test(w)) continue;
        const b = by.get(w) || by.set(w, { n: 0, cats: new Set() }).get(w);
        b.n++; b.cats.add(topCategory(i) || i.category);
      }
      const hits = [...by].filter(([, b]) => b.n >= 4 && b.cats.size >= 3).sort((a, b) => b[1].n - a[1].n);
      return hits.length ? [10, `The same brand name starts the titles of very different products: ${hits.slice(0, 2).map(([w, b]) => `"${w}" on ${b.n} listings in ${b.cats.size} categories`).join(', ')}.`] : null;
    });
    check('titles', 10, items.slice(0, 300), seen => {
      const sets = seen.map(i => wordsOf(i.title)), twin = new Set();
      for (let a = 0; a < sets.length; a++) for (let b = a + 1; b < sets.length; b++) {
        if (sets[a].size < 4 || sets[b].size < 4) continue;
        let same = 0; for (const w of sets[a]) if (sets[b].has(w)) same++;
        if (same / (sets[a].size + sets[b].size - same) >= .7) { twin.add(a); twin.add(b); }
      }
      return [step(twin.size / seen.length, [.4, 10], [.2, 5]), `${twin.size} of ${seen.length} titles are nearly the same as another one.`];
    });
    check('prices', 10, items.filter(i => i.price > 0), seen => {
      const [end, n] = tally(seen.map(i => Math.round(i.price * 100) % 100))[0], usual = [99, 95, 0].includes(end);   // lots of ordinary shops use .99
      return [usual ? step(n / seen.length, [.8, 5]) : step(n / seen.length, [.4, 10]), `${pct(n, seen.length)} of the prices end in .${String(end).padStart(2, '0')}.`];
    });
    const count = Math.max(total, items.length);
    check('listing count', 10, items, () => [step(count, [2000, 10], [500, 5]), `${count.toLocaleString('en-US')} active listings match this search.`]);

    // A low number because the facts are missing would look like an all-clear.
    if (possible < 50) return { enough: false, message: 'Not enough listings to judge', why: `This list does not show ${unknown.join(', ')}, so a score would mean little.` };
    const sum = Math.min(100, reasons.reduce((a, r) => a + r.points, 0));
    return { enough: true, score: sum, label: sum >= 60 ? 'Many signs' : sum >= 30 ? 'Some signs' : 'Few signs', reasons: reasons.sort((a, b) => b.points - a.points), unknown, checked: items.length };
  }

  // ── CSV ────────────────────────────────────────────────────

  const COLUMNS = {
    title: ['title', 'itemtitle', 'listingtitle', 'producttitle', 'productname', 'itemname', 'name', 'product', 'item'],
    price: ['price', 'currentprice', 'itemprice', 'buyitnowprice', 'listingprice', 'saleprice', 'startprice'],
    shipping: ['shipping', 'shippingcost', 'shippingprice', 'shippingfee', 'postage', 'deliverycost'],
    category: ['category', 'categorypath', 'categoryname', 'itemcategory', 'primarycategory', 'ebaycategory1name'],
    image: ['image', 'imageurl', 'imagelink', 'picture', 'pictureurl', 'photo', 'img', 'galleryurl', 'mainimage'],
    url: ['url', 'link', 'itemurl', 'listingurl', 'producturl', 'itemlink', 'listinglink', 'viewitemurl', 'href'],
    seller: ['seller', 'sellername', 'sellerusername', 'sellerid', 'username', 'store', 'shop'],
    quantity: ['quantity', 'qty', 'availablequantity', 'quantityavailable', 'stock', 'available'],
    id: ['itemnumber', 'itemid', 'ebayitemid', 'ebayitemnumber', 'listingid'],
  };
  const MAX_ROWS = 5000;

  /** Rows of a CSV file: [{ line, cells }]. Handles quotes, commas and line breaks inside quotes, and ; or tab instead of commas. */
  function parseCsv(input) {
    const s = String(input ?? '').replace(/^\ufeff/, '');
    let quoted = false; const seen = { ',': 0, ';': 0, '\t': 0 };
    for (const c of s) { if (c === '"') quoted = !quoted; else if (!quoted && c === '\n') break; else if (!quoted && c in seen) seen[c]++; }
    const sep = Object.keys(seen).sort((a, b) => seen[b] - seen[a])[0];

    const rows = []; let cells = [], cell = '', line = 1, start = 1; quoted = false;
    const endCell = () => { cells.push(cell); cell = ''; };
    const endRow = () => { endCell(); rows.push({ line: start, cells }); cells = []; };
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '\n' || (c === '\r' && s[i + 1] !== '\n')) line++;
      if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
      else if (c === sep) endCell();
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') { i++; line++; } endRow(); start = line; }
      else cell += c;
    }
    if (cell || cells.length) endRow();
    return { rows, unclosed: quoted };
  }

  /** Listings from a CSV file: { items, read, skipped:[{line, why}], notes:[…], error } */
  function readCsv(input) {
    const { rows, unclosed } = parseCsv(input);
    const filled = rows.filter(r => r.cells.some(c => c.trim())), head = filled.shift();
    const out = { items: [], read: 0, skipped: [], notes: [], error: '' };
    if (!head) return { ...out, error: 'That file is empty.' };
    const names = head.cells.map(c => c.toLowerCase().replace(/[^a-z0-9]/g, '')), at = {};
    for (const [key, options] of Object.entries(COLUMNS)) { const name = options.find(o => names.includes(o)); if (name) at[key] = names.indexOf(name); }
    const missing = ['title', 'price'].filter(k => at[k] === undefined);
    if (missing.length) return { ...out, error: `The first row has to name the columns, and there is no ${missing.join(' or ')} column. It says: ${text(head.cells.join(', '), 200)}` };

    const seen = new Map(); let badLinks = 0;
    if (filled.length > MAX_ROWS) out.notes.push(`Only the first ${MAX_ROWS} rows were read. The file has ${filled.length}.`);
    for (const { line, cells } of filled.slice(0, MAX_ROWS)) {
      out.read++;
      const get = k => (at[k] === undefined ? '' : cells[at[k]] ?? '');
      const skip = why => out.skipped.push({ line, why });
      const title = plainTitle(get('title')), price = money(get('price'));
      if (!title) { skip('no title'); continue; }
      if (price === null) { skip(get('price').trim() ? `the price "${text(get('price'), 20)}" is not a number` : 'no price'); continue; }
      const url = safeUrl(get('url')), image = safeUrl(get('image'));
      badLinks += (!url && !!get('url').trim()) + (!image && !!get('image').trim());
      const id = (text(get('id'), 20).match(/^\d{9,15}$/) || [])[0] || ebayItemId(url);
      const same = id || url;
      if (same && seen.has(same)) { skip(`the same listing as line ${seen.get(same)}`); continue; }
      if (same) seen.set(same, line);
      const quantity = parseInt(get('quantity'), 10);
      out.items.push({
        id, title, price, shipping: money(get('shipping')), category: text(get('category'), 120), image, url: url || (id ? 'https://www.ebay.com/itm/' + id : ''),
        seller: text(get('seller'), 64), quantity: quantity >= 0 ? quantity : null,
      });
    }
    if (badLinks) out.notes.push(`${badLinks} link${badLinks > 1 ? 's were' : ' was'} left out because ${badLinks > 1 ? 'they do' : 'it does'} not start with http:// or https://`);
    if (unclosed) out.notes.push('A quote mark in the file is never closed, so the last row may contain several rows.');
    return out;
  }

  // ── Saving ─────────────────────────────────────────────────

  /** What the Chrome extension sent, checked field by field. null if there is nothing usable in it. */
  function readPayload(p) {
    if (!p || typeof p !== 'object' || Array.isArray(p) || p.v !== 1) return null;
    const url = safeUrl(p.url), title = typeof p.title === 'string' ? plainTitle(p.title) : '';
    if (!url && !title) return null;
    const source = url ? sourceOf(url) : ['amazon', 'ebay'].includes(p.source) ? p.source : 'other';
    const match = ebayItemId(safeUrl(p.ebay));
    return {
      v: 1, url, title, source: p.source === 'amazon' ? 'amazon' : source, cost: money(p.cost), price: money(p.price), shipping: money(p.shipping),
      ebay: match ? 'https://www.ebay.com/itm/' + match : '', confidence: CONFIDENCE.includes(p.confidence) ? p.confidence : '',
    };
  }

  const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  /** A row for research_items from the form: { row } or { error }. */
  function itemRow(f) {
    const title = text(f.title, 300), typed = String(f.source_url ?? '').trim(), source_url = safeUrl(typed);
    if (!title) return { error: 'Give the product a title.' };
    if (typed && !source_url) return { error: 'The source link has to be a web address that starts with https:// or http://' };
    if (!CONFIDENCE.includes(f.confidence)) return { error: 'Choose how sure you are of the match: exact, likely or unsure.' };
    const amounts = {};
    for (const [key, label] of [['cost', 'cost'], ['shipping_cost', 'shipping'], ['target_price', 'price']]) {
      const v = String(f[key] ?? '').trim();
      amounts[key] = v ? money(v) : null;
      if (v && amounts[key] === null) return { error: `The ${label} has to be an amount of 0 or more.` };
    }
    const picked = ['amazon', 'ebay'].includes(f.source) ? f.source : 'other', real = source_url ? sourceOf(source_url) : picked;
    return { row: {
      id: f.id, account_id: UUID.test(f.account_id || '') ? f.account_id : null, title, phrase: text(f.phrase, 200) || null,
      source: picked === 'amazon' ? 'amazon' : real, source_url: source_url || null, image_url: safeUrl(f.image_url) || null, ...amounts,
      confidence: f.confidence, note: String(f.note ?? '').trim().slice(0, 2000) || null,
      ebay_item_id: /^\d{9,15}$/.test(f.ebay_item_id || '') ? f.ebay_item_id : null, last_price: money(f.last_price), last_checked_at: f.last_checked_at || null,
      data: f.data || {},
    } };
  }

  /** Rows for the account being viewed. Rows without an account show everywhere. */
  const inView = (rows, view, all) => rows.filter(r => !r.account_id || view === all || r.account_id === view);

  globalThis.FLResearch = {
    CATEGORIES, CONFIDENCE, EBAY_ALLOWS, money, safeUrl, sourceOf, ebayItemId, amazonLink, soldLink, supplierLink, readSupplier, readSeller, categoryId,
    cleanPhrase, alike, score, parseCsv, readCsv, readPayload, itemRow, inView,
  };
})();
