/**
 * POST /api/ebay-disconnect  (Authorization: Bearer <FlipLedger session token>)
 * Body: { account: "<FlipLedger account id>" }
 * Deletes that account's stored eBay connection and token. Sales are not touched.
 */
import { requireUser, sendError } from './_lib/ebay.js';
import { deleteConnection, requireAccount } from './_lib/connections.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = await requireUser(req);
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const account = await requireAccount(user.id, body.account);
    await deleteConnection(user.id, account.id);
    res.status(200).json({ ok: true });
  } catch (err) { sendError(res, err); }
}
