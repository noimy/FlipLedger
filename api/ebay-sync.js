/**
 * POST /api/ebay-sync  (Authorization: Bearer <FlipLedger session token>)
 * Body: { conn: "<encrypted connection from /api/ebay-callback>", from: "YYYY-MM-DD" }
 *
 * Reads the seller's orders (Fulfillment API) and per-order earnings (Finances API
 * order_earnings) and returns one normalised record per order with the figures
 * FlipLedger stores. Nothing is saved server-side; the app merges the result.
 */
import { EBAY_SCOPES, decrypt, ebayToken, requireUser, sendError } from './_lib/ebay.js';

const num = v => { const n = parseFloat(v?.value ?? v); return Number.isFinite(n) ? n : 0; };
const r2 = n => Math.round(n * 100) / 100;

async function ebayGetAll(base, path, accessToken, listKey, maxItems = 2000) {
  const out = [];
  let offset = 0;
  const limit = 200;
  for (;;) {
    const url = `${base}${path}${path.includes('?') ? '&' : '?'}limit=${limit}&offset=${offset}`;
    const r = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
      },
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = data?.errors?.[0]?.longMessage || data?.errors?.[0]?.message || `HTTP ${r.status}`;
      const e = new Error(`eBay ${path.split('?')[0]}: ${msg}`);
      e.status = r.status === 401 || r.status === 403 ? 401 : 502;
      e.code = r.status === 401 || r.status === 403 ? 'ebay_auth' : 'ebay_api';
      throw e;
    }
    const page = data[listKey] || [];
    out.push(...page);
    if (page.length < limit || out.length >= maxItems || !data.next) break;
    offset += limit;
  }
  return out;
}

export function normaliseOrder(o, earn) {
  const lineItems = o?.lineItems || [];
  const qty = lineItems.reduce((a, li) => a + (parseInt(li.quantity) || 1), 0) || 1;
  let tax = 0;
  for (const li of lineItems) for (const t of li.ebayCollectAndRemitTaxes || []) tax += num(t.amount);

  const sum = earn?.orderEarningsSummary || null;
  const gross = sum ? Math.abs(num(sum.grossAmount)) : null;
  const refunds = sum ? Math.abs(num(sum.refunds)) : 0;
  const earnings = sum ? num(sum.orderEarnings) : null;
  const exp = sum?.expenses || {};
  const labels = Math.abs(num(exp.shippingLabels));
  const donations = Math.abs(num(exp.donations));
  let ad = 0, otherFees = 0;
  const feeLines = [];
  for (const f of exp.marketplaceFees || []) {
    const amt = num(f.amount);
    feeLines.push({ type: f.feeType || '', amount: amt });
    if (/AD_FEE/i.test(f.feeType || '')) ad += amt; else otherFees += amt;
  }
  ad = Math.abs(ad); otherFees = Math.abs(otherFees);

  // Sold For = order total including eBay-collected tax (naim's rule). When eBay's
  // earnings breakdown is there, build it from gross (which excludes that tax) so that
  // Net ex-COGS ties to Order earnings exactly.
  let sold;
  if (gross !== null) sold = gross + tax;
  else if (o?.totalFeeBasisAmount) sold = num(o.totalFeeBasisAmount);
  else sold = num(o?.pricingSummary?.total) + tax;

  let txfee = otherFees;
  let mismatch = 0;
  if (earnings !== null) {
    const net = gross - refunds - txfee - ad - labels - donations;
    if (Math.abs(net - earnings) > 0.009 && exp.value !== undefined) {
      // Fall back to eBay's own expense total if the fee lines don't add up.
      const alt = Math.abs(num(exp.value)) - labels - ad - donations;
      if (Math.abs(gross - refunds - alt - ad - labels - donations - earnings) <= 0.009) txfee = alt;
    }
    mismatch = r2(gross - refunds - txfee - ad - labels - donations - earnings);
  }

  const first = lineItems[0] || {};
  return {
    orderId: o?.orderId || earn?.orderId,
    created: o?.creationDate || earn?.orderCreationDate || null,
    lastModified: o?.lastModifiedDate || earn?.orderLastModifiedDate || null,
    title: first.title || '',
    sku: first.sku || '',
    legacyItemId: first.legacyItemId || '',
    qty,
    buyer: o?.buyer?.username || earn?.buyer?.username || '',
    sold: r2(sold),
    gross: gross === null ? null : r2(gross),
    salestax: r2(tax),
    txfee: r2(txfee),
    adfee: r2(ad),
    shipping: r2(labels),
    otherfee: r2(donations),
    refund: r2(refunds),
    earnings: earnings === null ? null : r2(earnings),
    mismatch,
    canceled: o?.cancelStatus?.cancelState === 'CANCELED',
    fulfillment: o?.orderFulfillmentStatus || '',
    feeLines,
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = await requireUser(req);
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const conn = decrypt(body.conn);
    if (!conn?.rt || conn.u !== user.id) {
      return res.status(401).json({ error: 'eBay is not connected for this account. Click Connect eBay.', code: 'ebay_auth' });
    }
    let fromDate = new Date((body.from || '') + 'T00:00:00Z');
    const minFrom = new Date(Date.now() - 120 * 864e5);
    if (isNaN(fromDate) || fromDate < minFrom) fromDate = minFrom;
    const from = fromDate.toISOString();
    // eBay rejects an end date in the future; stay 2 minutes behind to allow for clock skew.
    const to = new Date(Date.now() - 120e3).toISOString();

    let access;
    try {
      access = (await ebayToken({ grant_type: 'refresh_token', refresh_token: conn.rt, scope: EBAY_SCOPES.join(' ') })).access_token;
    } catch (err) {
      err.code = 'ebay_auth';
      err.message = 'eBay connection expired or was revoked. Click Connect eBay again. (' + err.message + ')';
      throw err;
    }

    const range = encodeURIComponent(`[${from}..${to}]`);
    const [orders, earnings] = await Promise.all([
      ebayGetAll('https://api.ebay.com', `/sell/fulfillment/v1/order?filter=creationdate:${range}`, access, 'orders'),
      ebayGetAll('https://apiz.ebay.com', `/sell/finances/v1/order_earnings?filter=orderCreationDate:${range}`, access, 'orders')
        .catch(err => { err.partial = true; return err; }),
    ]);
    const earnErr = earnings instanceof Error ? earnings.message : null;
    const earnById = new Map((Array.isArray(earnings) ? earnings : []).map(e => [e.orderId, e]));
    const out = orders.map(o => normaliseOrder(o, earnById.get(o.orderId)));
    res.status(200).json({ orders: out, from, to, earningsError: earnErr, expires: conn.x || null });
  } catch (err) { sendError(res, err); }
}
