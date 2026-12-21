/**
 * POST /api/ebay-orders  (Authorization: Bearer <FlipLedger session token>)
 * Body: { action, account: "<FlipLedger account id>", … }
 *
 *   pull            { force }                                   reads the orders that still have to be shipped
 *   carriers        {}                                          carrier names eBay accepts for tracking
 *   tracking        { orderId, carrier, number, lineItemIds, inHand, replace }   sends a tracking number to eBay
 *   supplier_order  { orderId, supplierId, via, again }         confirms a wholesale order and returns the CSV
 *
 * The buyer's name and address are only asked from eBay inside supplier_order. They go into the
 * CSV that is sent back to the owner, and are not stored or logged anywhere.
 */
import { ebayAppToken, requireUser, sendError } from './_lib/ebay.js';
import { db, eq, fail, openConnection, requireAccount } from './_lib/connections.js';
import '../public/orders-core.js';

const FL = globalThis.FLOrders;
const API = 'https://api.ebay.com';
const PULL_EVERY = 15 * 60e3;
const ORDER_ID = /^[0-9A-Za-z-]{5,40}$/;

/** PostgREST list filter: in.("a","b") */
export const inList = values => 'in.' + encodeURIComponent(`(${values.map(v => `"${String(v).replace(/[\\"]/g, '\\$&')}"`).join(',')})`);
/** All rows of a query: Supabase returns at most 1000 at a time. */
export async function dbAll(path) {
  const out = [];
  for (;;) {
    const page = await db(`${path}&limit=1000&offset=${out.length}`) || [];
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

/** One eBay REST call for a connected account. Returns { status, data }. The answer is never logged: it can hold an address. */
export async function ebayCall(access, method, path, body, account) {
  let r;
  try {
    r = await fetch(API + path, {
      method, signal: AbortSignal.timeout(20e3),
      headers: { Authorization: `Bearer ${access}`, Accept: 'application/json', 'Content-Type': 'application/json', 'Content-Language': 'en-US', 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw Object.assign(fail(504, 'eBay did not answer. Try again in a minute.', 'ebay_api'), { unsure: true });
  }
  const data = await r.json().catch(() => null);
  if (r.ok) return { status: r.status, data: data || {} };
  const e = data?.errors?.[0] || {};
  console.error('eBay API:', method, path.split('?')[0].replace(/\/order\/[^/]+/, '/order/…'), r.status, e.errorId || '');
  const who = account?.name || 'this account';
  if (r.status === 401) throw fail(401, `${who}: the eBay connection expired. Connect it again (⟳ eBay → API Sync).`, 'ebay_auth');
  if (r.status === 403) throw fail(403, `Connect ${who} to eBay again to allow this (⟳ eBay → API Sync → Connect).`, 'ebay_scope');
  throw Object.assign(fail(r.status === 404 ? 404 : 502, `eBay said: ${e.longMessage || e.message || `error ${r.status}`}`, 'ebay_api'), { unsure: r.status >= 500, ebaySaid: true });
}

const amount = v => { const n = parseFloat(v?.value); return Number.isFinite(n) ? n : null; };

/** The first date by which something still has to go out. */
const firstDue = items => items.filter(i => !i.shipped && i.shipBy).map(i => i.shipBy).sort()[0] || null;

/** What we keep of an order. Built field by field, so buyer details can't slip through. */
export function openOrder(o) {
  const items = (o.lineItems || []).map(li => ({
    lineItemId: String(li.lineItemId || ''), itemId: String(li.legacyItemId || ''), sku: li.sku || '', title: li.title || '',
    variation: (li.variationAspects || []).map(v => `${v.name}: ${v.value}`).join(', '),
    qty: Math.max(1, parseInt(li.quantity) || 1),
    shipBy: li.lineItemFulfillmentInstructions?.shipByDate || null,
    shipped: li.lineItemFulfillmentStatus === 'FULFILLED',
  }));
  const data = { created: o.creationDate || null, total: amount(o.pricingSummary?.total), paid: o.orderPaymentStatus || '', cancel: o.cancelStatus?.cancelState || '', items };
  const over = o.orderFulfillmentStatus === 'FULFILLED' || data.cancel === 'CANCELED' || data.paid === 'FULLY_REFUNDED';
  return { ebay_order_id: o.orderId, ship_by: firstDue(items), status: over ? 'done' : 'open', data };
}

async function pull(user, account, force) {
  const mine = `user_id=${eq(user.id)}&account_id=${eq(account.id)}`;
  const [last] = await db(`monitor_settings?${mine}&select=orders_pulled_at`);
  if (!force && last?.orders_pulled_at && Date.now() - Date.parse(last.orders_pulled_at) < PULL_EVERY) return { skipped: true, at: last.orders_pulled_at };

  const { access } = await openConnection(user, account);
  const since = new Date(Date.now() - 90 * 864e5).toISOString();
  const filter = encodeURIComponent(`creationdate:[${since}..],orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS}`);
  const found = [];
  let complete = false;
  for (let offset = 0; offset < 1000 && !complete; offset += 200) {
    const { data } = await ebayCall(access, 'GET', `/sell/fulfillment/v1/order?filter=${filter}&limit=200&offset=${offset}`, undefined, account);
    if (!Array.isArray(data.orders)) throw fail(502, 'eBay sent an answer FlipLedger could not read. Nothing was changed.', 'ebay_api');
    found.push(...data.orders.filter(o => o.orderId).map(openOrder));
    complete = data.orders.length < 200 || !data.next;
  }

  const now = new Date().toISOString();
  const before = await dbAll(`orders?${mine}&status=eq.open&select=ebay_order_id&order=ebay_order_id`);
  for (let i = 0; i < found.length; i += 50) {
    const part = found.slice(i, i + 50);
    // An order that is already stored under another account stays there.
    const theirs = (await db(`orders?user_id=${eq(user.id)}&account_id=neq.${encodeURIComponent(account.id)}&ebay_order_id=${inList(part.map(o => o.ebay_order_id))}&select=ebay_order_id`) || []).map(r => r.ebay_order_id);
    const rows = part.filter(o => !theirs.includes(o.ebay_order_id)).map(o => ({ user_id: user.id, account_id: account.id, updated_at: now, ...o }));
    if (rows.length) await db('orders?on_conflict=user_id,ebay_order_id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: rows });
  }
  // No longer in eBay's open list: shipped, or closed there. Only sure if we saw the whole list.
  const listed = new Set(found.map(o => o.ebay_order_id));
  const gone = complete ? before.map(r => r.ebay_order_id).filter(id => !listed.has(id)) : [];
  for (let i = 0; i < gone.length; i += 50) {
    await db(`orders?${mine}&ebay_order_id=${inList(gone.slice(i, i + 50))}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'done', updated_at: now } });
  }
  await db('monitor_settings?on_conflict=user_id,account_id', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { user_id: user.id, account_id: account.id, orders_pulled_at: now } });
  return { at: now, open: found.filter(o => o.status === 'open').length, complete };
}

/** eBay's own list of carriers, or the common ones if it can't be loaded. */
let carrierCache = null;
async function carriers() {
  if (carrierCache?.until > Date.now()) return carrierCache.list;
  try {
    const { data } = await ebayCall(await ebayAppToken(), 'GET', '/sell/metadata/v1/shipping/marketplace/EBAY_US/get_shipping_carriers');
    const list = (data.shippingCarriers || []).filter(c => c.shippingCarrier).map(c => ({ code: c.shippingCarrier, name: c.description || c.shippingCarrier }));
    if (!list.length) return FL.CARRIERS;
    carrierCache = { list, until: Date.now() + 864e5 };
    return list;
  } catch { return FL.CARRIERS; }
}

/** The stored order, only if it belongs to this user and this account. */
async function storedOrder(user, account, orderId) {
  if (!ORDER_ID.test(String(orderId || ''))) throw fail(400, 'Choose an order first.');
  const rows = await db(`orders?user_id=${eq(user.id)}&account_id=${eq(account.id)}&ebay_order_id=${eq(orderId)}&select=*`);
  if (!rows?.length) throw fail(404, `That order was not found in ${account.name}. Press Get orders and try again.`);
  return rows[0];
}

/** This user's listings for the items of an order, and all their suppliers. */
async function sources(user, account, order) {
  const skus = [...new Set((order.data.items || []).map(i => i.sku).filter(Boolean))];
  const [listings, suppliers] = await Promise.all([
    skus.length ? db(`listings?user_id=${eq(user.id)}&account_id=${eq(account.id)}&sku=${inList(skus)}&select=*`) : [],
    db(`suppliers?user_id=${eq(user.id)}&select=*`),
  ]);
  return { listings, suppliers };
}

async function tracking(user, account, b) {
  const order = await storedOrder(user, account, b.orderId);
  const number = FL.cleanTracking(b.number), carrier = String(b.carrier || '');
  if (number.length < 6 || number.length > 50) throw fail(400, 'That tracking number does not look right. Check it and try again.');
  const known = (await carriers()).find(c => c.code === carrier);
  if (!known) throw fail(400, 'Choose the carrier from the list.');
  const ids = Array.isArray(b.lineItemIds) ? [...new Set(b.lineItemIds.map(String))] : [];
  const items = (order.data.items || []).filter(i => ids.includes(i.lineItemId));
  if (!ids.length || items.length !== ids.length) throw fail(400, 'Choose which items are in this package.');
  if (order.data.cancel === 'CANCELED') throw fail(409, 'This order was canceled, so there is nothing to ship.');
  // eBay does not allow this for things bought in another store after the sale.
  const { listings, suppliers } = await sources(user, account, order);
  for (const i of items) {
    const listing = FL.listingFor(account.id, i, listings), { why, ask } = FL.trackingCheck(listing, suppliers.find(s => s.id === listing?.supplier_id));
    if (why) throw fail(409, `${i.title}: ${why}`, 'refused');
    if (ask && b.inHand !== true) throw fail(409, `FlipLedger doesn't know where "${i.title}" comes from. Tick that you have it in hand and ship it yourself.`, 'say_in_hand');
  }

  const { access } = await openConnection(user, account, { selling: true });
  const path = `/sell/fulfillment/v1/order/${encodeURIComponent(order.ebay_order_id)}/shipping_fulfillment`;
  // Look first: sending again would replace what is there.
  const have = (await ebayCall(access, 'GET', path, undefined, account)).data.fulfillments || [];
  const covers = (f, id) => (f.lineItems || []).some(li => String(li.lineItemId) === id);
  const already = have.some(f => FL.cleanTracking(f.shipmentTrackingNumber) === number && ids.every(id => covers(f, id)));
  if (!already) {
    const other = have.find(f => f.shipmentTrackingNumber && ids.some(id => covers(f, id)));
    if (other && !b.replace) throw fail(409, `eBay already has tracking ${other.shipmentTrackingNumber} (${other.shippingCarrierCode || 'no carrier'}) for this. Sending a new number replaces it.`, 'has_tracking');
    await ebayCall(access, 'POST', path, { lineItems: items.map(i => ({ lineItemId: i.lineItemId, quantity: i.qty })), shippingCarrierCode: carrier, trackingNumber: number }, account);
  }

  const now = new Date().toISOString();
  const all = order.data.items.map(i => (ids.includes(i.lineItemId) ? { ...i, shipped: true } : i));
  const shipments = [...(order.shipments || []).filter(s => !(s.items || []).some(id => ids.includes(id))), { carrier, number, items: ids, at: now }];
  await db(`orders?user_id=${eq(user.id)}&account_id=${eq(account.id)}&ebay_order_id=${eq(order.ebay_order_id)}`, { method: 'PATCH', prefer: 'return=minimal', body: {
    data: { ...order.data, items: all }, shipments, ship_by: firstDue(all), status: all.every(i => i.shipped) ? 'done' : 'open', updated_at: now,
  } });
  return { ok: true, already, number, carrier: known.name };
}

/**
 * Suppliers that take orders through an API plug in here, by supplier id:
 *   '<supplier id>': async ({ orderId, lines, shipTo }) => { …send it…; return 'their order number'; }
 * It is called once per supplier order, after the order is recorded. There are none yet, so the page offers the CSV.
 */
const SUPPLIER_APIS = {};

async function supplierOrder(user, account, b) {
  const order = await storedOrder(user, account, b.orderId);
  const mine = `user_id=${eq(user.id)}&ebay_order_id=${eq(order.ebay_order_id)}&supplier_id=${eq(b.supplierId || '')}`;
  if (!/^[0-9a-f-]{36}$/i.test(String(b.supplierId || ''))) throw fail(400, 'Choose the supplier first.');
  const again = b.again === true;
  const send = b.via === 'api' ? SUPPLIER_APIS[b.supplierId] : null;
  let lines = await db(`supplier_orders?${mine}&select=*&order=line_item_id`) || [];
  const taken = () => fail(409, 'This was already ordered from the supplier. No second order was made. You can download the same file again.', 'already_ordered');
  if (lines.length && !again) throw taken();
  if (!lines.length && again) throw fail(409, 'There is no supplier order for this yet.');

  if (!again) {
    const { listings, suppliers } = await sources(user, account, order);
    const plan = FL.supplierPlan(order, listings, suppliers);
    const group = plan.groups.find(g => g.supplier.id === b.supplierId);
    if (!group) throw fail(409, plan.refused[0]?.why || 'Nothing in this order comes from that supplier.', 'refused');
    if (b.via === 'api' && !send) throw fail(400, FL.NO_API, 'no_api');
    lines = group.lines.map(({ item, listing }) => ({
      user_id: user.id, ebay_order_id: order.ebay_order_id, line_item_id: item.lineItemId, account_id: account.id,
      supplier_id: group.supplier.id, supplier_name: group.supplier.name, listing_id: listing.id, supplier_sku: String(listing.supplier_sku).trim(),
      title: item.title + (item.variation ? ` (${item.variation})` : ''), quantity: item.qty, unit_cost: listing.cost ?? null, method: send ? 'api' : 'csv',
    }));
  }

  const { access } = await openConnection(user, account);
  const { data: fresh } = await ebayCall(access, 'GET', `/sell/fulfillment/v1/order/${encodeURIComponent(order.ebay_order_id)}`, undefined, account);
  const now = openOrder(fresh);
  if (now.ebay_order_id !== order.ebay_order_id) throw fail(502, 'eBay answered with a different order, so nothing was ordered. Try again.');
  const no = FL.whyNotShip(now.data);
  if (no) throw fail(409, no, 'refused');
  const ordered = new Set(lines.map(l => l.line_item_id));
  const onEbay = now.data.items.filter(i => ordered.has(i.lineItemId));
  if (!again && (onEbay.length !== lines.length || onEbay.some(i => i.shipped))) throw fail(409, 'This order changed on eBay in the meantime. Press Get orders and look again.', 'refused');
  const step = (fresh.fulfillmentStartInstructions || [])[0]?.shippingStep;   // for eBay International Shipping this is eBay's warehouse, as it should be
  if (!step?.shipTo?.contactAddress?.addressLine1) throw fail(409, 'eBay gave no shipping address for this order, so nothing was ordered.');

  if (!again) {
    // The primary key lets this through once. Only then does the file exist.
    try { await db('supplier_orders', { method: 'POST', prefer: 'return=minimal', body: lines }); }
    catch (err) { throw err.dbCode === '23505' ? taken() : err; }
    if (send) return { sent: await send({ orderId: order.ebay_order_id, lines, shipTo: step.shipTo }) };
  }
  return {
    csv: FL.supplierCsv(order.ebay_order_id, lines, step.shipTo, step.shipToReferenceId),
    filename: `${lines[0].supplier_name.replace(/[^\w-]+/g, '-').slice(0, 40)}-order-${order.ebay_order_id}.csv`,
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = await requireUser(req);
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const account = await requireAccount(user.id, b.account);
    const run = {
      pull: () => pull(user, account, b.force === true),
      carriers: async () => ({ carriers: await carriers() }),
      tracking: () => tracking(user, account, b),
      supplier_order: () => supplierOrder(user, account, b),
    }[b.action];
    if (!run) throw fail(400, 'Unknown action.');
    res.status(200).json(await run());
  } catch (err) { answerError(res, err); }
}

/** The tables of this page are not there yet. */
export const needsUpgrade = err => (['PGRST205', 'PGRST204', '42P01', '42703', '42501'].includes(err.dbCode) ? fail(503, 'This page needs the database upgrade first.', 'upgrade') : err);

/** Sends an error to the page. eBay's own words are not logged: around an order they could repeat an address. */
export function answerError(res, err) {
  if (!err.ebaySaid) return sendError(res, needsUpgrade(err));
  res.status(err.status).json({ error: err.message, code: err.code });
}
