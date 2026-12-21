/**
 * Supplier price and stock checks for live wholesale listings.
 *
 * POST /api/monitor  (Authorization: Bearer <FlipLedger session token>)
 * Body: { action, account: "<FlipLedger account id>", … }
 *   check           { csv, supplierId }   checks now: every supplier with a feed link, or one supplier's uploaded list
 *   auto            { on }                daily check on or off
 *   limits          { listingId, … }      the owner's limits for one listing
 *   approve_change, dismiss_change  { changeId }   one suggestion
 *   approve, dismiss                { runId }      a safety stop. approve may have to be called again while "left" > 0
 *
 * GET /api/monitor  (Authorization: Bearer <CRON_SECRET>)
 *   The daily run, started by Vercel. Takes the account that has waited longest first and stops in time,
 *   so whatever is left comes first on the next run.
 *
 * Prices are only suggested while AUTO_PRICE_CHANGES in public/orders-core.js is false: the owner clicks, then it is sent.
 *
 * The safety stop is a row in monitor_runs that is not 'ok' and not resolved. Everything here that
 * changes a listing looks for it first, and the browser can't write to that table.
 */
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import { BlockList, isIPv4, isIPv6 } from 'node:net';
import { requireUser } from './_lib/ebay.js';
import { db, eq, fail, openConnection, requireAccount } from './_lib/connections.js';
import { answerError, dbAll, ebayCall, inList } from './ebay-orders.js';
import '../public/profit-core.js';
import '../public/orders-core.js';

const FL = globalThis.FLOrders;
export const config = { maxDuration: 60 };
/** The switch in orders-core.js. An object, so test/ can also try the automatic path. No request can change it. */
export const rules = { autoPrices: FL.AUTO_PRICE_CHANGES };
const START_UNTIL = 20e3, APPLY_UNTIL = 35e3;   // from the start of the request: no new account, no new batch after this
const LEASE = 90e3;                             // longer than a request can run
const DAILY_GAP = 20 * 36e5;
const TOO_OLD = 48 * 36e5;                      // supplier numbers are not trusted for longer than this
const MAX_A_DAY = 5;                            // changes per listing. eBay stops at 250
const FEED_SECONDS = 15, FEED_BYTES = 10e6, FILE_CHARS = 3e6;
const UPSERT = 'resolution=merge-duplicates,return=minimal', QUIET = 'return=minimal', ROWS = 'return=representation';

const iso = (ms = Date.now()) => new Date(ms).toISOString();
const own = (user, account) => `user_id=${eq(user.id)}&account_id=${eq(account.id)}`;
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const before = (column, when) => 'or=' + encodeURIComponent(`(${column}.is.null,${column}.lt."${when}")`);

// ── Reading a supplier's feed link ──────────────────────────

const closed = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) closed.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) closed.addSubnet(net, bits, 'ipv6');
const internet6 = new BlockList();
internet6.addSubnet('2000::', 3, 'ipv6');   // the only IPv6 range in public use, so ::1, fc00::, fe80:: and ::ffff:10.0.0.1 are out
export const isPublic = ip => (isIPv6(ip) ? internet6.check(ip, 'ipv6') && !closed.check(ip, 'ipv6') : isIPv4(ip) && !closed.check(ip, 'ipv4'));

/** The two things that touch the network. test/ replaces them. */
export const net = {
  lookup: host => dns.lookup(host, { all: true }),
  // Connects to the address that was checked, instead of looking the name up a second time.
  open: (url, address, signal) => new Promise((ok, no) => {
    https.get(url, {
      agent: false, signal, headers: { Accept: 'text/csv, text/plain;q=0.9, */*;q=0.1', 'Accept-Encoding': 'identity', 'User-Agent': 'FlipLedger' },
      lookup: (host, opts, cb) => (opts.all ? cb(null, [address]) : cb(null, address.address, address.family)),
    }, ok).on('error', no);
  }),
};

