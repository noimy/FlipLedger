/**
 * FlipLedger — shared helpers for the eBay connection.
 *
 * Needs three Vercel environment variables (Project → Settings → Environment Variables):
 *   EBAY_CLIENT_ID      App ID (Client ID) of the Production key set
 *   EBAY_CLIENT_SECRET  Cert ID (Client Secret) of the Production key set
 *   EBAY_RUNAME         RuName (eBay Redirect URL name) of the Production key set
 * Storing connections also needs SUPABASE_SECRET_KEY, see connections.js.
 * Optional:
 *   FL_TOKEN_KEY        Secret used to encrypt the stored eBay refresh tokens.
 *                       Defaults to one derived from EBAY_CLIENT_SECRET.
 */
import crypto from 'node:crypto';

// Same public values the browser app uses (index.html). The anon key is public by design.
export const SUPA_URL = process.env.SUPABASE_URL || 'https://uacozrldoipvurjrtipd.supabase.co';
const SUPA_ANON = process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhY296cmxkb2lwdnVyanJ0aXBkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYwMjkxMDUsImV4cCI6MjA5MTYwNTEwNX0.zxQx4_5YTZKzRae8N1V2rQOBiZbCVDoSEKlNDhFi75I';

export const STATE_COOKIE = 'fl_ebay_signin';

export const EBAY_SCOPES = [
  'https://api.ebay.com/oauth/api_scope',
  'https://api.ebay.com/oauth/api_scope/sell.fulfillment.readonly',
  'https://api.ebay.com/oauth/api_scope/sell.finances',
];
/** Extra permissions for listing and shipping. A connection made before these existed has to be made again. */
export const EBAY_SELL_SCOPES = [
  ...EBAY_SCOPES,
  'https://api.ebay.com/oauth/api_scope/sell.inventory',
  'https://api.ebay.com/oauth/api_scope/sell.account',
  'https://api.ebay.com/oauth/api_scope/sell.fulfillment',
];

export function ebayConfig() {
  const clientId = process.env.EBAY_CLIENT_ID;
  const clientSecret = process.env.EBAY_CLIENT_SECRET;
  const ruName = process.env.EBAY_RUNAME;
  if (!clientId || !clientSecret || !ruName) {
    const missing = [!clientId && 'EBAY_CLIENT_ID', !clientSecret && 'EBAY_CLIENT_SECRET', !ruName && 'EBAY_RUNAME'].filter(Boolean);
    const err = new Error(`eBay keys are not set up on the server yet (missing ${missing.join(', ')} in Vercel).`);
    err.status = 503;
    throw err;
  }
  return { clientId, clientSecret, ruName };
}

function keyBytes() {
  const base = process.env.FL_TOKEN_KEY || `${process.env.EBAY_CLIENT_SECRET || ''}:flipledger-ebay-token`;
  return crypto.createHash('sha256').update(base).digest();
}

const b64u = buf => Buffer.from(buf).toString('base64url');

export function sign(obj) {
  const body = b64u(JSON.stringify(obj));
  const mac = crypto.createHmac('sha256', keyBytes()).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function verifySigned(token) {
  const [body, mac] = String(token || '').split('.');
  if (!body || !mac) return null;
  const want = crypto.createHmac('sha256', keyBytes()).update(body).digest('base64url');
  if (want.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
}

export function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyBytes(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return b64u(Buffer.concat([iv, c.getAuthTag(), ct]));
}

export function decrypt(str) {
  try {
    const raw = Buffer.from(String(str || ''), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', keyBytes(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
  } catch { return null; }
}

/** Returns the signed-in FlipLedger (Supabase) user for the request, or throws 401. */
export async function requireUser(req) {
  const auth = req.headers?.authorization || '';
  const jwt = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!jwt) { const e = new Error('Sign in to FlipLedger first.'); e.status = 401; throw e; }
  const r = await fetch(`${SUPA_URL}/auth/v1/user`, { headers: { apikey: SUPA_ANON, Authorization: `Bearer ${jwt}` } });
  if (!r.ok) { const e = new Error('Your FlipLedger sign-in expired. Reload the page.'); e.status = 401; throw e; }
  const user = await r.json();
  if (!user?.id) { const e = new Error('Could not read your FlipLedger account.'); e.status = 401; throw e; }
  return user;
}

export async function ebayToken(params) {
  const { clientId, clientSecret } = ebayConfig();
  const r = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'),
    },
    body: new URLSearchParams(params).toString(),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.error_description || data.error || `eBay sign-in failed (HTTP ${r.status})`);
    e.status = r.status === 400 || r.status === 401 ? 401 : 502;
    e.ebayError = data.error;
    throw e;
  }
  return data;
}

/** Token for eBay's public data (Browse API). Not tied to any seller. Reused until shortly before it expires. */
let appToken = null;
export async function ebayAppToken() {
  if (!appToken || appToken.until < Date.now()) {
    const t = await ebayToken({ grant_type: 'client_credentials', scope: EBAY_SCOPES[0] });
    appToken = { value: t.access_token, until: Date.now() + ((t.expires_in || 7200) - 300) * 1000 };
  }
  return appToken.value;
}

export function sendError(res, err) {
  // An expected error carries a message for the page. It can repeat eBay's own words, which may hold a buyer's address: don't log those.
  if (err.status) console.error('eBay API error:', err.status, err.code || err.ebayError || '');
  else console.error('eBay API error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Server error', code: err.code || err.ebayError || undefined });
}
