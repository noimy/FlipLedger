/**
 * GET /api/ebay-connect?account=<FlipLedger account id>  (Authorization: Bearer <FlipLedger session token>)
 * Returns { url }: the eBay sign-in page that lets FlipLedger read that account's orders and earnings, list items and add tracking.
 * eBay sends the seller back to /api/ebay-callback afterwards.
 */
import crypto from 'node:crypto';
import { EBAY_SELL_SCOPES, STATE_COOKIE, ebayConfig, requireUser, sign, sendError } from './_lib/ebay.js';
import { requireAccount } from './_lib/connections.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { clientId, ruName } = ebayConfig();
    const user = await requireUser(req);
    const account = await requireAccount(user.id, req.query?.account);
    const nonce = crypto.randomBytes(16).toString('hex');
    const state = sign({ u: user.id, a: account.id, exp: Date.now() + 15 * 60 * 1000, n: nonce });
    // Ties the sign-in to this browser, so nobody can finish it from a link they sent someone else.
    res.setHeader('Set-Cookie', `${STATE_COOKIE}=${nonce}; Path=/api; Max-Age=900; HttpOnly; Secure; SameSite=Lax`);
    const url = 'https://auth.ebay.com/oauth2/authorize?' + new URLSearchParams({
      client_id: clientId,
      redirect_uri: ruName,
      response_type: 'code',
      scope: EBAY_SELL_SCOPES.join(' '),
      state,
      prompt: 'login',   // always ask which eBay login, even if one is already signed in
    }).toString();
    res.status(200).json({ url });
  } catch (err) { sendError(res, err); }
}