export async function readLink(link) {
  const signal = AbortSignal.timeout(FEED_SECONDS * 1000);
  const late = new Promise((_, no) => signal.addEventListener('abort', () => no(fail(504, `The feed link took longer than ${FEED_SECONDS} seconds.`))));
  late.catch(() => {});
  let url;
  try { url = new URL(link); } catch { throw fail(400, 'The feed link is not a valid address.'); }
  for (let hop = 0; hop <= 3; hop++) {
    if (url.protocol !== 'https:' || url.port || url.username || url.password) throw fail(400, 'The feed link has to be a normal https:// address.');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    let addresses;
    try { addresses = await Promise.race([net.lookup(host), late]); }
    catch (err) { throw err.status ? err : fail(502, 'The feed link\'s website was not found.'); }
    if (!addresses.length || !addresses.every(a => isPublic(a.address))) throw fail(400, 'The feed link points to a private or local address, so it was not opened.');
    let res;
    try { res = await Promise.race([net.open(url, addresses.find(a => a.family === 4) || addresses[0], signal), late]); }
    catch (err) { throw err.status ? err : fail(502, 'The feed link could not be opened.'); }
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
      res.destroy();
      try { url = new URL(res.headers.location, url); } catch { throw fail(502, 'The feed link leads to an address that is not valid.'); }
      continue;
    }
    if (res.statusCode !== 200) { res.destroy(); throw fail(502, `The feed link answered with error ${res.statusCode}.`); }
    if (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity') { res.destroy(); throw fail(502, 'The feed link sent a compressed file. Ask the supplier for a plain CSV.'); }
    const parts = []; let size = 0;
    try {
      for await (const part of res) {
        size += part.length;
        if (size > FEED_BYTES) { res.destroy(); throw fail(413, `The feed is larger than ${FEED_BYTES / 1e6} MB.`); }
        parts.push(part);
      }
    } catch (err) { throw err.status ? err : signal.aborted ? fail(504, `The feed link took longer than ${FEED_SECONDS} seconds.`) : fail(502, 'The feed link broke off halfway.'); }
    return Buffer.concat(parts).toString('utf8');
  }
  throw fail(502, 'The feed link redirects too many times.');
}

// ── One thing at a time per account ─────────────────────────

async function withLease(user, account, work) {
  const mine = own(user, account), until = iso(Date.now() + LEASE);
  await db('monitor_settings?on_conflict=user_id,account_id', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { user_id: user.id, account_id: account.id } });
  const got = await db(`monitor_settings?${mine}&${before('busy_until', iso())}`, { method: 'PATCH', prefer: ROWS, body: { busy_until: until } });
  if (!got?.length) throw fail(409, `${account.name} is already being checked or updated. Try again in a minute.`, 'busy');
  try { return await work(); }
  finally { await db(`monitor_settings?${mine}&busy_until=${eq(until)}`, { method: 'PATCH', prefer: QUIET, body: { busy_until: null } }).catch(() => {}); }
}

const openStop = async (user, account) => (await db(`monitor_runs?${own(user, account)}&status=neq.ok&resolved_at=is.null&select=*`))?.[0] || null;
async function refuseIfStopped(user, account) {
  if (await openStop(user, account)) throw fail(409, `Updates for ${account.name} are stopped. Look at the alert on this page first.`, 'stopped');
}

// ── Changing listings on eBay ───────────────────────────────

const LISTING = 'id,title,sku,price,quantity,cost,data,status,fulfillment,supplier_id,supplier_sku,ebay_offer_id';
const mark = (user, ids, body) => db(`listing_changes?user_id=${eq(user.id)}&id=${inList(ids)}`, { method: 'PATCH', prefer: QUIET, body });
const same = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) < 0.005);

