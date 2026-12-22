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
| `CRON_SECRET` | A long random text (16 characters or more). Only needed for the daily supplier check: Vercel sends it along so nobody else can start one. |
| `ANTHROPIC_API_KEY` | Optional and **paid per use**. Lets the Lister write titles and descriptions with AI. Leave it out and the free builder does it from your facts. |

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
Run each one once in the Supabase SQL editor, between `begin;` and `commit;`, oldest first:

1. `20261221000000_multiple_ebay_accounts.sql`
2. `20261222000000_combined_taxes.sql`
3. `20261222010000_research.sql`
4. `20261222020000_lister.sql`
5. `20261222030000_orders.sql`

They only add things: the old `user_data` table is copied from, never changed, and stays as a fallback.

`supabase/tests/` can be run the same way after the migrations. All three files undo everything they do:

- `accounts_and_rls.sql`: one login can never see or change another's rows, tokens are server only,
  accounts stay separate, the same eBay order can't be saved twice.
- `copy_check.sql`: compares every total before and after the copy.
- `selling_and_taxes.sql`: the same privacy checks for the tax, research, lister and order tables, and the
  publishing rules the database enforces itself (first listing, daily limit, agreements, duplicates).

---

## Step 4 — Selling pages

- **Research**: search eBay or import a CSV, find a match, and save its cost and your confidence in it.
- **Lister**: paste a batch, review it in a table, publish to the account you confirm by name. The first listing goes out
  alone; more than one is only possible after you have looked at it on eBay and unlocked the rest. Publishing settings has a warm-up
  for new accounts: 1 listing on the first day, then 2, 4, 8 and so on. New photos can be put on white by a small free model in the browser.
- **Orders**: orders to ship, tracking, supplier orders as CSV, and price and stock checks of wholesale suppliers.
- **Store Tools**: every live eBay listing, also those not made here. What sold out on Amazon (set to 0 with a click, or by itself
  if you switch that on), products listed twice, and offers to buyers who watch something or have it in the cart.
  To link a listing to Amazon it uses the Amazon link in FlipLedger, or an Amazon number in the SKU on eBay.
- **Chrome extension**: `extension/README.md` explains how to add it to Chrome.

What the app will not do, because eBay does not allow it:

- Publish an Amazon item that is not in hand, or a wholesale item without a supplier agreement on file.
- Publish the same product on two accounts.
- Use live eBay results to suggest prices or score sellers, or change prices by itself. eBay's API license needs its
  written consent for that. The switches are `EBAY_ALLOWS` in `public/research-core.js` and `AUTO_PRICE_CHANGES` in
  `public/orders-core.js`. Leave them off until eBay has agreed in writing.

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
