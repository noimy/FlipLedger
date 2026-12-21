/**
 * Orders and supplier checks: the rules, without page or network, so test/ can run them alone.
 * The page (orders.js) and the server (api/ebay-orders.js, api/monitor.js) use the same copy, as FLOrders.
 * Prices come from FLProfit (profit-core.js), which has to be loaded first.
 */
(function (root) {
  'use strict';

  // eBay's API License Agreement bars repricing listings by itself when a price changes on another site ("seller arbitrage").
  // Turn this on only after eBay has agreed to it in writing. While it is false, every price change waits for the owner's click.
  const AUTO_PRICE_CHANGES = false;

  const EBAY_RULE = 'eBay lets you ship straight from a wholesale supplier, but not buy from Amazon or another store after the sale and have it sent to your buyer.';
  const NO_API = 'This supplier has no API set up, use the CSV.';
  // eBay takes its fee on the sales tax too. The real rate depends on the buyer's state.
  const SALES_TAX_PCT = 8;

  // Names eBay accepts for tracking (Trading API, ShippingCarrierCodeType, version 1489). Used when eBay's own list can't be loaded.
  const CARRIERS = [
    { code: 'USPS', name: 'USPS' }, { code: 'UPS', name: 'UPS' }, { code: 'FedEx', name: 'FedEx' },
    { code: 'DHL', name: 'DHL Express' }, { code: 'DHLGlobalMail', name: 'DHL Global Mail' },
    { code: 'ONTRACK', name: 'OnTrac' }, { code: 'Prestige', name: 'LaserShip' }, { code: 'Other', name: 'Other' },
  ];

  const text = v => String(v ?? '').trim();
  const skuKey = v => text(v).toUpperCase();
  /** eBay only takes letters and digits: no spaces or dashes. */
  const cleanTracking = v => text(v).replace(/[^A-Za-z0-9]/g, '').toUpperCase();

  // ── Orders ────────────────────────────────────────────────

  function dueState(order, now = Date.now()) {
    const at = Date.parse(order.ship_by || '');
    if (!Number.isFinite(at)) return 'unknown';
    return at < now ? 'late' : at - now < 24 * 36e5 ? 'soon' : 'ok';
  }
  /** Late ones first, then whatever is due next. Orders without a date go last. */
  const sortOrders = list => [...list].sort((a, b) =>
    (Date.parse(a.ship_by || '') || Infinity) - (Date.parse(b.ship_by || '') || Infinity) || String(a.ebay_order_id).localeCompare(String(b.ebay_order_id)));

  /** The listing an order item came from: same account and SKU, and the same eBay listing if there are several. */
  function listingFor(accountId, item, listings) {
    const same = listings.filter(l => l.account_id === accountId && text(l.sku) && skuKey(l.sku) === skuKey(item.sku));
    return same.find(l => text(l.ebay_listing_id) && text(l.ebay_listing_id) === text(item.itemId))
      || same.find(l => l.status === 'live') || same.find(l => l.status === 'ended') || same[0] || null;
  }

  const SHOP_NAMES = ['amazon', 'amzn', 'walmart', 'costco', 'samsclub', 'bestbuy', 'homedepot', 'aliexpress', 'wayfair', 'target', 'lowes', 'ebay', 'temu', 'shein', 'etsy', 'kohls', 'macys', 'newegg', 'overstock', 'wish'];
  /** True if the item is bought from Amazon or another store rather than a wholesale supplier. "source" is what the owner typed. */
  function fromShop(listing) {
    const source = text(listing.source).toLowerCase().replace(/[^a-z]/g, '');
    if (/amazon|amzn|walmart|costco|samsclub|bestbuy|homedepot|aliexpress|wayfair/.test(source)) return true;
    if (['retail', 'retailer', 'shop', 'store', 'marketplace'].includes(source) || SHOP_NAMES.some(s => source === s || source === s + 'com')) return true;
    let host = '';
    try { host = new URL(text(listing.source_url)).hostname.toLowerCase(); } catch { return false; }
    const name = (host.match(/(?:^|\.)([a-z0-9-]+)\.(?:(?:co|com)\.)?[a-z]{2,}$/) || [])[1];   // amazon in www.amazon.co.uk
    return host === 'a.co' || SHOP_NAMES.includes(name);
  }

  const hasAgreement = s => !!(s && text(s.agreement_note) && text(s.agreement_date));

  /** Why wholesale is not allowed here, or '': only from a supplier with an agreement, never from a store. */
  function whyNotWholesale(listing, supplier) {
    if (fromShop(listing) || fromShop({ source: supplier?.name })) return EBAY_RULE;
    if (!supplier) return 'This listing has no supplier set. Pick one on the Lister page.';
    if (!hasAgreement(supplier)) return `There is no agreement with ${supplier.name} on file. Add it on the Lister page first: eBay asks for one.`;
    return '';
  }

  /**
   * May tracking be sent for this item? { why } is the reason it may not, or ''.
   * ask: FlipLedger doesn't know where the item comes from, so the owner has to say that it is in hand.
   */
  function trackingCheck(listing, supplier) {
    if (listing?.fulfillment === 'in_hand') return { why: '', ask: false };
    if (listing?.fulfillment === 'wholesale') return { why: whyNotWholesale(listing, supplier), ask: false };
    return { why: listing && fromShop(listing) ? EBAY_RULE : '', ask: true };
  }

  /** Why this item can't go on a supplier order, or '' if it can. */
  function whyNotSupplier(listing, supplier) {
    if (!listing) return 'No listing in FlipLedger has this SKU, so its supplier is not known.';
    if (fromShop(listing)) return EBAY_RULE;
    if (listing.fulfillment !== 'wholesale') return 'This one is in hand: you ship it yourself.';
    return whyNotWholesale(listing, supplier) || (text(listing.supplier_sku) ? '' : 'This listing has no supplier SKU. Add it on the Lister page.');
  }

  /** Splits an order into one group per supplier, and the items that can't be ordered with the reason. */
  function supplierPlan(order, listings, suppliers) {
    const groups = new Map(), refused = [];
    for (const item of order.data?.items || []) {
      if (item.shipped) continue;
      const listing = listingFor(order.account_id, item, listings);
      const supplier = listing && suppliers.find(s => s.id === listing.supplier_id);
      const why = whyNotSupplier(listing, supplier);
      if (why) { refused.push({ item, listing, why }); continue; }
      if (!groups.has(supplier.id)) groups.set(supplier.id, { supplier, lines: [] });
      groups.get(supplier.id).lines.push({ item, listing });
    }
    return { groups: [...groups.values()], refused };
  }

  /** Why nothing should be bought or shipped for this order now, or ''. */
  function whyNotShip(data) {
    if (data?.cancel === 'CANCELED') return 'This order was canceled.';
    if (data?.cancel === 'IN_PROGRESS') return 'The buyer asked to cancel this order. Answer that on eBay first.';
    if (data?.paid === 'FULLY_REFUNDED') return 'This order was refunded.';
    if (data?.paid !== 'PAID' && data?.paid !== 'PARTIALLY_REFUNDED') return 'eBay has not marked this order as paid yet.';
    return '';
  }

  // ── CSV out ───────────────────────────────────────────────

  /** One cell. A spreadsheet runs cells that start with = + - @ as formulas, so those get a ' in front. */
  function csvCell(v) {
    let s = String(v ?? '').replace(/[\r\n\t\u2028\u2029]+/g, ' ').trim();
    if (/^[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(s)) s = "'" + s;
    return /[",;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /** The file for the supplier. shipTo is eBay's address block: it goes in the file and nowhere else. */
  function supplierCsv(orderId, lines, shipTo, labelRef) {
    const a = shipTo?.contactAddress || {};
    const phone = text(shipTo?.primaryPhone?.phoneNumber).replace(/^\+/, '');
    const head = ['Order reference', 'Supplier SKU', 'Item', 'Quantity', 'Ship to', 'Company', 'Address 1', 'Address 2', 'City', 'State', 'ZIP', 'Country', 'Phone', 'Print on label above address'];
    const rows = lines.map(l => [orderId, l.supplier_sku, l.title, l.quantity, shipTo?.fullName, shipTo?.companyName, a.addressLine1, a.addressLine2, a.city, a.stateOrProvince, a.postalCode, a.countryCode, phone, labelRef]);
    return [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  // ── Supplier list in ──────────────────────────────────────

  function parseCsv(input) {
    const s = String(input ?? '').replace(/^\uFEFF/, '');
    const first = s.slice(0, (s.search(/[\r\n]/) + 1 || s.length + 1) - 1);
    const sep = [',', ';', '\t', '|'].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a));
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return { rows: rows.filter(r => r.some(x => x.trim())), cutOff: quoted };
  }

  const COLUMNS = {
    sku: ['suppliersku', 'sku', 'itemsku', 'vendorsku', 'itemnumber', 'itemno', 'item', 'partnumber', 'productcode', 'itemcode', 'model', 'code'],
    price: ['wholesaleprice', 'yourprice', 'dealerprice', 'unitprice', 'unitcost', 'netprice', 'cost', 'price'],
    stock: ['quantityavailable', 'availablequantity', 'qtyavailable', 'stockquantity', 'quantity', 'qty', 'stock', 'instock', 'available', 'inventory', 'availability'],
  };
  function readPrice(v) {
    const s = text(v).replace(/^(US)?\$\s*|\s*USD$/gi, '').trim();
    if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(s)) return null;   // "12,50" could mean two things: don't guess
    const n = Math.round(+s.replace(/,/g, '') * 100) / 100;
    return n > 0 && n < 1e6 ? n : null;
  }
  function readStock(v) {
    const s = text(v).toLowerCase();
    const n = s.match(/^>?\s*(-?\d{1,9}|\d{1,3}(?:,\d{3})+)(?:\.0+)?\s*\+?$/);
    if (n) return Math.max(0, Math.min(999999, +n[1].replace(/,/g, '')));
    if (/^(in stock|instock|yes|y|true|available)$/.test(s)) return 999;
    if (/^(out of stock|outofstock|out|no|n|false|unavailable|sold out|discontinued)$/.test(s)) return 0;
    return null;   // empty or something else: unknown, never "out of stock"
  }

  /** Reads a supplier's list. items: SKU → { price, stock }, or null for a row that can't be read. */
  function readFeed(csv) {
    const items = new Map(), fail = error => ({ items, rows: 0, bad: 0, error });
    if (/^\s*</.test(String(csv ?? ''))) return fail('It is a web page, not a CSV file.');
    if (String(csv ?? '').includes('\0')) return fail('It is not a CSV file. Save it as CSV first.');
    const { rows, cutOff } = parseCsv(csv);
    if (!rows.length) return fail('The list is empty.');
    const head = rows[0].map(h => h.toLowerCase().replace(/[^a-z]/g, ''));
    const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, names]) => [k, head.indexOf(names.find(n => head.includes(n)) ?? '-')]));
    const missing = Object.entries({ sku: 'SKU', price: 'price', stock: 'stock' }).filter(([k]) => col[k] < 0).map(([, n]) => n);
    if (missing.length) return fail(`The first line has no column for ${missing.join(' and ')}.`);
    if (cutOff) return fail('The list stops in the middle of a row.');
    if (rows.length === 1) return fail('The list is empty.');
    let bad = 0;
    for (const r of rows.slice(1)) {
      const key = skuKey(r[col.sku]), price = readPrice(r[col.price]), stock = readStock(r[col.stock]);
      let hit = key && price !== null && stock !== null ? { price, stock } : null;
      if (hit && items.has(key) && (items.get(key)?.price !== price || items.get(key)?.stock !== stock)) hit = null;   // listed twice with different numbers
      if (!hit) bad++;
      if (key) items.set(key, hit);
    }
    return { items, rows: rows.length - 1, bad, error: '' };
  }

  /** What is wrong with a list as a whole, or null. wanted: the supplier SKUs we sell. lastRows: size of the last good list. */
  function checkFeed(feed, { wanted = [], lastRows = 0 } = {}) {
    if (feed.error) return { code: 'broken', text: feed.error };
    if (feed.bad > feed.rows * 0.2) return { code: 'broken', text: `${feed.bad} of its ${feed.rows} rows can't be read.` };
    if (feed.rows < lastRows * 0.7) return { code: 'small', text: `It has ${feed.rows} rows and the last good one had ${lastRows}.` };
    const good = [...feed.items.values()].filter(Boolean);
    if (good.length > 1 && good.every(x => x.stock === 0)) return { code: 'all_out', text: 'It says every single item is out of stock.' };
    const gone = wanted.filter(s => !feed.items.has(skuKey(s))).length;
    if (wanted.length && gone > wanted.length / 2) return { code: 'missing', text: `${gone} of your ${wanted.length} listings from this supplier are not in it.` };
    return null;
  }

  // ── New prices and quantities ─────────────────────────────

  /** The owner's limits for a listing. Shipping cost comes from the listing until it is set here. */
  const limitsFor = (listing, row) => ({ mode: 'ask', ...row, ship_cost: row?.ship_cost ?? listing?.data?.ship_cost ?? 0 });
  const costsOf = (limits, supplierPrice) => ({
    cost: supplierPrice, shippingCost: limits?.ship_cost || 0, shippingCharged: limits?.ship_charged || 0,
    adPct: limits?.ad_pct || 0, salesTaxPct: SALES_TAX_PCT,
  });
  const profitAt = (price, supplierPrice, limits) => root.FLProfit.quote({ ...costsOf(limits, supplierPrice), price }).profit;
  const has = v => v !== null && v !== undefined && v !== '';

  /** True if this price earns the minimum profit and is not over the highest price. */
  function withinLimits(price, supplierPrice, limits) {
    if (has(limits?.max_price) && price > +limits.max_price) return false;
    return !has(limits?.min_profit) || profitAt(price, supplierPrice, limits) >= +limits.min_profit - 0.004;
  }
  /**
   * The price to ask when the supplier charges supplierPrice. Stays as it is while it is within the limits:
   * a supplier getting cheaper is extra profit, not a reason to sell for less. null: no price fits both limits.
   */
  function newPrice(price, supplierPrice, limits) {
    if (withinLimits(price, supplierPrice, limits)) return price;
    const max = has(limits.max_price) ? +limits.max_price : Infinity;
    if (price > max && withinLimits(max, supplierPrice, limits)) return max;
    const lowest = root.FLProfit.priceFor({ ...costsOf(limits, supplierPrice), minProfit: +limits.min_profit || 0 });
    return lowest === null || lowest > max ? null : lowest;
  }

  /** Most listings one check may change: 10% of what is live, rounded down, but always at least one. */
  const stopLimit = live => Math.max(1, Math.floor((live || 0) / 10));

  /**
   * What a check wants to change. watched: live wholesale listings. limits: listing id → monitor_items row.
   * feeds: supplier id → readFeed() result. live: every live listing in the account.
   * auto: may be done without asking. Everything counts towards the safety stop, also what would only be suggested.
   * autoPrices: see AUTO_PRICE_CHANGES. While it is off, only "out of stock" is done without asking, whatever a row says.
   */
  function planChanges({ watched, limits, feeds, live, autoPrices = AUTO_PRICE_CHANGES }) {
    const changes = [], seen = [];
    for (const l of watched) {
      const feed = feeds.get(l.supplier_id);
      if (!feed) continue;
      const lim = limitsFor(l, limits.get(l.id));
      const hit = text(l.supplier_sku) ? feed.items.get(skuKey(l.supplier_sku)) : undefined;
      const note = !text(l.supplier_sku) ? 'No supplier SKU on this listing.' : hit === undefined ? 'Not in the supplier\'s list. Check if they still sell it.' : hit === null ? 'The supplier\'s row can\'t be read.' : '';
      const look = { listing_id: l.id, supplier_price: hit?.price ?? null, supplier_stock: hit?.stock ?? null, note: note || null };
      seen.push(look);
      if (!hit) continue;   // unknown is not the same as out of stock

      const price = +l.price || 0, quantity = l.quantity ?? null;
      const change = { listing_id: l.id, title: text(l.title), old_price: price, old_quantity: quantity, new_price: null, new_quantity: null, supplier_price: hit.price, auto: autoPrices && lim.mode === 'auto', reason: '' };
      if (hit.stock === 0) {
        if (quantity !== 0) changes.push({ ...change, new_quantity: 0, auto: true, reason: 'Supplier is out of stock' });
        continue;
      }
      const back = quantity === 0 && lim.restock_quantity > 0;   // only what a check set to 0 itself
      if (quantity === 0 && !back) continue;
      const target = newPrice(price, hit.price, lim);
      if (target === null) {
        look.note = `No price fits both your limits at a supplier price of $${hit.price.toFixed(2)}.`;
        if (!back) changes.push({ ...change, new_quantity: 0, auto: false, reason: 'No price fits both your limits' });
        continue;
      }
      const why = [];
      if (back) { change.new_quantity = Math.min(lim.restock_quantity, hit.stock); why.push('Back in stock'); }
      if (target !== price) { change.new_price = target; why.push(target > price ? 'Earned less than your minimum profit' : 'Over your highest price'); }
      if (why.length) changes.push({ ...change, reason: why.join('. ') });
    }
    const limit = stopLimit(live);
    return { changes, seen, limit, stop: changes.length > limit };
  }

  root.FLOrders = {
    AUTO_PRICE_CHANGES, EBAY_RULE, NO_API, CARRIERS, SALES_TAX_PCT, skuKey, cleanTracking,
    dueState, sortOrders, listingFor, fromShop, hasAgreement, whyNotSupplier, trackingCheck, supplierPlan, whyNotShip,
    csvCell, supplierCsv, parseCsv, readFeed, checkFeed, limitsFor, profitAt, withinLimits, newPrice, stopLimit, planChanges,
  };
})(globalThis);