/** Why a change that was worked out earlier should not be made any more, or ''. */
function whyNotNow(c, l, limits, timesToday) {
  if (!l || l.status !== 'live') return 'The listing is no longer live.';
  if (!l.ebay_offer_id) return 'FlipLedger has no eBay offer number for this listing.';
  if (Date.now() - Date.parse(c.created_at) > TOO_OLD) return 'More than 2 days old. Check again.';
  if (!same(l.price, c.old_price) || !same(l.quantity ?? null, c.old_quantity)) return 'The listing was changed in the meantime. Check again.';
  if (c.new_price !== null && !FL.withinLimits(c.new_price, limits.supplier_price ?? c.supplier_price, limits)) return 'Outside your limits now.';
  if (c.new_quantity > 0 && limits.supplier_stock === 0) return 'The supplier is out of stock again.';
  if (timesToday >= MAX_A_DAY) return `Already changed ${MAX_A_DAY} times in a day. Try tomorrow.`;
  return '';
}
function request(c, l) {
  const offer = { offerId: l.ebay_offer_id };
  if (c.new_price !== null) offer.price = { currency: 'USD', value: Number(c.new_price).toFixed(2) };
  if (c.new_quantity === null) return { offers: [offer] };
  // eBay shows the lower of these two, so both have to change.
  return { sku: l.sku, shipToLocationAvailability: { quantity: c.new_quantity }, offers: [{ ...offer, availableQuantity: c.new_quantity }] };
}
async function saveListing(user, listingId, price, quantity) {
  const body = { updated_at: iso() };
  if (price !== null) body.price = price;
  if (quantity !== null) body.quantity = quantity;
  await db(`listings?user_id=${eq(user.id)}&id=${eq(listingId)}`, { method: 'PATCH', prefer: QUIET, body });
}

/** Sends changes to eBay, 25 at a time. Safe to repeat: a change is claimed in the database before it is sent. */
async function apply(user, account, changes, until) {
  const out = { applied: 0, failed: 0, left: 0, error: '' };
  let access;
  for (const part of chunks(changes, 25)) {
    if (Date.now() > until) { out.left += part.length; continue; }
    const ids = inList(part.map(c => c.listing_id));
    const [listings, limitRows, sent] = await Promise.all([
      db(`listings?${own(user, account)}&id=${ids}&select=${LISTING}`),
      db(`monitor_items?user_id=${eq(user.id)}&listing_id=${ids}&select=*`),
      db(`listing_changes?user_id=${eq(user.id)}&listing_id=${ids}&sent_at=gt.${iso(Date.now() - 864e5)}&select=listing_id`),
    ]);
    const listing = new Map(listings.map(l => [l.id, l]));
    const ready = [];
    for (const c of part) {
      const l = listing.get(c.listing_id), limits = FL.limitsFor(l, limitRows.find(r => r.listing_id === c.listing_id));
      const why = whyNotNow(c, l, limits, sent.filter(s => s.listing_id === c.listing_id).length);
      if (!why) { ready.push(c); continue; }
      await mark(user, [c.id], { status: 'failed', error: why });
      out.failed++; out.error = why;
    }
    if (!ready.length) continue;
    access ??= (await openConnection(user, account, { selling: true })).access;

    // Remember the quantity to go back to, before it becomes 0.
    const emptied = ready.filter(c => c.new_quantity === 0 && c.old_quantity !== 0);
    if (emptied.length) {
      await db('monitor_items?on_conflict=user_id,listing_id', { method: 'POST', prefer: UPSERT, body: emptied.map(c => ({ user_id: user.id, listing_id: c.listing_id, account_id: account.id, restock_quantity: c.old_quantity || 1 })) });
    }
    const claimed = await db(`listing_changes?user_id=${eq(user.id)}&id=${inList(ready.map(c => c.id))}&status=in.(suggested,held)`, { method: 'PATCH', prefer: ROWS, body: { status: 'applying', sent_at: iso() } });
    if (!claimed.length) continue;

    let answers;
    try {
      answers = (await ebayCall(access, 'POST', '/sell/inventory/v1/bulk_update_price_quantity', { requests: claimed.map(c => request(c, listing.get(c.listing_id))) }, account)).data.responses || [];
    } catch (err) {
      // If eBay may have taken them, they stay 'applying' and settle() asks eBay the next time.
      if (!err.unsure) await mark(user, claimed.map(c => c.id), { status: 'failed', error: err.message });
      throw err;
    }
    const good = [];
    for (const c of claimed) {
      const a = answers.find(x => String(x.offerId) === String(listing.get(c.listing_id).ebay_offer_id));
      if (a && a.statusCode >= 200 && a.statusCode < 300) { good.push(c); continue; }
      const why = a?.errors?.[0]?.longMessage || a?.errors?.[0]?.message || 'eBay did not confirm this change.';
      await mark(user, [c.id], { status: 'failed', error: 'eBay said: ' + why.slice(0, 300) });
      out.failed++; out.error = 'eBay said: ' + why.slice(0, 300);
    }
    await Promise.all(good.map(c => saveListing(user, c.listing_id, c.new_price, c.new_quantity)));
    if (good.length) await mark(user, good.map(c => c.id), { status: 'applied', error: null });
    out.applied += good.length;
  }
  return out;
}

