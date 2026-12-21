/**
 * FlipLedger: where each eBay account's connection is kept (server only).
 *
 * Tokens are encrypted and stored in public.ebay_tokens, a table the app itself has no
 * access to. Reading it needs one more Vercel environment variable:
 *   SUPABASE_SECRET_KEY   Supabase → Project Settings → API Keys → Secret key
 */
import crypto from 'node:crypto';
import { EBAY_SCOPES, EBAY_SELL_SCOPES, SUPA_URL, decrypt, ebayToken, encrypt } from './ebay.js';

export const fail = (status, message, code) => Object.assign(new Error(message), { status, code });
export const eq = v => 'eq.' + encodeURIComponent(v);

/** Supabase REST call with the server's own key, which skips Row Level Security: always filter by user. */
export async function db(path, { method = 'GET', body, prefer } = {}) {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw fail(503, 'eBay connections are not set up on the server yet (missing SUPABASE_SECRET_KEY in Vercel).');
  const r = await fetch(`${SUPA_URL}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) {
    let e = {}; try { e = JSON.parse(text); } catch { /* not JSON */ }
    console.error('Database error:', r.status, e.code, e.message);
    throw Object.assign(fail(502, 'FlipLedger could not reach its database. Try again in a minute.'), { dbCode: e.code });
  }
  return text ? JSON.parse(text) : null;
}

/** The FlipLedger account with this id, only if it belongs to this user. */
export async function requireAccount(userId, accountId) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(accountId || ''))) throw fail(400, 'Choose which eBay account to use.');
  const rows = await db(`ebay_accounts?user_id=${eq(userId)}&id=${eq(accountId)}&select=id,name,is_default`);
  if (!rows?.length) throw fail(404, 'That account was not found. Reload the page and try again.');
  return rows[0];
}

/** Who this eBay login is: username to show, and a fingerprint of eBay's permanent user id. */
export async function ebayIdentity(accessToken) {
  const r = await fetch('https://api.ebay.com/ws/api.dll', {
    method: 'POST',
    headers: {
      'Content-Type': 'text/xml', 'X-EBAY-API-CALL-NAME': 'GetUser', 'X-EBAY-API-SITEID': '0',
      'X-EBAY-API-COMPATIBILITY-LEVEL': '1489', 'X-EBAY-API-IAF-TOKEN': accessToken,
    },
    body: '<?xml version="1.0" encoding="utf-8"?><GetUserRequest xmlns="urn:ebay:apis:eBLBaseComponents"/>',
  });
  const xml = await r.text();
  const pick = tag => (xml.match(new RegExp(`<${tag}>([^<]+)</${tag}>`)) || [])[1] || null;
  const id = pick('EIASToken') || pick('UserID');
  if (!r.ok || !id) {
    console.error('eBay GetUser:', r.status, pick('ShortMessage'));
    throw fail(502, 'eBay did not say which login this is, so nothing was connected. Try again.');
  }
  return { username: pick('UserID'), key: crypto.createHash('sha256').update(id).digest('hex') };
}

/** Save (or replace) an account's connection. Refuses an eBay login already used by another account. */
export async function saveConnection(userId, accountId, refreshToken, expiresAt, who) {
  const taken = await db(`ebay_connections?user_id=${eq(userId)}&ebay_user_key=${eq(who.key)}&account_id=neq.${encodeURIComponent(accountId)}&select=account_id`);
  if (taken?.length) {
    const other = await db(`ebay_accounts?user_id=${eq(userId)}&id=${eq(taken[0].account_id)}&select=name`);
    throw fail(409, `The eBay login "${who.username}" is already connected to ${other?.[0]?.name || 'another account'}. Sign in to eBay with the other login and try again.`);
  }
  const upsert = 'resolution=merge-duplicates,return=minimal';
  // connected_at is left out on purpose: connecting again keeps the first date, where syncing starts.
  await db('ebay_connections?on_conflict=user_id,account_id', { method: 'POST', prefer: upsert, body: {
    user_id: userId, account_id: accountId, ebay_username: who.username, ebay_user_key: who.key,
    refresh_expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
  } });
  await db('ebay_tokens?on_conflict=user_id,account_id', { method: 'POST', prefer: upsert, body: {
    user_id: userId, account_id: accountId, updated_at: new Date().toISOString(),
    token_enc: encrypt({ u: userId, a: accountId, rt: refreshToken, x: expiresAt }),
  } });
}

export async function deleteConnection(userId, accountId) {   // the token goes with it
  await db(`ebay_connections?user_id=${eq(userId)}&account_id=${eq(accountId)}`, { method: 'DELETE', prefer: 'return=minimal' });
}

/**
 * A fresh eBay access token for one account. Returns { access, expires, moved }.
 * selling: also allow listing and shipping. Throws code 'ebay_scope' if the account was connected before that existed.
 * moved: the connection dated from before there were accounts and has just been put in the
 * table, so the copy in the user's profile can be cleared.
 */
export async function openConnection(user, account, { selling = false } = {}) {
  const rows = await db(`ebay_tokens?user_id=${eq(user.id)}&account_id=${eq(account.id)}&select=token_enc`);
  let conn = rows?.length ? decrypt(rows[0].token_enc) : null;
  if (conn && (conn.u !== user.id || conn.a !== account.id)) conn = null;
  let moved = false;
  if (!rows?.length && account.is_default && user.user_metadata?.ebay_conn) {
    conn = decrypt(user.user_metadata.ebay_conn);
    if (conn?.u !== user.id) conn = null;
    moved = !!conn;
  }
  if (!conn?.rt) throw fail(401, `${account.name} is not connected to eBay. Click Connect.`, 'ebay_auth');

  let access;
  try {
    access = (await ebayToken({ grant_type: 'refresh_token', refresh_token: conn.rt, scope: (selling ? EBAY_SELL_SCOPES : EBAY_SCOPES).join(' ') })).access_token;
  } catch (err) {
    if (selling && err.ebayError === 'invalid_scope') throw fail(403, `Connect ${account.name} to eBay again to allow listing and shipping (⟳ eBay → API Sync → Connect).`, 'ebay_scope');
    if (err.status !== 401) throw err;
    throw fail(401, `${account.name}: the eBay connection expired or was revoked. Connect it again. (${err.message})`, 'ebay_auth');
  }
  if (moved) {
    // Not worth failing a sync over: the old connection still works, so try again next time.
    try { await saveConnection(user.id, account.id, conn.rt, conn.x, await ebayIdentity(access)); }
    catch (err) { console.error('Could not move the old eBay connection:', err.message); moved = false; }
  }
  return { access, expires: conn.x || null, moved };
}
