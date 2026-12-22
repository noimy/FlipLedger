/**
 * POST /api/ebay-list  (Authorization: Bearer <FlipLedger session token>)
 * Body: { action, account, name, … }. "name" is the account name the owner confirmed on screen.
 *
 *   setup                       the account's payment, return and shipping policies, and ship-from places
 *   location   { postal }       adds a ship-from place on eBay
 *   categories { q }            eBay's category suggestions (public data, no account)
 *   category   { id }           item specifics and conditions that category uses (public data, no account)
 *   photo      { image, mine }  puts one of the owner's photos in eBay's picture storage
 *   queue      { listings }     checks drafts and puts the good ones in the queue
 *   publish    { listing }      puts ONE queued listing on eBay
 *   unlock     { listing }      the owner looked at the first live listing: allow more than one
 *   end_all                     empties the account's queue and lists what has to be ended
 *   end        { listing }      ends ONE listing
 *
 * Anything here can be cut off or run twice. A listing always uses the same eBay SKU, eBay keeps one offer
 * per SKU, and every publish or end looks at eBay first, so repeating a call never makes a second listing.
 */
import { ebayAppToken, requireUser, sendError, sign, verifySigned } from './_lib/ebay.js';
import { db, eq, fail, openConnection, requireAccount } from './_lib/connections.js';
import '../public/lister-core.js';   // the same rules the page uses
import '../public/profit-core.js';
import '../public/store-core.js';

export const config = { maxDuration: 60 };

const L = globalThis.FLLister;
const INVENTORY = '/sell/inventory/v1', MARKET = 'EBAY_US';
const COLUMNS = 'id,account_id,sku,status,title,price,quantity,cost,source,source_url,fulfillment,supplier_id,supplier_sku,ebay_listing_id,ebay_offer_id,published_at,data';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// ── eBay ──────────────────────────────────────────────────────
async function ebay(access, path, { method = 'GET', body, form } = {}) {
  let r, raw;
  try {
    r = await fetch(path.startsWith('https:') ? path : 'https://api.ebay.com' + path, {
      method, signal: AbortSignal.timeout(form ? 30000 : 12000),
      headers: {
        Authorization: `Bearer ${access}`, Accept: 'application/json',
        'Accept-Language': 'en-US',   // Node would send "*", which the Inventory API refuses
        ...(body ? { 'Content-Type': 'application/json', 'Content-Language': 'en-US' } : {}),
      },
      body: form || (body && JSON.stringify(body)),
    });
    raw = await r.text();
  } catch (err) {
    console.error('eBay did not answer:', method, path.split('?')[0], err.name);
    throw fail(503, 'eBay did not answer in time. Try again in a moment.', 'temporary');
  }
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { /* not JSON */ }
  if (r.ok) return { ...data, location: r.headers.get('location') };

  const errors = data.errors || [], first = errors[0] || {};
  console.error('eBay error:', r.status, method, path.split('?')[0], errors.map(e => e.errorId).join(','));
  const said = String(first.longMessage || first.message || `HTTP ${r.status}`).replace(/<[^>]+>/g, ' ').slice(0, 300);
  const e = r.status === 401 || r.status === 403
    ? fail(403, 'eBay refused this account\'s connection. Connect it again (⟳ eBay → API Sync → Connect).', 'ebay_auth')
    : r.status === 429 || r.status >= 500
      ? fail(503, `eBay is having trouble right now (${said}).`, 'temporary')
      : fail(422, `eBay said: ${said}`, 'ebay_refused');
  throw Object.assign(e, { ebayStatus: r.status, ebayIds: errors.map(x => x.errorId) });
}

/** The eBay offer behind a listing, or null if eBay has none. */
async function findOffer(access, sku) {
  try {
    const r = await ebay(access, `${INVENTORY}/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${MARKET}&format=FIXED_PRICE`);
    return r.offers?.[0] || null;
  } catch (err) {
    if (err.ebayStatus === 404 || err.ebayIds?.some(id => [25701, 25702, 25713].includes(id))) return null;
    throw err;
  }
}
const onSale = offer => offer?.status === 'PUBLISHED' && !['ENDED', 'EBAY_ENDED', 'NOT_LISTED'].includes(offer.listing?.listingStatus);

