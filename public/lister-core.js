/**
 * Lister rules: reading a pasted batch, writing titles and descriptions from the owner's own facts,
 * spotting anything that is not in those facts, and everything that must be true before a listing
 * may go live. No page access and no network. The page and api/ebay-list.js both use this file,
 * so the browser and the server can't disagree about a rule.
 *
 * A listing looks like its database row:
 * { id, account_id, status, title, price, quantity, cost, source, source_url, fulfillment, supplier_id, supplier_sku,
 *   data: { facts, own_sku, code, condition, condition_note, category:{id,name}, required:[names], specifics:[{name,value}],
 *           description, photos:[{url,proof}], photos_ok, ship_cost, ai, ok:{warning keys the owner ticked} } }
 */
(function (root) {
  'use strict';

  const MAX_TITLE = 80, MAX_DESCRIPTION = 3500, MAX_PHOTOS = 24, MAX_BATCH = 200, DEFAULT_DAILY = 10, MIN_PRICE = 0.99;
  const ACTIVE = ['queued', 'publishing', 'live'];
  // [eBay's condition number, the name its Inventory API uses, plain words]. A category allows only some of them.
  const CONDITIONS = [
    [1000, 'NEW', 'New'], [1500, 'NEW_OTHER', 'New, open box or no packaging'], [1750, 'NEW_WITH_DEFECTS', 'New with defects'],
    [2000, 'CERTIFIED_REFURBISHED', 'Certified refurbished'], [2010, 'EXCELLENT_REFURBISHED', 'Excellent, refurbished'],
    [2020, 'VERY_GOOD_REFURBISHED', 'Very good, refurbished'], [2030, 'GOOD_REFURBISHED', 'Good, refurbished'],
    [2500, 'SELLER_REFURBISHED', 'Seller refurbished'], [2750, 'LIKE_NEW', 'Like new'], [2990, 'PRE_OWNED_EXCELLENT', 'Pre-owned, excellent'],
    [3000, 'USED_EXCELLENT', 'Used'], [3010, 'PRE_OWNED_FAIR', 'Pre-owned, fair'], [4000, 'USED_VERY_GOOD', 'Used, very good'],
    [5000, 'USED_GOOD', 'Used, good'], [6000, 'USED_ACCEPTABLE', 'Used, acceptable'], [7000, 'FOR_PARTS_OR_NOT_WORKING', 'For parts or not working'],
  ];
  const conditionLabel = value => (CONDITIONS.find(c => c[1] === value) || [])[2] || '';

  const text = v => String(v ?? '').trim();
  const oneLine = v => text(v).replace(/\s+/g, ' ');
  const plain = v => String(v ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // ── Words and measurements ──────────────────────────────────
  const UNITS = {
    oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb', inch: 'inch', inches: 'inch', ft: 'ft', foot: 'ft', feet: 'ft',
    cm: 'cm', mm: 'mm', m: 'm', ml: 'ml', l: 'l', liter: 'l', liters: 'l', g: 'g', gram: 'g', grams: 'g', kg: 'kg', w: 'w', watt: 'w', watts: 'w',
    v: 'v', volt: 'v', volts: 'v', gb: 'gb', tb: 'tb', mb: 'mb', mah: 'mah', hz: 'hz', mp: 'mp', pack: 'pack', pk: 'pack', pcs: 'pc', pc: 'pc', pieces: 'pc', piece: 'pc',
    count: 'ct', ct: 'ct', year: 'year', years: 'year', hour: 'hour', hours: 'hour', hr: 'hour', hrs: 'hour',
  };
  /** Lower-case words and numbers. "12oz" and 12 ounces both become 12, oz. "8x10" becomes 8, x, 10. */
  function tokens(s) {
    const clean = plain(s).replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/(\d)\s*[x\u00d7]\s*(?=\d)/g, '$1 x ').replace(/(\d)\s*(?:["\u201d]|in\b(?!\W*\d))/g, '$1 inch ');
    return (clean.match(/\d+(?:\.\d+)?[a-z]*|[a-z][a-z0-9]*/g) || []).flatMap(t => {
      const m = t.match(/^(\d+(?:\.\d+)?)([a-z]+)$/);
      return m && UNITS[m[2]] ? [m[1], UNITS[m[2]]] : [UNITS[t] && t.length > 1 ? UNITS[t] : t];
    });
  }
  const FILLER = new Set('a an x and or the of for with in on to by from at as is are it its this that these those be your you our we i no not has have includes included including item product see photos picture pictures please note set comes come all any each per use used more made part'.split(' '));
  const COLORS = 'black white red blue green yellow orange purple pink brown gray grey silver gold beige navy teal tan ivory cream maroon turquoise bronze copper rose multicolor clear'.split(' ');
  const SIZES = 'small medium large xs s m l xl xxl xxxl petite mini jumbo compact oversized king queen twin'.split(' ');
  const MATERIALS = 'leather cotton silk wool linen polyester nylon wood wooden bamboo steel stainless aluminum metal plastic glass ceramic rubber silicone sterling platinum diamond titanium suede denim canvas'.split(' ');
  const CLAIMS = ('authentic genuine original official officially licensed certified new sealed unopened unused mint waterproof waterresistant weatherproof shockproof dustproof fireproof '
    + 'unbreakable scratchproof warranty guarantee guaranteed refurbished tested working works rare vintage antique limited exclusive handmade organic natural nontoxic hypoallergenic antibacterial '
    + 'fda approved medical eco sustainable recycled premium luxury professional bestselling best perfect durable wireless bluetooth rechargeable cordless portable foldable adjustable '
    + 'compatible universal oem patented quality').split(' ');
  const CLAIM_PHRASES = ['brand new', 'water resistant', 'non toxic', 'bpa free', 'free shipping', 'fast shipping', 'free returns', 'money back', 'noise cancelling', 'best selling', 'heavy duty', 'made in'];
  // Brands whose owners often report listings. Not a full list: the page says so.
  const BRANDS = ['apple', 'airpods', 'beats', 'bose', 'sony', 'samsung', 'jbl', 'dyson', 'nintendo', 'pokemon', 'lego', 'disney', 'marvel', 'nike', 'jordan', 'adidas', 'yeezy',
    'supreme', 'louis vuitton', 'gucci', 'chanel', 'prada', 'dior', 'hermes', 'burberry', 'versace', 'balenciaga', 'rolex', 'omega', 'cartier', 'tiffany', 'pandora', 'coach', 'michael kors',
    'kate spade', 'ray ban', 'oakley', 'north face', 'lululemon', 'ugg', 'crocs', 'yeti', 'stanley', 'otterbox', 'harley davidson', 'nfl', 'nba', 'mlb', 'mac cosmetics', 'olaplex'];
  const REFUSED = /\b(replicas?|fakes?|counterfeits?|knock[\s-]?offs?|bootlegs?)\b/g;
  const RISKY = [['style', 'style'], ['compatible with', 'compatible with'], ['inspired', 'inspired'], ['similar to', 'similar to'], ['look ?alike', 'lookalike'], ['dupe', 'dupe'],
    ['aaa', 'AAA'], ['1 ?: ?1', '1:1'], ['oem', 'OEM'], ['unlicensed', 'unlicensed'], ['mirror quality', 'mirror quality']];

  // ── Facts: what the owner typed, one per line, "Color: Black" or just "Battery included" ──
  function parseFacts(facts) {
    const out = { name: '', condition: '', pairs: [], notes: [] };
    for (const raw of String(facts ?? '').split(/\r?\n/)) {
      const line = oneLine(raw);
      if (!line) continue;
      const m = line.match(/^([a-z][a-z0-9 /()&'-]{0,39}):\s*(?!\/\/)(.+)$/i);
      const key = m ? m[1].trim().toLowerCase() : '';
      if (m && ['name', 'title', 'product'].includes(key) && !out.name) out.name = m[2];
      else if (key === 'condition') out.condition = m[2];
      else if (m) out.pairs.push({ name: m[1].trim(), value: m[2] });
      else out.notes.push(line);
    }
    if (!out.name && out.notes.length) out.name = out.notes.shift();
    return out;
  }

  /** Shortens at a word, never in the middle of one. */
  function fit(s, max) {
    const t = oneLine(s);
    if (t.length <= max) return t;
    const cut = t.slice(0, max + 1).replace(/\s+\S*$/, '');
    return (cut.length <= max ? cut : t.slice(0, max)).replace(/[\s,;:/-]+$/, '');
  }

  const IN_TITLE = ['Model', 'Type', 'Color', 'Size', 'Storage Capacity', 'Material'];
  const NO_BRAND = /^(unbranded|no brand|generic|n\/?a|none|does not apply)$/i;

  /** A title from the facts alone: brand, name, then details that aren't in it yet and still fit. */
  function buildTitle(facts) {
    const f = parseFacts(facts);
    const find = n => f.pairs.find(p => plain(p.name) === plain(n))?.value || '';
    const brand = find('Brand'), have = new Set(tokens(f.name));
    const missing = v => tokens(v).some(t => !have.has(t));
    let title = fit(brand && !NO_BRAND.test(brand) && missing(brand) ? `${brand} ${f.name}` : f.name, MAX_TITLE);
    tokens(title).forEach(t => have.add(t));
    for (const key of IN_TITLE) {
      const v = oneLine(find(key));
      if (!v || !missing(v) || title.length + 1 + v.length > MAX_TITLE) continue;
      title = oneLine(`${title} ${v}`);
      tokens(v).forEach(t => have.add(t));
    }
    return title;
  }
  const buildSpecifics = facts => parseFacts(facts).pairs.map(p => ({ name: p.name, value: p.value }));
  function buildDescription(facts, condition = '', conditionNote = '') {
    const f = parseFacts(facts);
    return [
      f.name,
      f.pairs.map(p => `${p.name}: ${p.value}`).join('\n'),
      f.notes.join('\n'),
      condition || conditionNote ? `Condition: ${[conditionLabel(condition), oneLine(conditionNote)].filter(Boolean).join('. ')}` : '',
    ].filter(Boolean).join('\n\n').slice(0, MAX_DESCRIPTION);
  }
  /** Only plain answers are understood. Anything else stays empty, so the owner picks it. */
  function conditionFrom(s) {
    const t = oneLine(plain(s)).replace(/[^a-z ]/g, ' ').trim();
    if (/^(brand )?new$/.test(t)) return 'NEW';
    if (/^(new )?(open box|other|no box)$/.test(t)) return 'NEW_OTHER';
    if (/^(used|pre owned|preowned)$/.test(t)) return 'USED_EXCELLENT';
    if (/^(for parts|parts|not working|broken)$/.test(t)) return 'FOR_PARTS_OR_NOT_WORKING';
    return '';
  }

  // ── Anything in the written text that the facts don't say ───
  /**
   * Titles and specifics: every word has to come from the facts. Descriptions are sentences, so there it looks
   * at numbers, measurements, sizes, colors, materials, brands, names and selling claims.
   * extra: other things the owner set, such as the condition.
   * Returns [{ word, kind, where }].
   */
  function invented({ title = '', specifics = [], description = '' }, facts, extra = '') {
    const src = tokens(`${facts} ${extra}`), known = new Set(src), pairs = new Set();
    src.forEach((t, i) => { if (src[i + 1]) { pairs.add(`${t} ${src[i + 1]}`); known.add(t + src[i + 1]); } });
    const knows = t => known.has(t) || known.has(t + 's') || known.has(t + 'es') || (t.length > 3 && known.has(t.replace(/e?s$/, ''))) || (t.length > 3 && known.has(t.replace(/s$/, '')));
    const found = new Map();
    const add = (word, kind, where) => { if (!found.has(word)) found.set(word, { word, kind, where }); };
    const kindOf = t => (/^\d/.test(t) ? 'number' : BRANDS.includes(t) ? 'brand' : SIZES.includes(t) ? 'size' : COLORS.includes(t) ? 'color' : MATERIALS.includes(t) ? 'material' : CLAIMS.includes(t) ? 'claim' : /\d/.test(t) ? 'model' : 'word');

    function look(s, where, everyWord) {
      const list = tokens(s), joined = ` ${list.join(' ')} `;
      list.forEach((t, i) => {
        const unit = /^\d/.test(t) && Object.values(UNITS).includes(list[i + 1]) ? list[i + 1] : '';
        if (unit && !pairs.has(`${t} ${unit}`)) return add(`${t} ${unit}`, 'number', where);
        if (/^\d/.test(list[i - 1] || '') && Object.values(UNITS).includes(t)) return;   // looked at together with its number
        if (knows(t) || known.has(t + (list[i + 1] || ' ')) || known.has((list[i - 1] || ' ') + t)) return;
        const kind = kindOf(t);
        if (kind === 'word' ? everyWord && !FILLER.has(t) : !(t.length === 1 && kind === 'size' && !everyWord)) add(t, kind, where);
      });
      for (const p of [...CLAIM_PHRASES, ...BRANDS.filter(b => b.includes(' '))]) {
        if (joined.includes(` ${p} `) && !` ${src.join(' ')} `.includes(` ${p} `)) add(p, BRANDS.includes(p) ? 'brand' : 'claim', where);
      }
    }
    look(title, 'title', true);
    for (const s of specifics) look(s.value, 'specifics', true);
    look(description, 'description', false);
    // A capital letter in the middle of a sentence is usually a brand or a model name.
    for (const m of String(description).matchAll(/[a-z0-9,;)][^\S\n]+([A-Z][\w-]*)/g)) {
      for (const t of tokens(m[1])) if (!knows(t) && !FILLER.has(t)) add(t, kindOf(t) === 'word' ? 'name' : kindOf(t), 'description');
    }
    return [...found.values()];
  }

  // ── Brands and wording that get listings taken down ─────────
  function ipCheck(s) {
    const t = ` ${plain(s).replace(/[^a-z0-9:]+/g, ' ')} `;
    const refused = [...new Set((plain(s).match(REFUSED) || []))];
    const warnings = BRANDS.filter(b => t.includes(` ${b} `)).map(b => ({
      key: 'brand:' + b, text: `"${b}": this brand often reports listings. Only list it if it is genuine and you can show where you bought it.`,
    }));
    for (const [pattern, word] of RISKY) {
      if (new RegExp(` ${pattern} `).test(t)) warnings.push({ key: 'word:' + word, text: `"${word}": eBay removes listings that use another brand's name to sell something that isn't that brand. Check it is allowed here.` });
    }
    return { refused, warnings };
  }
  const allText = l => [l.title, l.data?.description, ...(l.data?.specifics || []).map(s => s.value)].join('\n');

  /** Things the owner has to look at and tick. The key follows the wording, so new wording has to be ticked again. */
  function warnings(l) {
    const d = l.data || {}, out = ipCheck(allText(l)).warnings;
    if (d.ai) {
      const flags = invented({ title: l.title, specifics: d.specifics, description: d.description }, d.facts, `${conditionLabel(d.condition)} ${d.condition_note || ''}`);
      for (const f of flags) out.push({ key: 'flag:' + f.word, text: `"${f.word}" in the ${f.where} is not in your facts. Take it out, or tick it if it is true.` });
    }
    return out.map(w => ({ ...w, ticked: d.ok?.[w.key] === true }));
  }

  // ── Duplicates across all the owner's accounts ──────────────
  const codeOf = c => String(c ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+/, '');
  function sameTitle(a, b) {
    const set = s => new Set(tokens(s).filter(t => !FILLER.has(t)).map(t => t.replace(/([a-z]{3})s$/, '$1')));   // flower, flowers
    const A = set(a), B = set(b);
    if (!A.size || !B.size) return false;
    const only = [...A].filter(t => !B.has(t)).concat([...B].filter(t => !A.has(t)));
    if (!only.length) return true;
    const shared = [...A].filter(t => B.has(t)).length;
    // One different color, size or number usually means a different product.
    return shared / (shared + only.length) >= 0.8 && !only.some(t => /\d/.test(t) || COLORS.includes(t) || SIZES.includes(t));
  }
  /** Queued and live listings, on any account, that look like the same product. */
  function duplicates(l, others) {
    const d = l.data || {}, sku = plain(oneLine(d.own_sku)), code = codeOf(d.code), out = [];
    for (const o of others) {
      if (o.id === l.id || !ACTIVE.includes(o.status)) continue;
      const od = o.data || {};
      const why = sku && sku === plain(oneLine(od.own_sku)) ? 'the same SKU'
        : l.supplier_id && l.supplier_id === o.supplier_id && text(l.supplier_sku) && plain(oneLine(l.supplier_sku)) === plain(oneLine(o.supplier_sku)) ? 'the same supplier SKU'
        : code && code === codeOf(od.code) ? 'the same product code'
        : sameTitle(l.title, o.title) ? 'almost the same title' : '';
      if (why) out.push({ id: o.id, account_id: o.account_id, title: o.title, status: o.status, why });
    }
    return out;
  }

  /** UPC, EAN or ISBN. An empty code is fine: not everything has one. */
  function codeProblem(code) {
    const c = String(code ?? '').toUpperCase().replace(/[\s-]/g, '');
    if (!c) return null;
    const bad = 'The product code is not a valid UPC, EAN or ISBN. Check the digits or leave it empty.';
    if (/^\d{9}[\dX]$/.test(c)) return [...c].reduce((sum, ch, i) => sum + (10 - i) * (ch === 'X' ? 10 : +ch), 0) % 11 ? bad : null;
    if (!/^(\d{8}|\d{12}|\d{13})$/.test(c)) return bad;
    const sum = [...c].reverse().reduce((a, ch, i) => a + +ch * (i % 2 ? 3 : 1), 0);
    return sum % 10 ? bad : null;
  }

  // ── What must be true before a listing may go live ──────────
  const AMAZON_URL = /^\s*(https?:\/\/)?([a-z0-9-]+\.)*(amazon\.[a-z.]+|amzn\.[a-z]+|a\.co)([/:?#]|\s*$)/i;
  const fromAmazon = l => /amazon|amzn/i.test(l.source || '') || AMAZON_URL.test(l.source_url || '');
  const hasAgreement = s => !!(s && text(s.agreement_note) && s.agreement_date);

  function fulfillmentProblem(l, supplier) {
    if (fromAmazon(l) && l.fulfillment !== 'in_hand') {
      return 'This comes from Amazon and is not in hand. eBay bans sending Amazon purchases straight to buyers, so it stays a draft until you have the item yourself.';
    }
    if (l.fulfillment === 'in_hand') return null;
    if (l.fulfillment !== 'wholesale') return 'Say how you have it: in hand, or shipped by a supplier.';
    if (!supplier || supplier.id !== l.supplier_id) return 'Choose the supplier who ships it.';
    if (!hasAgreement(supplier)) return `${supplier.name} has no agreement on file. Add it under Suppliers first.`;
    return null;
  }

  /** Everything that stops this listing from being published, in plain words. Empty when it is ready. */
  function problems(l, supplier) {
    const d = l.data || {}, out = [], spec = Array.isArray(d.specifics) ? d.specifics.filter(s => text(s.value)) : [];
    const need = (ok, msg) => { if (!ok) out.push(msg); };
    const title = text(l.title), qty = Number(l.quantity);
    const { refused } = ipCheck(allText(l));
    need(!refused.length, `"${refused.join('", "')}" is not allowed on eBay. This can't be published with that word in it.`);
    const f = fulfillmentProblem(l, supplier);
    if (f) out.push(f);
    need(title, 'Add a title.');
    need(title.length <= MAX_TITLE, `The title is ${title.length} characters. eBay allows ${MAX_TITLE}.`);
    need(Number(l.price) >= MIN_PRICE, `Set a price of $${MIN_PRICE} or more.`);
    need(Number.isInteger(qty) && qty >= 1 && qty <= 1000, 'Set a quantity from 1 to 1000.');
    need(/^\d{1,10}$/.test(d.category?.id || ''), 'Choose a category.');
    need(conditionLabel(d.condition), 'Choose the condition.');
    const has = n => spec.some(s => plain(oneLine(s.name)) === plain(oneLine(n)));
    const missing = (d.required || []).filter(n => !has(n));
    need(!missing.length, `Fill in: ${missing.join(', ')}.`);
    const long = spec.filter(s => oneLine(s.name).length > 40 || oneLine(s.value).length > 50);
    need(!long.length, `Too long for eBay (50 characters): ${long.map(s => oneLine(s.name).slice(0, 40)).join(', ')}.`);
    need(text(d.description), 'Add a description.');
    need(text(d.description).length <= MAX_DESCRIPTION, `The description is too long. Keep it under ${MAX_DESCRIPTION} characters.`);
    const photos = Array.isArray(d.photos) ? d.photos : [];
    need(photos.length, 'Add at least one photo of your own.');
    need(photos.length <= MAX_PHOTOS, `eBay allows ${MAX_PHOTOS} photos.`);
    need(!photos.length || d.photos_ok === true, 'Confirm that the photos are yours or that you may use them.');
    const code = codeProblem(d.code);
    if (code) out.push(code);
    const open = warnings(l).filter(w => !w.ticked);
    need(!open.length, `Check ${open.length === 1 ? 'the warning' : `the ${open.length} warnings`} and tick ${open.length === 1 ? 'it' : 'them'}.`);
    return out;
  }

  // ── Reading a pasted batch or a CSV file ────────────────────
  const COLUMNS = {
    name: 'title|name|product|item|item name|product name|product title', price: 'price|sell price|selling price|list price|target price|my price|sale price',
    quantity: 'quantity|qty|stock|in stock', cost: 'cost|unit cost|item cost|buy price|purchase price|cogs|my cost', ship_cost: 'shipping cost|ship cost|shipping|postage',
    own_sku: 'sku|my sku|custom label|custom label (sku)|item sku', supplier_sku: 'supplier sku|vendor sku|supplier item number', supplier: 'supplier|supplier name|wholesaler',
    code: 'upc|ean|isbn|gtin|barcode|product code|upc/ean', source: 'source|bought from|bought at|store|retailer', source_url: 'url|link|source url|source link|product url|product link|supplier url',
    condition: 'condition', fulfillment: 'fulfillment|fulfilment|fulfillment type', notes: 'features|details|description|notes', photo: 'image|images|photo|photos|picture|image url|photo url|picture url',
  };
  const ALIAS = new Map(Object.entries(COLUMNS).flatMap(([field, names]) => names.split('|').map(n => [n, field])));
  const headerOf = h => { const name = oneLine(h).replace(/^\ufeff/, ''); return { name, field: ALIAS.get(name.toLowerCase().replace(/_/g, ' ')) || 'fact' }; };
  const NO_HEADER = ['Name', 'Price', 'Quantity', 'Cost', 'SKU', 'UPC'].map(headerOf);

  function amount(v) {
    const s = text(v).replace(/^(usd|us\$|\$)\s*/i, '').replace(/,(?=\d{3}\b)/g, '');
    return /^\d+(\.\d+)?$/.test(s) ? Math.round(+s * 100) / 100 : null;
  }

  /** Rows of a delimited file, with "quoted, values" and line breaks inside quotes. */
  function parseDelimited(input, delimiter) {
    const rows = [], s = String(input).replace(/^\ufeff/, '');
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
      else if (c === delimiter) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    row.push(cell); rows.push(row);
    return rows.filter(r => r.some(x => x.trim()));
  }

  /** A new listing, with title, specifics and description written from the facts. */
  function newListing(v = {}) {
    const facts = text(v.facts).slice(0, 4000), condition = v.condition || conditionFrom(parseFacts(facts).condition);
    return {
      title: buildTitle(facts), price: v.price ?? null, quantity: v.quantity ?? 1, cost: v.cost ?? null,
      source: text(v.source) || null, source_url: text(v.source_url) || null, fulfillment: v.fulfillment || null, supplier_id: v.supplier_id || null, supplier_sku: text(v.supplier_sku) || null,
      data: {
        facts, own_sku: text(v.own_sku), code: text(v.code), condition, condition_note: '', category: null, required: [], specifics: buildSpecifics(facts),
        description: buildDescription(facts, condition), photos: [], photos_ok: false, ship_cost: v.ship_cost ?? null, note: text(v.note), ok: {},
      },
    };
  }

  function rowToListing(headers, cells, suppliers) {
    const v = {}, facts = [], notes = [];
    headers.forEach((h, i) => {
      const cell = text(cells[i]);
      if (!cell || h.field === 'photo') return;
      if (['price', 'cost', 'ship_cost'].includes(h.field)) v[h.field] = amount(cell);
      else if (h.field === 'quantity') v.quantity = /^\d+$/.test(cell) ? +cell : null;
      else if (h.field === 'name') facts.unshift('Name: ' + oneLine(cell));
      else if (h.field === 'notes') notes.push(...cell.split(/\r?\n/).map(oneLine));
      else if (h.field === 'condition') facts.push('Condition: ' + oneLine(cell));
      else if (h.field === 'fulfillment') v.fulfillment = /^in[ _-]?hand$/i.test(cell) ? 'in_hand' : /^(wholesale|supplier)$/i.test(cell) ? 'wholesale' : null;
      else if (h.field === 'supplier') v.supplier_id = suppliers.find(s => plain(s.name).trim() === plain(cell).trim())?.id || null;
      else if (h.field === 'fact') facts.push(h.name ? `${h.name.replace(/:/g, '')}: ${oneLine(cell)}` : oneLine(cell));
      else v[h.field] = cell;
    });
    return newListing({ ...v, facts: [...facts, ...notes].join('\n') });
  }

  /**
   * Pasted text or a CSV file → { items, notes }. Three shapes are understood:
   *   a table with a heading row, a tab-separated table without one (Name, Price, Quantity, Cost, SKU, UPC),
   *   or one product per line, optionally with details: Acme mouse | Color: Black | Price: 19.99
   */
  function parseBatch(input, { csv = false, suppliers = [] } = {}) {
    const s = String(input ?? '').replace(/^\ufeff/, '').slice(0, 500000), first = s.split(/\r?\n/).find(l => l.trim()) || '', notes = [];
    if (!first) return { items: [], notes: ['There is nothing to add yet.'] };
    const heading = d => parseDelimited(first, d)[0].map(headerOf);
    const isHeading = h => h.some(x => x.field === 'name') && (h.length === 1 ? csv : h.filter(x => x.field !== 'fact').length > 1);
    const delimiter = first.includes('\t') ? '\t' : [',', ';'].find(d => first.includes(d) && isHeading(heading(d))) || (csv ? ',' : null);
    let items;
    if (delimiter) {
      const titled = isHeading(heading(delimiter)), rows = parseDelimited(s, delimiter);
      if (csv && !titled) return { items: [], notes: ['The first line of the file has to name the columns, for example: Name, Price, Quantity, Cost, Brand, Color.'] };
      const headers = titled ? heading(delimiter) : NO_HEADER;
      if (!titled) notes.push('No heading row found, so the columns were read as Name, Price, Quantity, Cost, SKU, UPC. Check them.');
      if (headers.some(h => h.field === 'photo')) notes.push('Photo links were left out. Add photos you took or may use.');
      items = rows.slice(titled ? 1 : 0).map(r => rowToListing(headers, r, suppliers));
    } else {
      items = s.split(/\r?\n/).filter(l => l.trim()).map(line => {
        const headers = [], cells = [];
        line.split('|').forEach((part, i) => {
          const m = i && part.match(/^\s*([a-z][a-z0-9 /()&'-]{0,39}):\s*(.+)$/i);
          headers.push(m ? headerOf(m[1]) : { name: '', field: i ? 'fact' : 'name' });
          cells.push(m ? m[2] : part);
        });
        return rowToListing(headers, cells, suppliers);
      });
    }
    const named = items.filter(l => l.title);
    if (named.length < items.length) notes.push(`${items.length - named.length} without a name ${items.length - named.length === 1 ? 'was' : 'were'} left out.`);
    if (named.length > MAX_BATCH) notes.push(`Only the first ${MAX_BATCH} were added. Add the rest in a second batch.`);
    return { items: named.slice(0, MAX_BATCH), notes };
  }

  /** A saved product from the Research page. Its picture stays behind on purpose: it belongs to someone else. */
  const fromResearch = r => newListing({
    facts: 'Name: ' + oneLine(r.title), price: amount(r.target_price), cost: amount(r.cost), ship_cost: amount(r.shipping_cost),
    source: r.source, source_url: r.source_url, note: r.note,
  });

  // ── Publishing queue ────────────────────────────────────────
  const WAITS = [5000, 15000, 45000];
  /** How long to wait before trying again, or null when trying again won't help. tries: how often it was retried already. */
  function retryWait(err, tries) {
    const temporary = err?.code === 'temporary' || !err?.status || (!err.code && [500, 502, 504].includes(err.status));
    return temporary && tries < WAITS.length ? WAITS[tries] : null;
  }
  /** Problems with the account or a limit: the rest of the queue would run into the same thing. */
  const stopsQueue = err => ['account_name', 'ebay_auth', 'ebay_scope', 'first_listing', 'daily_limit', 'settings', 'needs_upgrade'].includes(err?.code) || [401, 503].includes(err?.status) && err.code !== 'temporary';

  const safeUrl = u => (/^https?:\/\/[^\s"'<>]+$/i.test(text(u)) ? text(u) : '');
  const ebayLink = id => (/^\d+$/.test(String(id || '')) ? `https://www.ebay.com/itm/${id}` : '');

  root.FLLister = {
    MAX_TITLE, MAX_DESCRIPTION, MAX_PHOTOS, DEFAULT_DAILY, ACTIVE, CONDITIONS, conditionLabel,
    parseFacts, fit, buildTitle, buildSpecifics, buildDescription, conditionFrom, invented, ipCheck, warnings,
    sameTitle, duplicates, codeProblem, fromAmazon, hasAgreement, fulfillmentProblem, problems,
    parseBatch, newListing, fromResearch, retryWait, stopsQueue, safeUrl, ebayLink,
  };
})(globalThis);
