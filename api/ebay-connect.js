/**
 * GET /api/ebay-connect  (Authorization: Bearer <FlipLedger session token>)
 * Returns { url } — the eBay sign-in page that lets FlipLedger read orders and earnings.
 * eBay sends the seller back to /api/ebay-callback afterwards.
 */
import crypto from 'node:crypto';
import { EBAY_SCOPES, ebayConfig, requireUser, sign, sendError } from './_lib/ebay.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { clientId, ruName } = ebayConfig();
    const user = await requireUser(req);
    const state = sign({ u: user.id, exp: Date.now() + 15 * 60 * 1000, n: crypto.randomBytes(8).toString('hex') });
    const url = 'https://auth.ebay.com/oauth2/authorize?' + new URLSearchParams({
      client_id: clientId,
      redirect_uri: ruName,
      response_type: 'code',
      scope: EBAY_SCOPES.join(' '),
      state,
      prompt: 'login',
    }).toString();
    res.status(200).json({ url });
  } catch (err) { sendError(res, err); }
}
