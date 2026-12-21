/**
 * GET /api/ebay-callback?code=…&state=…
 * Set this URL as the "auth accepted URL" of the RuName in the eBay developer portal.
 * Swaps the one-time code for a long-lived refresh token and stores it, encrypted, for the
 * FlipLedger account that started the sign-in. The browser only gets told which account it was.
 */
import { STATE_COOKIE, ebayConfig, ebayToken, verifySigned } from './_lib/ebay.js';
import { ebayIdentity, requireAccount, saveConnection } from './_lib/connections.js';

export default async function handler(req, res) {
  const { code, state, error } = req.query || {};
  const st = verifySigned(state);
  const back = params => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Set-Cookie', `${STATE_COOKIE}=; Path=/api; Max-Age=0; HttpOnly; Secure; SameSite=Lax`);
    res.writeHead(302, { Location: '/#' + new URLSearchParams(params) });
    res.end();
  };
  const problem = message => back({ ebay_error: message, ...(st?.a ? { account: st.a } : {}) });

  if (error || !code) return problem(error || 'eBay sign-in was cancelled');
  const cookie = String(req.headers?.cookie || '').split(/;\s*/).find(c => c.startsWith(STATE_COOKIE + '='))?.slice(STATE_COOKIE.length + 1);
  if (!st?.u || !st.a || !(st.exp > Date.now()) || cookie !== st.n) return problem('Sign-in link expired. Try Connect again.');
  try {
    const { ruName } = ebayConfig();
    const account = await requireAccount(st.u, st.a);
    const tok = await ebayToken({ grant_type: 'authorization_code', code: String(code), redirect_uri: ruName });
    if (!tok.refresh_token) throw new Error('eBay did not return a refresh token');
    const expires = tok.refresh_token_expires_in ? Date.now() + tok.refresh_token_expires_in * 1000 : null;
    await saveConnection(st.u, account.id, tok.refresh_token, expires, await ebayIdentity(tok.access_token));
    return back({ ebay_connected: account.id });
  } catch (err) {
    console.error('eBay callback error:', err);
    return problem(err.message || 'eBay sign-in failed');
  }
}