async function withdraw(access, sku, offerId) {
  try { await ebay(access, `${INVENTORY}/offer/${encodeURIComponent(offerId)}/withdraw`, { method: 'POST' }); }
  catch (err) { if (onSale(await findOffer(access, sku))) throw err; }   // already ended is fine
}

// ── Database ──────────────────────────────────────────────────
const mine = (user, account) => `user_id=${eq(user.id)}${account ? `&account_id=${eq(account.id)}` : ''}`;
const listingId = id => { if (!UUID.test(String(id || ''))) throw fail(400, 'That listing was not found. Reload the page.'); return String(id); };

async function getListing(user, account, id) {
  const rows = await db(`listings?${mine(user, account)}&id=${eq(listingId(id))}&select=${COLUMNS}`);
  if (!rows?.length) throw fail(404, `That listing was not found in ${account.name}. Reload the page.`);
  return rows[0];
}
/** Changes a listing only while it still has one of these statuses. Returns the new row, or null if it has moved on. */
async function change(user, id, from, body) {
  const rows = await db(`listings?${mine(user)}&id=${eq(id)}&status=in.(${from.join(',')})&select=${COLUMNS}`, { method: 'PATCH', prefer: 'return=representation', body });
  return rows?.[0] || null;
}
async function allRows(query) {   // the database hands out 1000 rows at a time
  const out = [];
  for (;;) {
    const page = await db(`${query}&order=id&limit=1000&offset=${out.length}`);
    out.push(...(page || []));
    if (!page || page.length < 1000) return out;
  }
}
/** Everything queued or live on ALL of the owner's accounts, with just what the duplicate check needs. */
async function activeListings(user) {
  const rows = await allRows(`listings?${mine(user)}&status=in.(${L.ACTIVE.join(',')})&select=id,account_id,status,title,supplier_id,supplier_sku,data->code,data->own_sku`);
  return rows.map(({ code, own_sku, ...r }) => ({ ...r, data: { code, own_sku } }));
}
const getSuppliers = user => db(`suppliers?${mine(user)}&select=id,name,agreement_note,agreement_date`);
const isUnlocked = async user => !!(await db(`lister_unlock?${mine(user)}&select=unlocked_at`))?.length;
async function getSettings(user, account) {
  const s = (await db(`lister_settings?${mine(user, account)}&select=payment_policy_id,return_policy_id,fulfillment_policy_id,location_key,daily_limit`))?.[0] || {};
  if (!s.payment_policy_id || !s.return_policy_id || !s.fulfillment_policy_id || !s.location_key) {
    throw fail(409, `Choose the payment, return and shipping policies and the ship-from place for ${account.name} under Publishing settings first.`, 'settings');
  }
  return s;
}

/** Turns what the database refused into something the owner can act on. */
function explain(err) {
  const c = err.dbCode;
  if (['PGRST205', 'PGRST204', '42P01', '42703', '42501'].includes(c)) return fail(503, 'This page needs the database upgrade first.', 'needs_upgrade');
  if (c === '23505') return fail(409, 'The same product is already queued or live on one of your accounts.', 'not_ready');
  if (c === '23514' || c === 'FL002') return fail(409, 'This can\'t go live: it has to be in hand, or come from a supplier with an agreement on file. Amazon items have to be in hand.', 'not_ready');
  if (c === 'FL003') return firstListing();
  if (c === 'FL004') return dailyLimit();
  return err;
}
const firstListing = () => fail(409, 'Publish one listing first. After you have looked at it on eBay you can unlock the rest.', 'first_listing');
const dailyLimit = (name = 'this account', n) => fail(409, `The daily limit for ${name} is reached${n ? ` (${n} in 24 hours)` : ''}. The rest stays in the queue.`, 'daily_limit');