/** Changes that were sent but never confirmed (cut off, or eBay went silent): ask eBay what the listing says now. */
async function settle(user, account) {
  const open = await db(`listing_changes?${own(user, account)}&status=eq.applying&select=*`);
  if (!open?.length) return;
  const { access } = await openConnection(user, account, { selling: true });
  const listings = await db(`listings?${own(user, account)}&id=${inList(open.map(c => c.listing_id))}&select=${LISTING}`);
  for (const c of open) {
    const l = listings.find(x => x.id === c.listing_id);
    let offer = null;
    if (l?.ebay_offer_id) {
      try { offer = (await ebayCall(access, 'GET', `/sell/inventory/v1/offer/${encodeURIComponent(l.ebay_offer_id)}`, undefined, account)).data; }
      catch (err) { if (err.status !== 404) throw err; }
    }
    if (!offer) { await mark(user, [c.id], { status: 'failed', error: 'The listing was not found on eBay.' }); continue; }
    const price = parseFloat(offer.pricingSummary?.price?.value), quantity = offer.availableQuantity;
    const took = (c.new_price === null || same(price, c.new_price)) && (c.new_quantity === null || (c.new_quantity === 0) === (quantity === 0));
    await saveListing(user, l.id, Number.isFinite(price) ? price : null, Number.isInteger(quantity) ? quantity : null);
    await mark(user, [c.id], took ? { status: 'applied', error: null } : { status: 'failed', error: 'eBay did not take this change.' });
  }
}

// ── A check ─────────────────────────────────────────────────

async function addRun(user, account, run) {
  const row = { user_id: user.id, id: crypto.randomUUID(), account_id: account.id, ...run };
  await db('monitor_runs', { method: 'POST', prefer: QUIET, body: row });
  return row;
}

async function check(user, account, { source, csv, supplierId, started }) {
  return withLease(user, account, async () => {
    await refuseIfStopped(user, account);
    const base = { source, live: 0, watched: 0 };
    try {
      return await checkNow(user, account, { csv, supplierId, started, base });
    } catch (err) {
      if (err.dbCode || ['nothing', 'upgrade'].includes(err.code)) throw err;
      if (!err.status) console.error('Supplier check:', err);
      const reason = err.status ? err.message : 'Something went wrong during the check.';
      await addRun(user, account, { ...base, status: 'failed', code: 'error', reason });
      return { status: 'failed', reason };
    }
  });
}

