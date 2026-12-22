/**
 * POST /api/store-tools  (Authorization: Bearer <FlipLedger session token>)
 * Body: { action, account, name, … }. "name" is the account name the owner saw: it has to match before anything changes.
 *
 *   live      { page }               200 of the account's live eBay listings, also those not made in FlipLedger
 *   waiting   {}                     listing numbers eBay lets you send an offer for: someone watches them or has them in the cart
 *   offer     { item, percent, message }   sends an offer to the buyers interested in ONE listing
 *   quantity  { item, quantity }     sets how many of ONE listing are for sale; 0 hides it from search without ending it
 */
import { requireUser } from './_lib/ebay.js';
import { db, eq, fail, openConnection, requireAccount } from './_lib/connections.js';
import { answerError, ebayCall } from './ebay-orders.js';
import '../public/lister-core.js';
import '../public/profit-core.js';
import '../public/store-core.js';

const T = globalThis.FLStore, NEGOTIATE = '/sell/negotiation/v1';
const itemId = v => { if (!/^\d{9,15}$/.test(String(v || ''))) throw fail(400, 'That listing was not found. Load the page again.'); return String(v); };

/** eBay's older XML service. Answers the XML, or throws with eBay's own words. */
async function trading(access, call, inside, account) {
  let r, xml;
  try {
    r = await fetch('https://api.ebay.com/ws/api.dll', {
      method: 'POST', signal: AbortSignal.timeout(25e3),
      headers: { 'Content-Type': 'text/xml', 'X-EBAY-API-CALL-NAME': call, 'X-EBAY-API-SITEID': '0', 'X-EBAY-API-COMPATIBILITY-LEVEL': '1489', 'X-EBAY-API-IAF-TOKEN': access },
      body: `<?xml version="1.0" encoding="utf-8"?><${call}Request xmlns="urn:ebay:apis:eBLBaseComponents">${inside}</${call}Request>`,
    });
    xml = await r.text();
  } catch { throw fail(504, 'eBay did not answer. Try again in a minute.', 'ebay_api'); }
  if (r.ok && /<Ack>(Success|Warning)<\/Ack>/.test(xml)) return xml;
  const error = [...xml.matchAll(/<Errors>[\s\S]*?<\/Errors>/g)].map(m => m[0]).find(e => /<SeverityCode>Error</.test(e)) || xml, pick = tag => (error.match(new RegExp(`<${tag}>([^<]*)</${tag}>`)) || [])[1] || '';
  console.error('eBay', call, r.status, pick('ErrorCode'));
  if (['931', '932', '16110', '21916984', '21917053'].includes(pick('ErrorCode'))) throw fail(401, `${account.name}: the eBay connection expired. Connect it again (⟳ eBay → API Sync).`, 'ebay_auth');
  throw Object.assign(fail(502, `eBay said: ${pick('LongMessage') || pick('ShortMessage') || `error ${r.status}`}`, 'ebay_api'), { ebaySaid: true });
}

async function live({ user, account, body }) {
  const page = Math.min(125, Math.max(1, parseInt(body.page, 10) || 1)), { access } = await openConnection(user, account);
  return T.readActive(await trading(access, 'GetMyeBaySelling', `<ActiveList><Include>true</Include><Pagination><EntriesPerPage>200</EntriesPerPage><PageNumber>${page}</PageNumber></Pagination></ActiveList>`, account));
}

async function waiting({ user, account }) {
  const { access } = await openConnection(user, account, { selling: true }), items = [];
  for (let offset = 0; offset < 1000; offset += 200) {
    const { data } = await ebayCall(access, 'GET', `${NEGOTIATE}/find_eligible_items?limit=200&offset=${offset}`, undefined, account), page = data.eligibleItems || [];
    items.push(...page.map(i => String(i.listingId)));
    if (page.length < 200) break;
  }
  return { items };
}

async function offer({ user, account, body }) {
  const id = itemId(body.item), percent = Number(body.percent), message = String(body.message || '').replace(/[<>]/g, '').trim().slice(0, 500);
  if (!Number.isInteger(percent) || percent < T.MIN_OFF || percent > T.MAX_OFF) throw fail(400, `Choose a discount from ${T.MIN_OFF}% to ${T.MAX_OFF}%.`);
  const { access } = await openConnection(user, account, { selling: true });
  const { data } = await ebayCall(access, 'POST', `${NEGOTIATE}/send_offer_to_interested_buyers`, { allowCounterOffer: false, ...(message ? { message } : {}), offeredItems: [{ listingId: id, discountPercentage: String(percent), quantity: 1 }] }, account);
  return { sent: (data.offers || []).length };
}

async function quantity({ user, account, body }) {
  const id = itemId(body.item), n = Number(body.quantity);
  if (!Number.isInteger(n) || n < 0 || n > 1000) throw fail(400, 'Choose a quantity from 0 to 1000.');
  const [ours] = await db(`listings?user_id=${eq(user.id)}&account_id=${eq(account.id)}&ebay_listing_id=${eq(id)}&status=eq.live&select=id,sku,ebay_offer_id`) || [];
  const { access } = await openConnection(user, account, { selling: true });
  if (ours?.ebay_offer_id) {   // made in FlipLedger: eBay only lets the service that made it change it
    const { data } = await ebayCall(access, 'POST', '/sell/inventory/v1/bulk_update_price_quantity', { requests: [{ sku: ours.sku, shipToLocationAvailability: { quantity: n }, offers: [{ offerId: ours.ebay_offer_id, availableQuantity: n }] }] }, account);
    const answer = (data.responses || [])[0], wrong = answer?.errors?.[0];
    if (!answer || wrong || answer.statusCode >= 300) throw Object.assign(fail(502, `eBay did not change it: ${wrong?.longMessage || wrong?.message || 'it did not say why'}`, 'ebay_api'), { ebaySaid: true });
    await db(`listings?user_id=${eq(user.id)}&id=${eq(ours.id)}`, { method: 'PATCH', prefer: 'return=minimal', body: { quantity: n } });
  } else {
    try { await trading(access, 'ReviseInventoryStatus', `<InventoryStatus><ItemID>${id}</ItemID><Quantity>${n}</Quantity></InventoryStatus>`, account); }
    catch (err) { if (!n && err.ebaySaid) err.message += ' To allow 0, turn on the out-of-stock option in your selling preferences on eBay.'; throw err; }
  }
  return { item: id, quantity: n };
}

const READS = { live, waiting }, CHANGES = { offer, quantity };
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = await requireUser(req), body = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body) || {}, action = String(body.action);
    if (!Object.hasOwn(READS, action) && !Object.hasOwn(CHANGES, action)) throw fail(400, 'Unknown action.');
    const account = await requireAccount(user.id, body.account);
    if (Object.hasOwn(CHANGES, action) && body.name !== account.name) throw fail(409, `This account is called "${account.name}". Nothing was changed. Reload the page and check which account you are on.`, 'account_name');
    res.status(200).json(await (READS[action] || CHANGES[action])({ user, account, body }));
  } catch (err) { answerError(res, err); }
}