// ── Checks ────────────────────────────────────────────────────
const photoProof = (user, account, url) => sign({ u: user.id, a: account.id, p: url });
/** Every reason this listing may not go live. others: queued and live listings on all accounts. */
function whyNot(user, account, row, suppliers, others) {
  const out = L.problems(row, suppliers.find(s => s.id === row.supplier_id));
  // Only pictures that came in through the photo action below, where the owner confirmed they may use them.
  const ours = p => { const v = verifySigned(p?.proof); return v && v.u === user.id && v.a === account.id && v.p === p.url; };
  if ((row.data?.photos || []).some(p => !ours(p))) out.push('One of the photos was not added here. Remove it and add your own photo again.');
  const twin = L.duplicates(row, others)[0];
  if (twin) out.push(`"${twin.title}" is already ${twin.status === 'live' ? 'live' : 'in the queue'} ${twin.account_id === account.id ? 'on this account' : 'on another of your accounts'} with ${twin.why}. eBay allows one listing per product.`);
  return out;
}

// ── Actions ───────────────────────────────────────────────────
async function setup({ user, account }) {
  const { access } = await openConnection(user, account, { selling: true });
  let optIn = false;
  const policies = async (kind, list, id) => {
    try {
      const r = await ebay(access, `/sell/account/v1/${kind}?marketplace_id=${MARKET}`);
      return (r[list] || []).filter(p => !p.categoryTypes?.length || p.categoryTypes.some(c => c.name === 'ALL_EXCLUDING_MOTORS_VEHICLES')).map(p => ({ id: p[id], name: p.name }));
    } catch (err) {   // eBay answers 400 when the account doesn't use business policies yet
      if (err.ebayStatus !== 400) throw err;
      optIn = true; return [];
    }
  };
  const [payment, returns, shipping, places] = await Promise.all([
    policies('payment_policy', 'paymentPolicies', 'paymentPolicyId'),
    policies('return_policy', 'returnPolicies', 'returnPolicyId'),
    policies('fulfillment_policy', 'fulfillmentPolicies', 'fulfillmentPolicyId'),
    ebay(access, `${INVENTORY}/location?limit=100`),
  ]);
  const locations = (places.locations || []).filter(l => l.merchantLocationStatus !== 'DISABLED').map(l => {
    const a = l.location?.address || {};
    return { key: l.merchantLocationKey, name: [l.name, [a.city, a.stateOrProvince, a.postalCode].filter(Boolean).join(', ')].filter(Boolean).join(' · ') || l.merchantLocationKey };
  });
  return { payment, returns, shipping, locations, optIn };
}

async function location({ user, account, body }) {
  const postal = String(body.postal || '').trim();
  if (!/^\d{5}(-\d{4})?$/.test(postal)) throw fail(400, 'Type a US ZIP code, for example 10001.');
  const { access } = await openConnection(user, account, { selling: true });
  const key = 'flipledger' + postal.replace('-', '');   // eBay doesn't let a place's address change, so one per ZIP
  try {
    await ebay(access, `${INVENTORY}/location/${key}`, { method: 'POST', body: {
      name: 'Ship from ' + postal, locationTypes: ['WAREHOUSE'], merchantLocationStatus: 'ENABLED', location: { address: { postalCode: postal, country: 'US' } },
    } });
  } catch (err) { if (err.ebayStatus !== 409 && !err.ebayIds?.includes(25803)) throw err; }   // it was already there
  return { key };
}

async function categories({ body }) {
  const q = L.fit(body.q, 200);
  if (q.length < 2) throw fail(400, 'Add a title first, so eBay can suggest a category.');
  const r = await ebay(await ebayAppToken(), `/commerce/taxonomy/v1/category_tree/0/get_category_suggestions?q=${encodeURIComponent(q)}`);   // tree 0 = EBAY_US
  return { categories: (r.categorySuggestions || []).slice(0, 6).map(s => ({
    id: s.category.categoryId, name: [...(s.categoryTreeNodeAncestors || []).map(a => a.categoryName).reverse(), s.category.categoryName].join(' > '),
  })) };
}