async function checkNow(user, account, { csv, supplierId, started, base }) {
  const live = await dbAll(`listings?${own(user, account)}&status=eq.live&select=${LISTING}&order=id`);
  const wholesale = live.filter(l => l.fulfillment === 'wholesale' && l.supplier_id && (!supplierId || l.supplier_id === supplierId));
  if (!wholesale.length) throw fail(400, `${account.name} has no live wholesale listings${supplierId ? ' from this supplier' : ''} to check yet.`, 'nothing');
  const all = await db(`suppliers?user_id=${eq(user.id)}&id=${inList([...new Set(wholesale.map(l => l.supplier_id))])}&select=id,name,feed_url`);
  const suppliers = csv === undefined ? all.filter(s => s.feed_url) : all;
  if (!suppliers.length) throw fail(400, 'None of these suppliers has a feed link. Upload their price list instead.', 'nothing');
  const watched = wholesale.filter(l => suppliers.some(s => s.id === l.supplier_id));
  Object.assign(base, { live: live.length, watched: watched.length });

  const last = await db(`supplier_feeds?user_id=${eq(user.id)}&supplier_id=${inList(suppliers.map(s => s.id))}&select=supplier_id,row_count`);
  const feeds = new Map();
  const wrong = (await Promise.all(suppliers.map(async s => {
    try {
      const feed = FL.readFeed(csv ?? await readLink(s.feed_url));
      feeds.set(s.id, feed);
      const wanted = watched.filter(l => l.supplier_id === s.id && l.supplier_sku).map(l => l.supplier_sku);
      const bad = FL.checkFeed(feed, { wanted, lastRows: last.find(r => r.supplier_id === s.id)?.row_count });
      return bad && { ...bad, supplier: s, rows: feed.rows };
    } catch (err) {
      if (!err.status) throw err;
      return { code: 'link', text: err.message, supplier: s, rows: 0 };
    }
  }))).find(Boolean);
  if (wrong) {   // one list that can't be trusted stops everything: change nothing
    const reason = `${wrong.supplier.name}'s list: ${wrong.text}`;
    await addRun(user, account, { ...base, status: 'failed', code: wrong.code, reason, data: { supplier_id: wrong.supplier.id, rows: wrong.rows } });
    return { status: 'failed', reason };
  }
  await settle(user, account);

  // settle() may have corrected prices and quantities.
  const fresh = new Map((await dbAll(`listings?${own(user, account)}&status=eq.live&select=id,price,quantity&order=id`)).map(l => [l.id, l]));
  const current = watched.filter(l => fresh.has(l.id)).map(l => ({ ...l, ...fresh.get(l.id) }));
  const limits = new Map((await dbAll(`monitor_items?${own(user, account)}&select=*&order=listing_id`)).map(r => [r.listing_id, r]));
  const plan = FL.planChanges({ watched: current, limits, feeds, live: live.length, autoPrices: rules.autoPrices });

  const at = iso();
  for (const part of chunks(plan.seen, 200)) {
    await db('monitor_items?on_conflict=user_id,listing_id', { method: 'POST', prefer: UPSERT, body: part.map(s => ({ user_id: user.id, account_id: account.id, ...s, seen_at: at })) });
  }
  await db('supplier_feeds?on_conflict=user_id,supplier_id', { method: 'POST', prefer: UPSERT, body: suppliers.map(s => ({ user_id: user.id, supplier_id: s.id, row_count: feeds.get(s.id).rows, checked_at: at })) });
  for (const part of chunks(plan.seen, 100)) {
    await db(`listing_changes?user_id=${eq(user.id)}&listing_id=${inList(part.map(s => s.listing_id))}&status=eq.suggested`, { method: 'PATCH', prefer: QUIET, body: { status: 'replaced' } });
  }

  const runId = crypto.randomUUID(), auto = new Set();
  const changes = plan.changes.map(({ auto: byItself, ...c }) => {
    const row = { user_id: user.id, id: crypto.randomUUID(), account_id: account.id, run_id: runId, ...c, status: plan.stop ? 'held' : 'suggested', created_at: at };
    if (byItself && (rules.autoPrices || row.new_price === null)) auto.add(row.id);
    return row;
  });
  for (const part of chunks(changes, 200)) await db('listing_changes', { method: 'POST', prefer: QUIET, body: part });
  const run = { ...base, id: runId, wanted: changes.length };
  if (plan.stop) {
    const reason = `It wanted to change ${changes.length} of ${live.length} live listings. More than ${plan.limit} at once is not normal.`;
    await addRun(user, account, { ...run, status: 'stopped', code: 'too_many', reason });
    return { status: 'stopped', reason, wanted: changes.length };
  }
  await addRun(user, account, { ...run, status: 'ok' });
  let done;
  try { done = await apply(user, account, changes.filter(c => auto.has(c.id)), started + APPLY_UNTIL); }
  catch (err) {
    if (err.dbCode) throw err;
    const reason = err.status ? err.message : 'Something went wrong while updating eBay.';
    if (!err.status) console.error('Supplier check:', err);
    await db(`monitor_runs?user_id=${eq(user.id)}&id=${eq(runId)}`, { method: 'PATCH', prefer: QUIET, body: { status: 'failed', code: 'ebay', reason } });
    return { status: 'failed', reason };
  }
  return { status: 'ok', checked: current.length, applied: done.applied, failed: done.failed, suggested: changes.length - auto.size + done.left };
}

