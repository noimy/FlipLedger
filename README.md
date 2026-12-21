# FlipLedger — Deploy Guide

## Step 1 — Deploy to Vercel (free, takes ~2 minutes)

1. Go to **github.com** and create a free account if you don't have one
2. Click **New repository** → name it `flipledger` → set to **Private** → click **Create**
3. Upload these files to the repo (drag & drop works):
   - `public/` (all files)
   - `api/` (all files)
   - `vercel.json`
   - `package.json`
4. Go to **vercel.com** → sign up free with your GitHub account
5. Click **Add New Project** → import your `flipledger` repo
6. Leave all settings as-is → click **Deploy**
7. Done! Vercel gives you a URL like `https://flipledger-abc123.vercel.app`

That URL is your app. Bookmark it — it's always live.

---

## Step 2 — Automatic eBay sync (one-time, ~10 minutes)

Each eBay account in FlipLedger (AirPods, Dropshipping, …) connects to its own eBay login.
FlipLedger reads that account's orders (Fulfillment API) and each order's earnings breakdown
(Finances API) straight from eBay. New orders become sales, labels / ad fees / refunds
that show up later are filled in, and every new sale takes its cost from the **oldest
inventory batch** of that account that still has units (FIFO), so each sale keeps the real cost of the unit.

### 2a. eBay developer keys

1. Sign in at **developer.ebay.com** → **Application Keys** → use (or create) a **Production** key set.
2. Note the **App ID (Client ID)** and **Cert ID (Client Secret)**.
3. Click **User Tokens** → **Get a Token from eBay via Your Application** → **Add eBay Redirect URL**:
   - *Your auth accepted URL*: `https://flipledger-seven.vercel.app/api/ebay-callback`
   - *Your auth declined URL*: `https://flipledger-seven.vercel.app/`
   - Turn on **OAuth**, save, and copy the **RuName** (looks like `Name-Name-FlipLe-abcdefg`).

### 2b. Add them to Vercel

Vercel → the flipledger project → **Settings → Environment Variables** (Production), then redeploy:

| Name | Value |
|---|---|
| `EBAY_CLIENT_ID` | App ID (Client ID) |
| `EBAY_CLIENT_SECRET` | Cert ID (Client Secret) |
| `EBAY_RUNAME` | RuName |
| `SUPABASE_SECRET_KEY` | Supabase → Project Settings → API Keys → **Secret key**. Lets the server store each account's encrypted eBay token where no browser can read it. Never put this key in the code. |

### 2c. Connect

Open FlipLedger (signed in) → **⟳ eBay** → pick the account → **🔗 API Sync** → **Connect … to eBay** →
sign in with that account's eBay login and accept. Do this once per account; the same eBay
login can't be connected to two accounts.
After that it syncs every 30 minutes while FlipLedger is open, or on **Sync now**.
The connection lasts about 18 months; then click Connect again.

How figures map: Sold For = order total (incl. sales tax), Sales Tax = eBay-collected tax,
Transaction Fee = eBay transaction fees, Ad Fee = Ad Fee General, Shipping = label,
Notes = order number. Full refunds: Refund = Sold For and Sales Tax 0. Orders already in
Sale History are matched by order number; sales logged by hand are only changed after you
press **Use eBay** in the review list. A canceled order that never shipped goes back into
the batch it came from.

---

## Step 3 — Database (Supabase)

`supabase/migrations/` holds the tables, access rules and the two functions the app uses.
Run a migration once in the Supabase SQL editor, between `begin;` and `commit;`.
It only adds things: the old `user_data` table is copied from, never changed, and stays as a fallback.

`supabase/tests/` can be run the same way after the migration. Both files undo everything they do:

- `accounts_and_rls.sql`: one login can never see or change another's rows, tokens are server only,
  accounts stay separate, the same eBay order can't be saved twice.
- `copy_check.sql`: compares every total before and after the copy.

## Tests

`npm test` runs the real page script and server functions against a fake database and a fake eBay:
profit math, account separation, tax totals, duplicates, saving and syncing. Nothing to install.

---

## Notes

- **Accounts**: the AirPods | Dropshipping | All toggle filters every page, chart and CSV. ⚙ adds, renames and recolors accounts. Tax Savings, Tax Forms and Backup always cover all of them.
- **Your data** is saved in Supabase under your login, with a copy on the device so it still opens offline. Without a login it stays only in that browser.
- **Photos** are saved with the sale or expense they belong to. **↓ Backup** exports everything and **↑ Import** restores it.
- **COGS** on synced orders comes from your inventory batches (oldest first). Add a batch (✎ on the inventory item → Add batch) whenever you buy more units at a new price.
- The CSV Import tab works without any of this setup — you can always use that as a fallback.