async function category({ body }) {
  const id = String(body.id || '');
  if (!/^\d{1,10}$/.test(id)) throw fail(400, 'Choose a category.');
  const token = await ebayAppToken();
  const [aspects, policies] = await Promise.all([
    ebay(token, `/commerce/taxonomy/v1/category_tree/0/get_item_aspects_for_category?category_id=${id}`),
    ebay(token, `/sell/metadata/v1/marketplace/${MARKET}/get_item_condition_policies?filter=${encodeURIComponent(`categoryIds:{${id}}`)}`)
      .catch(() => ({})),   // the page then offers every condition and eBay checks it
  ]);
  const allowed = policies.itemConditionPolicies?.find(p => p.categoryId === id)?.itemConditions || [];
  return {
    aspects: (aspects.aspects || []).map(a => ({
      name: a.localizedAspectName, required: !!a.aspectConstraint?.aspectRequired, pick: a.aspectConstraint?.aspectMode === 'SELECTION_ONLY',
      recommended: a.aspectConstraint?.aspectUsage === 'RECOMMENDED', values: (a.aspectValues || []).slice(0, 150).map(v => v.localizedValue),
    })).sort((a, b) => b.required - a.required || b.recommended - a.recommended).slice(0, 30),
    conditions: allowed.map(c => ({ value: L.CONDITIONS.find(x => x[0] === +c.conditionId)?.[1], name: c.conditionDescription })).filter(c => c.value),
  };
}

async function photo({ user, account, body }) {
  if (body.mine !== true) throw fail(400, 'Confirm that you took these photos or have permission to use them.');
  const base64 = String(body.image || '').replace(/^data:[^,]*,/, '');
  if (base64.length > 4.2e6) throw fail(413, 'That photo is too large. Use one under 3 MB.');
  const bytes = Buffer.from(base64, 'base64');
  const type = bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpeg' : bytes.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : null;
  if (!type) throw fail(400, 'That file is not a JPG or PNG photo.');
  const { access } = await openConnection(user, account, { selling: true });
  const form = new FormData();
  form.append('image', new Blob([bytes], { type: 'image/' + type }), type === 'png' ? 'photo.png' : 'photo.jpg');
  const base = 'https://apim.ebay.com/commerce/media/v1_beta/image/';
  let r = await ebay(access, base + 'create_image_from_file', { method: 'POST', form });
  if (!r.imageUrl && r.location?.startsWith(base)) r = await ebay(access, r.location);
  let host = ''; try { const u = new URL(r.imageUrl); host = u.protocol === 'https:' ? u.hostname : ''; } catch { /* no address */ }
  if (!host.endsWith('.ebayimg.com')) throw fail(502, 'eBay took the photo but did not say where it is. Try again.');
  return { url: r.imageUrl, proof: photoProof(user, account, r.imageUrl), expires: r.expirationDate || null };
}

async function queue({ user, account, body }) {
  const ids = [...new Set(Array.isArray(body.listings) ? body.listings.map(listingId) : [])];
  if (!ids.length || ids.length > 50) throw fail(400, 'Choose 1 to 50 listings at a time.');
  await getSettings(user, account);
  const [rows, suppliers, others, unlocked] = await Promise.all([
    db(`listings?${mine(user, account)}&id=in.(${ids.join(',')})&select=${COLUMNS}`), getSuppliers(user), activeListings(user), isUnlocked(user),
  ]);
  if (rows.length < ids.length) throw fail(404, `One of these listings was not found in ${account.name}. Reload the page.`);
  if (!unlocked && ids.length + others.filter(o => !ids.includes(o.id)).length > 1) throw firstListing();

  const results = [];
  for (const id of ids) {
    const row = rows.find(r => r.id === id);
    if (L.ACTIVE.includes(row.status)) { results.push({ id, ok: true }); continue; }
    if (row.status === 'ended') { results.push({ id, ok: false, problems: ['This listing has ended. Copy it to a new draft to list it again.'] }); continue; }
    const why = whyNot(user, account, row, suppliers, others);
    if (!why.length) {
      try {
        if (!await change(user, id, ['draft', 'failed'], { status: 'queued', last_error: null })) why.push('It changed while it was being checked. Try again.');
      } catch (err) {
        const e = explain(err);
        if (e.code !== 'not_ready') throw e;
        why.push(e.message);
      }
    }
    if (!why.length) others.push({ ...row, status: 'queued' });
    results.push(why.length ? { id, ok: false, problems: why } : { id, ok: true });
  }
  return { results };
}

