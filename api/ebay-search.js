/**
 * POST /api/ebay-search  (Authorization: Bearer <FlipLedger session token>)
 * List active listings:   { seller?, q?, category?, offset?, zip? }   needs q or category; up to 200 a call with a seller, 50 without
 * Re-check one listing:   { action: 'item', id: '123456789012' or 'v1|123456789012|0', zip? }
 *
 * Public data from eBay's Browse API, read with the app's own token. Active Buy It Now
 * listings only: eBay gives no sold prices here. Nothing is stored.
 */
import { ebayAppToken, requireUser, sendError } from './_lib/ebay.js';
import { fail } from './_lib/connections.js';

const BROWSE = 'https://api.ebay.com/buy/browse/v1/';
const LAST_OFFSET = 9800;   // eBay stops at 10,000 results

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const amount = v => { const n = parseFloat(v?.value); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
/** The cheapest way to get it shipped. null when eBay doesn't say (it depends on the ZIP code). */
const shippingOf = item => { const c = (item.shippingOptions || []).map(o => amount(o.shippingCost)).filter(n => n !== null); return c.length ? Math.min(...c) : null; };

async function browse(path, token, zip) {
  let r;
  try {
    r = await fetch(BROWSE + path, {
      signal: AbortSignal.timeout(25000),
      headers: {
        Authorization: `Bearer ${token}`, Accept: 'application/json', 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
        ...(zip ? { 'X-EBAY-C-ENDUSERCTX': 'contextualLocation=' + encodeURIComponent(`country=US,zip=${zip}`) } : {}),
      },
    });
  } catch (err) {
    console.error('eBay Browse:', err.name);
    throw fail(504, 'eBay did not answer in time. Try again in a minute.', 'ebay_api');
  }
  const data = await r.json().catch(() => ({}));
  if (r.ok) return data;
  const first = data.errors?.[0] || {};
  console.error('eBay Browse:', r.status, first.errorId, first.message);
  if (r.status === 403) throw fail(403, 'eBay has not approved this app to read listings yet (it calls this access "Buy APIs"). Until it does, use the CSV import instead.', 'buy_api_denied');
  if (r.status === 401) throw fail(502, 'eBay did not accept the app\'s keys. Check EBAY_CLIENT_ID and EBAY_CLIENT_SECRET in Vercel.', 'ebay_keys');
  if (r.status === 429) throw fail(429, 'eBay says this app has asked too often. Try again later, or use the CSV import.', 'ebay_limit');
  throw Object.assign(fail(502, 'eBay could not do this search. Try again in a minute.', 'ebay_api'), { ebayId: first.errorId });
}

export function normaliseItem(i, now = Date.now()) {
  const id = String(i.legacyItemId || String(i.itemId || '').split('|')[1] || '');
  const cats = (i.categories || []).map(c => ({ id: String(c.categoryId), name: text(c.categoryName, 80) }));
  const leaf = cats.find(c => c.id === String(i.leafCategoryIds?.[0])) || cats[0];
  const latest = (i.shippingOptions || []).map(o => Date.parse(o.maxEstimatedDeliveryDate)).filter(Number.isFinite);
  const loc = i.itemLocation || {};
  return {
    id, restId: String(i.itemId || ''), title: text(i.title, 200),
    price: amount(i.price), shipping: shippingOf(i),
    category: leaf?.name || '', categoryId: leaf?.id || '', categories: cats,
    image: text(i.image?.imageUrl || i.thumbnailImages?.[0]?.imageUrl, 500),
    url: id ? `https://www.ebay.com/itm/${id}` : '',
    seller: text(i.seller?.username, 64), condition: text(i.condition, 40),
    country: text(loc.country, 2), place: loc.country ? [loc.country, String(loc.postalCode || loc.city || '').slice(0, 3)].join(' ').trim() : '',
    deliveryDays: latest.length ? Math.ceil((Math.min(...latest) - now) / 864e5) : null,
    hasOptions: !!i.itemGroupType,
  };
}

async function search(body, token, zip) {
  const seller = text(body.seller, 65);
  // * is not allowed by eBay; commas and brackets would turn "all these words" into "any of these words".
  const q = text(String(body.q ?? '').slice(0, 400).replace(/[*(),]/g, ' '), 100);
  const category = text(body.category, 12);
  const limit = seller ? 200 : 50;
  const offset = Number(body.offset || 0);
  if (seller.length > 64 || /[\s{}|,:"<>\\/]/.test(seller)) throw fail(400, 'That does not look like an eBay username. Use the seller\'s username, without spaces.', 'bad_seller');
  if (category && !/^\d{1,10}$/.test(category)) throw fail(400, 'The category has to be an eBay category number.', 'bad_category');
  if (!q && !category) throw fail(400, 'eBay needs a keyword or a category as well as the seller. Add one and search again.', 'need_words');
  if (!seller && !q) throw fail(400, 'Enter a seller or some words to search for.', 'need_words');
  if (!Number.isInteger(offset) || offset < 0 || offset > LAST_OFFSET || offset % limit) throw fail(400, 'That page of results does not exist.');

  const params = new URLSearchParams({ limit, offset });
  if (q) params.set('q', q);
  if (category) params.set('category_ids', category);
  if (seller) params.set('filter', `sellers:{${seller}}`);
  let data;
  try { data = await browse('item_summary/search?' + params, token, zip); }
  catch (err) {
    if (err.ebayId === 12013 || err.ebayId === 12001) throw fail(400, 'That category is too broad for eBay without a keyword. Add a keyword, or use a more specific category number.', 'need_words');
    throw err;
  }

  const warned = new Set((data.warnings || []).map(w => w.errorId));
  if (category && warned.has(12009)) throw fail(400, 'eBay does not know that category number.', 'bad_category');
  let found = (data.itemSummaries || []).slice(0, limit).map(i => normaliseItem(i));
  if (seller) {
    // A name eBay doesn't know only gives a warning, and the results can then be from everyone. Those must never be
    // shown as this seller's. For US sellers eBay may send a permanent id instead of the name: then every row has the same one.
    const same = found.filter(i => i.seller.toLowerCase() === seller.toLowerCase());
    const oneShop = new Set(found.map(i => i.seller)).size === 1;
    if (warned.has(12003) || (found.length && !same.length && !oneShop)) throw fail(404, `eBay does not know a seller called "${seller}". Use the username, which can differ from the store name.`, 'bad_seller');
    found = (same.length ? same : found).map(i => ({ ...i, seller }));
  }
  const items = found.filter(i => i.id && i.title && i.price !== null);
  const total = Math.max(Number(data.total) || 0, items.length);
  return { items, total, offset, limit, more: offset + limit < total && offset + limit <= LAST_OFFSET, checkedAt: new Date().toISOString() };
}

async function oneItem(body, token, zip) {
  const id = text(body.id, 60);
  if (!/^\d{9,15}$/.test(id) && !/^v1\|\d{9,15}\|\d{1,15}$/.test(id)) throw fail(400, 'That is not an eBay item number.');
  const checkedAt = new Date().toISOString();
  const get = async path => {
    try { return await browse(path, token, zip); }
    catch (err) { if ([11001, 11002, 11003].includes(err.ebayId)) return null; throw err; }   // no longer on eBay
  };
  let items;
  try {
    const one = await get(id.startsWith('v1|') ? `item/${encodeURIComponent(id)}` : `item/get_item_by_legacy_id?legacy_item_id=${id}`);
    items = one && [one];
  } catch (err) {
    if (err.ebayId === 11004) return { ended: false, unavailable: true, checkedAt };
    if (err.ebayId !== 11006) throw err;
    items = (await get(`item/get_items_by_item_group?item_group_id=${id}`))?.items;   // one listing with sizes or colors to choose from
  }
  const live = (items || []).filter(i => !(Date.parse(i.itemEndDate) < Date.now()));
  if (!live.length) return { ended: true, checkedAt };
  const priced = live.map(i => ({ price: amount(i.price) ?? amount(i.currentBidPrice), shipping: shippingOf(i), out: i.estimatedAvailabilities?.[0]?.estimatedAvailabilityStatus === 'OUT_OF_STOCK', auction: !i.price }))
    .filter(i => i.price !== null).sort((a, b) => a.out - b.out || a.price - b.price);
  if (!priced.length) return { ended: false, unavailable: true, checkedAt };
  return { ended: false, title: text(live[0].title, 200), price: priced[0].price, shipping: priced[0].shipping, outOfStock: priced[0].out, auction: priced[0].auction, options: live.length > 1, checkedAt };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    await requireUser(req);
    let body = req.body || {};
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { throw fail(400, 'The search could not be read. Reload the page and try again.'); } }
    const zip = /^\d{5}$/.test(String(body.zip || '')) ? String(body.zip) : '';
    const token = await ebayAppToken().catch(err => {
      if (err.status !== 401) throw err;
      console.error('eBay app token:', err.ebayError);
      throw fail(502, 'eBay did not accept the app\'s keys. Check EBAY_CLIENT_ID and EBAY_CLIENT_SECRET in Vercel.', 'ebay_keys');
    });
    res.status(200).json(await (body.action === 'item' ? oneItem : search)(body, token, zip));
  } catch (err) { sendError(res, err); }
}