// ── What the owner decides ──────────────────────────────────

const resolve = (user, run, resolution) => db(`monitor_runs?user_id=${eq(user.id)}&id=${eq(run.id)}`, { method: 'PATCH', prefer: QUIET, body: { resolved_at: iso(), resolution } });
async function stopFor(user, account, runId) {
  const run = await openStop(user, account);
  if (!run || run.id !== runId) throw fail(409, 'This alert was already dealt with. Reload the page.');
  return run;
}

const approve = (user, account, b, started) => withLease(user, account, async () => {
  const run = await stopFor(user, account, b.runId);
  if (run.code === 'small') {   // the owner says the shorter list is right
    await db('supplier_feeds?on_conflict=user_id,supplier_id', { method: 'POST', prefer: UPSERT, body: { user_id: user.id, supplier_id: run.data.supplier_id, row_count: Math.max(1, run.data.rows), checked_at: iso() } });
    await resolve(user, run, 'approved');
    return { applied: 0, failed: 0, left: 0 };
  }
  if (run.status !== 'stopped') throw fail(400, 'There is nothing to approve here. Dismiss it and check again.');
  if (Date.now() - Date.parse(run.created_at) > TOO_OLD) throw fail(409, 'This is more than 2 days old. Dismiss it and check again.');
  await settle(user, account);
  const held = await dbAll(`listing_changes?${own(user, account)}&run_id=${eq(run.id)}&status=eq.held&select=*&order=id`);
  const done = await apply(user, account, held, started + APPLY_UNTIL);
  if (!done.left) await resolve(user, run, 'approved');
  return done;
});

const dismiss = (user, account, b) => withLease(user, account, async () => {
  const run = await stopFor(user, account, b.runId);
  await db(`listing_changes?${own(user, account)}&run_id=${eq(run.id)}&status=eq.held`, { method: 'PATCH', prefer: QUIET, body: { status: 'dismissed' } });
  await resolve(user, run, 'dismissed');
  return { ok: true };
});

const oneChange = b => { if (!/^[0-9a-f-]{36}$/i.test(String(b.changeId || ''))) throw fail(400, 'Choose a suggestion first.'); return eq(b.changeId); };
const approveChange = (user, account, b, started) => withLease(user, account, async () => {
  const id = oneChange(b);
  await refuseIfStopped(user, account);
  await settle(user, account);
  const rows = await db(`listing_changes?${own(user, account)}&id=${id}&status=eq.suggested&select=*`);
  if (!rows?.length) throw fail(409, 'This suggestion was already dealt with. Reload the page.');
  const done = await apply(user, account, rows, started + APPLY_UNTIL);
  if (!done.applied) throw fail(409, done.error || 'Nothing was changed. Try again.');
  return done;
});
async function dismissChange(user, account, b) {
  await db(`listing_changes?${own(user, account)}&id=${oneChange(b)}&status=eq.suggested`, { method: 'PATCH', prefer: QUIET, body: { status: 'dismissed' } });
  return { ok: true };
}