const html = s => String(s || '').trim().replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/\r?\n/g, '<br>');

/** What eBay is sent, built from the listing only. */
function forEbay(row, settings) {
  const d = row.data, description = html(d.description), aspects = {};
  for (const s of d.specifics || []) {
    const name = String(s.name || '').trim(), value = String(s.value || '').trim();
    if (name && value) aspects[name] = [...(aspects[name] || []), value];
  }
  const find = n => Object.entries(aspects).find(([k]) => k.toLowerCase() === n)?.[1][0];
  const code = String(d.code || '').toUpperCase().replace(/[\s-]/g, '');
  const codeField = !code ? null : code.length === 12 ? 'upc' : code.length === 10 || /^97[89]/.test(code) ? 'isbn' : 'ean';
  const quantity = Number(row.quantity);
  return {
    item: {
      availability: { shipToLocationAvailability: { quantity } },
      condition: d.condition,
      ...(d.condition_note && !/^(NEW|LIKE_NEW|NEW_OTHER|NEW_WITH_DEFECTS)$/.test(d.condition) ? { conditionDescription: String(d.condition_note).slice(0, 1000) } : {}),
      product: {
        title: row.title.trim(), description: description.length <= 4000 ? description : undefined, aspects, imageUrls: d.photos.map(p => p.url),
        ...(find('brand') && find('mpn') ? { brand: find('brand'), mpn: find('mpn') } : {}),
        ...(codeField ? { [codeField]: [code] } : {}),
      },
    },
    offer: {
      availableQuantity: quantity, categoryId: d.category.id, listingDescription: description, listingDuration: 'GTC',
      includeCatalogProductDetails: false,   // eBay must not add its own text or stock photos to what the owner reviewed
      listingPolicies: { paymentPolicyId: settings.payment_policy_id, returnPolicyId: settings.return_policy_id, fulfillmentPolicyId: settings.fulfillment_policy_id },
      merchantLocationKey: settings.location_key,
      pricingSummary: { price: { currency: 'USD', value: Number(row.price).toFixed(2) } },
    },
  };
}

/** Creates or updates the item and its one offer. Returns the offer id. Nothing is for sale yet. */
async function prepareOffer(access, row, settings, offer) {
  const { item, offer: details } = forEbay(row, settings);
  await ebay(access, `${INVENTORY}/inventory_item/${row.sku}`, { method: 'PUT', body: item });
  if (!offer) {
    try {
      return (await ebay(access, `${INVENTORY}/offer`, { method: 'POST', body: { sku: row.sku, marketplaceId: MARKET, format: 'FIXED_PRICE', ...details } })).offerId;
    } catch (err) {   // another call may have made it a moment ago
      offer = await findOffer(access, row.sku).catch(() => null);
      if (!offer) throw err;
    }
  }
  if (!onSale(offer)) await ebay(access, `${INVENTORY}/offer/${offer.offerId}`, { method: 'PUT', body: details });
  return offer.offerId;
}

const liveAnswer = row => ({ id: row.id, status: 'live', listingId: row.ebay_listing_id, link: L.ebayLink(row.ebay_listing_id), publishedAt: row.published_at });

