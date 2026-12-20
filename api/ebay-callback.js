/**
 * GET /api/ebay-callback?code=…&state=…
 * Set this URL as the "auth accepted URL" of the RuName in the eBay developer portal.
 * Swaps the one-time code for a long-lived refresh token, encrypts it (bound to the
 * FlipLedger user who started the sign-in) and hands it back to the app in the URL
 * fragment. The app stores it on the user's account; the server keeps nothing.
 */
import { ebayToken, encrypt, verifySigned, ebayConfig } from './_lib/ebay.js';

function back(res, hash) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.writeHead(302, { Location: '/#' + hash });
  res.end();
}

export default async function handler(req, res) {
  const { code, state, error } = req.query || {};
  if (error || !code) return back(res, 'ebay_error=' + encodeURIComponent(error || 'eBay sign-in was cancelled'));
  const st = verifySigned(state);
  if (!st?.u || !(st.exp > Date.now())) return back(res, 'ebay_error=' + encodeURIComponent('Sign-in link expired. Try Connect eBay again.'));
  try {
    const { ruName } = ebayConfig();
    const tok = await ebayToken({ grant_type: 'authorization_code', code: String(code), redirect_uri: ruName });
    if (!tok.refresh_token) throw new Error('eBay did not return a refresh token');
    const expires = Date.now() + (tok.refresh_token_expires_in || 0) * 1000;
    const blob = encrypt({ u: st.u, rt: tok.refresh_token, x: expires });
    return back(res, 'ebay_connected=' + blob + '&ebay_exp=' + expires);
  } catch (err) {
    console.error('eBay callback error:', err);
    return back(res, 'ebay_error=' + encodeURIComponent(err.message || 'eBay sign-in failed'));
  }
}