async function limits(user, account, b) {
  if (!/^[0-9a-f-]{36}$/i.test(String(b.listingId || ''))) throw fail(400, 'Choose a listing first.');
  if (b.mode === 'auto' && !rules.autoPrices) throw fail(400, 'Automatic price changes are switched off because of eBay\'s rules. Price changes always ask you first.', 'auto_off');
  const amount = (v, name, max) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Math.round(Number(v) * 100) / 100;
    if (!Number.isFinite(n) || n < 0 || n > max) throw fail(400, `${name} has to be a number from 0 to ${max}.`);
    return n;
  };
  const row = {
    mode: b.mode === 'auto' ? 'auto' : 'ask', min_profit: amount(b.minProfit, 'Minimum profit', 100000), max_price: amount(b.maxPrice, 'Highest price', 100000) || null,
    ship_cost: amount(b.shipCost, 'Supplier shipping', 100000), ship_charged: amount(b.shipCharged, 'Shipping the buyer pays', 100000) || 0, ad_pct: amount(b.adPct, 'Ad rate', 100) || 0,
  };
  if (row.mode === 'auto' && (row.min_profit === null || row.max_price === null)) throw fail(400, 'Automatic needs both a minimum profit and a highest price.');
  const found = await db(`listings?${own(user, account)}&id=${eq(b.listingId)}&select=id`);
  if (!found?.length) throw fail(404, `That listing was not found in ${account.name}. Reload the page.`);
  await db('monitor_items?on_conflict=user_id,listing_id', { method: 'POST', prefer: UPSERT, body: { user_id: user.id, listing_id: b.listingId, account_id: account.id, ...row, updated_at: iso() } });
  return { ok: true };
}

async function auto(user, account, b) {
  await db('monitor_settings?on_conflict=user_id,account_id', { method: 'POST', prefer: UPSERT, body: { user_id: user.id, account_id: account.id, auto_check: b.on === true, updated_at: iso() } });
  return { on: b.on === true };
}

// ── Daily run ───────────────────────────────────────────────

function fromVercel(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const hash = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(hash(req.headers?.authorization || ''), hash(`Bearer ${secret}`));
}

async function daily(started) {
  const out = { checked: 0, skipped: 0, more: false };
  for (;;) {
    const due = `auto_check=is.true&${before('last_checked_at', iso(started - DAILY_GAP))}`;
    const [next] = await db(`monitor_settings?${due}&order=last_checked_at.asc.nullsfirst&limit=1&select=user_id,account_id`) || [];
    if (!next) return out;
    if (Date.now() - started > START_UNTIL) return { ...out, more: true };
    // Marked before the work starts: a second run at the same moment, or one bad account, can't hold up the rest.
    const user = { id: next.user_id };
    const mine = await db(`monitor_settings?${own(user, { id: next.account_id })}&${due}`, { method: 'PATCH', prefer: ROWS, body: { last_checked_at: iso() } });
    if (!mine?.length) continue;
    try {
      const account = await requireAccount(user.id, next.account_id);
      const r = await check(user, account, { source: 'daily', started });
      if (r.status === 'ok') out.checked++; else out.skipped++;
    } catch (err) {
      if (!['stopped', 'nothing', 'busy'].includes(err.code)) console.error('Daily check:', err.message);
      out.skipped++;
    }
  }
}

export default async function handler(req, res) {
  const started = Date.now();
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      if (!fromVercel(req)) return res.status(401).json({ error: 'Not allowed.' });
      return res.status(200).json(await daily(started));
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const user = await requireUser(req);
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const account = await requireAccount(user.id, b.account);
    const run = {
      check: () => {
        if (b.csv === undefined) return check(user, account, { source: 'button', started });
        if (typeof b.csv !== 'string' || b.csv.length > FILE_CHARS) throw fail(413, 'That file is too large. Keep it under 3 MB.');
        if (!/^[0-9a-f-]{36}$/i.test(String(b.supplierId || ''))) throw fail(400, 'Choose which supplier this list is from.');
        return check(user, account, { source: 'file', csv: b.csv, supplierId: b.supplierId, started });
      },
      auto: () => auto(user, account, b),
      limits: () => limits(user, account, b),
      approve: () => approve(user, account, b, started),
      dismiss: () => dismiss(user, account, b),
      approve_change: () => approveChange(user, account, b, started),
      dismiss_change: () => dismissChange(user, account, b),
    }[b.action];
    if (!run) throw fail(400, 'Unknown action.');
    res.status(200).json(await run());
  } catch (err) { answerError(res, err); }
}