async function recordLive(user, account, row, access, offerId, ebayId) {
  if (!/^\d+$/.test(String(ebayId || ''))) throw fail(503, 'eBay did not give the listing number yet. Try again in a moment.', 'temporary');
  const now = new Date().toISOString();
  const saved = await change(user, row.id, ['queued', 'publishing'], { status: 'live', ebay_listing_id: String(ebayId), ebay_offer_id: String(offerId), published_at: now, last_error: null });
  if (saved) return liveAnswer(saved);
  const current = await getListing(user, account, row.id);
  if (current.status === 'live') return liveAnswer(current);   // another call got here first
  // "End all listings" was pressed while eBay was still working on it: take it down again.
  const record = { ebay_listing_id: String(ebayId), ebay_offer_id: String(offerId), published_at: now };
  try { await withdraw(access, row.sku, offerId); }
  catch (err) {
    await change(user, row.id, ['draft', 'failed', 'ended'], { ...record, status: 'failed', last_error: 'This went live after it was stopped and could not be ended. Press "End all listings" again.' });
    throw fail(409, `"${row.title}" went live after you stopped it and could not be ended (${err.message}). Press "End all listings" again.`, 'not_queued');
  }
  await change(user, row.id, ['draft', 'failed', 'ended'], { ...record, status: 'ended', ended_at: now, last_error: null });
  throw fail(409, `"${row.title}" was stopped, so it was ended again right away.`, 'not_queued');
}

async function publish({ user, account, body }) {
  const row = await getListing(user, account, body.listing);
  if (row.status === 'live') return liveAnswer(row);
  const movedOn = async () => {   // stopped, or another call finished it first
    const now = await getListing(user, account, row.id);
    if (now.status === 'live') return liveAnswer(now);
    throw fail(409, `"${row.title}" is not in the queue any more, so it was not published.`, 'not_queued');
  };
  if (!['queued', 'publishing'].includes(row.status)) return movedOn();
  const settings = await getSettings(user, account);
  const { access } = await openConnection(user, account, { selling: true });

  // An earlier call may have been cut off after eBay had already published it.
  let offer = await findOffer(access, row.sku);
  if (onSale(offer)) return recordLive(user, account, row, access, offer.offerId, offer.listing.listingId);

  const [suppliers, active, unlocked, recent] = await Promise.all([
    getSuppliers(user), activeListings(user), isUnlocked(user),
    db(`listings?${mine(user, account)}&published_at=gt.${encodeURIComponent(new Date(Date.now() - 864e5).toISOString())}&select=id`),
  ]);
  const others = active.filter(o => o.id !== row.id);
  const why = whyNot(user, account, row, suppliers, others);
  if (offer?.listing?.listingStatus === 'EBAY_ENDED') why.push('eBay ended this listing itself. Find out why in your eBay messages before you list it again.');
  if (why.length) {
    await change(user, row.id, ['queued', 'publishing'], { status: 'failed', last_error: why.join(' ') });
    throw fail(422, why.join(' '), 'not_ready');
  }
  if (!unlocked && others.some(o => o.status !== 'queued')) throw firstListing();
  let limit = settings.daily_limit || L.DEFAULT_DAILY;
  if (user.user_metadata?.fl_warmup?.[account.id] === true) {   // the owner's switch under Publishing settings
    const before = await allRows(`listings?${mine(user, account)}&published_at=not.is.null&select=id,published_at`);
    limit = globalThis.FLStore.warmLimit(before.map(r => r.published_at), limit);
  }
  const used = new Set([...recent.map(r => r.id), ...others.filter(o => o.account_id === account.id && o.status === 'publishing').map(o => o.id)]);
  used.delete(row.id);
  if (used.size >= limit) throw dailyLimit(account.name, limit);

  // The database checks the lock, the limit and the supplier once more here.
  if (!await change(user, row.id, ['queued', 'publishing'], { status: 'publishing', last_error: null })) return movedOn();

  let offerId, ebayId;
  try {
    offerId = await prepareOffer(access, row, settings, offer);
    // Saves the offer number, and doubles as the last look at whether "End all listings" was pressed.
    if (!await change(user, row.id, ['publishing'], { ebay_offer_id: String(offerId) })) return await movedOn();
    ebayId = (await ebay(access, `${INVENTORY}/offer/${offerId}/publish`, { method: 'POST' })).listingId;
    if (!ebayId) throw fail(503, 'eBay did not say whether it was published.', 'temporary');
  } catch (err) {
    if (err.code === 'not_queued') throw err;
    // An error can still mean it went through, so ask eBay before believing it.
    let looked = true;
    offer = await findOffer(access, row.sku).catch(() => { looked = false; return null; });
    if (onSale(offer)) { offerId = offer.offerId; ebayId = offer.listing.listingId; }
    else {
      // Not sure = it stays "publishing" and the next try starts by looking at eBay again.
      const unsure = !looked || err.code !== 'ebay_refused' && err.code !== 'ebay_auth';
      await change(user, row.id, ['publishing'], { status: unsure ? 'publishing' : 'failed', last_error: err.message });
      throw err;
    }
  }
  return recordLive(user, account, row, access, offerId, ebayId);
}

async function unlock({ user, account, body }) {
  const row = await getListing(user, account, body.listing);
  if (row.status !== 'live' || !row.ebay_listing_id) throw fail(409, 'There is no live listing to approve yet. Publish one first.');
  if (body.looked !== true) throw fail(400, 'Look at the listing on eBay first.');
  await db('lister_unlock?on_conflict=user_id', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { user_id: user.id, first_listing_id: row.id } });
  return { unlocked: true };
}

/** Step 1 of the emergency stop: nothing new goes out, and the page learns what to end. Ending is one call per listing. */
async function endAll({ user, account }) {
  await db(`listings?${mine(user, account)}&status=eq.queued`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'draft' } });
  const select = '&select=id,title,status,ebay_listing_id';
  const [live, unsure] = await Promise.all([
    allRows(`listings?${mine(user, account)}&status=in.(live,publishing)${select}`),
    // Drafts and failed ones eBay has already seen: normally not for sale, but this is the moment to be certain.
    allRows(`listings?${mine(user, account)}&status=in.(draft,failed)&ebay_offer_id=not.is.null${select}`),
  ]);
  return { listings: [...live, ...unsure].map(r => ({ id: r.id, title: r.title, status: r.status, listingId: r.ebay_listing_id })) };
}

async function end({ user, account, body }) {
  const row = await getListing(user, account, body.listing);
  if (row.status === 'ended') return { id: row.id, result: 'already_ended' };
  if (!row.ebay_offer_id && !['live', 'publishing'].includes(row.status)) return { id: row.id, result: 'never_live' };
  const { access } = await openConnection(user, account, { selling: true });
  const offer = await findOffer(access, row.sku), live = onSale(offer);
  if (!offer && row.status === 'live') {
    throw fail(409, 'eBay does not know this listing under the eBay login that is connected now, so it could not be ended here. Check it on eBay.', 'not_found');
  }
  if (live) await withdraw(access, row.sku, offer.offerId);
  if (live || row.status === 'live') {
    await change(user, row.id, ['live', 'publishing', 'queued', 'draft', 'failed'], {
      status: 'ended', ended_at: new Date().toISOString(), last_error: null,
      ...(live ? { ebay_listing_id: offer.listing?.listingId || row.ebay_listing_id, ebay_offer_id: offer.offerId } : {}),
    });
  } else if (row.status === 'publishing') {
    await change(user, row.id, ['publishing'], { status: 'failed', last_error: 'Stopped before it went live.' });
  }
  return { id: row.id, result: live ? 'ended' : row.status === 'live' ? 'already_ended' : 'never_live', checkAgain: row.status === 'publishing' };
}

const PUBLIC = { categories, category };                                            // no account needed
const ACTIONS = { setup };                                                          // reads one account
const NAMED = { location, photo, queue, publish, unlock, end_all: endAll, end };    // changes something: the account's name has to match

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = await requireUser(req);
    const body = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body) || {};
    const has = set => Object.hasOwn(set, String(body.action));
    if (has(PUBLIC)) return res.status(200).json(await PUBLIC[body.action]({ user, body }));
    if (!has(ACTIONS) && !has(NAMED)) throw fail(400, 'Unknown action.');
    const account = await requireAccount(user.id, body.account);
    if (has(NAMED) && body.name !== account.name) {
      throw fail(409, `You confirmed "${String(body.name || '').slice(0, 40)}", but this account is called "${account.name}". Nothing was changed. Reload the page and check which account you are on.`, 'account_name');
    }
    res.status(200).json(await (ACTIONS[body.action] || NAMED[body.action])({ user, account, body }));
  } catch (err) { sendError(res, explain(err)); }
}
