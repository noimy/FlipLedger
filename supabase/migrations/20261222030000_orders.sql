-- FlipLedger orders page: open eBay orders, supplier orders, and checking supplier price and stock.
--
-- ADDITIVE ONLY. Adds three columns to the (empty) orders table and creates new tables.
-- Needs 20261221000000_multiple_ebay_accounts.sql and the lister's migration
-- (public.suppliers and the listing columns) first.
--
-- The browser may only READ these tables. Everything in them is written by the server
-- (api/ebay-orders.js, api/monitor.js), so nothing can be marked as sent to eBay, and the
-- safety stop can't be lifted, by writing to a table directly.
--
-- Run it as one transaction:  begin;  <this file>  commit;

-- ─────────────────────────────────────────────────────────────
-- Open orders. "data" holds dates, amounts and items. Never the buyer's name, address,
-- phone or email: those are asked from eBay at the moment a supplier order is made.
-- ─────────────────────────────────────────────────────────────
alter table public.orders add column if not exists status    text        not null default 'open' check (status in ('open', 'done'));
alter table public.orders add column if not exists ship_by   timestamptz;
alter table public.orders add column if not exists shipments jsonb       not null default '[]';   -- tracking sent to eBay: [{ carrier, number, items, at }]
create index if not exists orders_open on public.orders (user_id, account_id, ship_by) where status = 'open';

-- ─────────────────────────────────────────────────────────────
-- What was ordered from a supplier: one row per item of an eBay order. The primary key is
-- what stops a second supplier order, on a double click or from a second device.
-- ─────────────────────────────────────────────────────────────
create table public.supplier_orders (
  user_id       uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  ebay_order_id text        not null,
  line_item_id  text        not null,
  account_id    uuid        not null,
  supplier_id   uuid        not null,
  supplier_name text        not null,          -- as it was then, also if the supplier is renamed or removed later
  listing_id    uuid,
  supplier_sku  text        not null,
  title         text        not null default '',
  quantity      integer     not null check (quantity > 0),
  unit_cost     numeric     check (unit_cost >= 0),
  method        text        not null default 'csv' check (method in ('csv', 'api')),
  confirmed_at  timestamptz not null default now(),
  primary key (user_id, ebay_order_id, line_item_id),
  foreign key (user_id, ebay_order_id) references public.orders (user_id, ebay_order_id),
  foreign key (user_id, account_id)    references public.ebay_accounts (user_id, id)
);
create index supplier_orders_by_account on public.supplier_orders (user_id, account_id, confirmed_at desc);

-- ─────────────────────────────────────────────────────────────
-- Per account: is the daily check on, and when things last ran.
-- ─────────────────────────────────────────────────────────────
create table public.monitor_settings (
  user_id          uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  account_id       uuid        not null,
  auto_check       boolean     not null default false,
  last_checked_at  timestamptz,
  busy_until       timestamptz,                 -- one check at a time per account
  orders_pulled_at timestamptz,
  updated_at       timestamptz not null default now(),
  primary key (user_id, account_id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id) on delete cascade
);
create index monitor_settings_due on public.monitor_settings (last_checked_at nulls first) where auto_check;

-- Size of each supplier's last good list. A list that is suddenly much shorter is not trusted.
create table public.supplier_feeds (
  user_id     uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  supplier_id uuid        not null,
  row_count   integer     not null check (row_count > 0),
  checked_at  timestamptz not null default now(),
  primary key (user_id, supplier_id)
);

-- ─────────────────────────────────────────────────────────────
-- Per listing: the owner's limits, and what the supplier said last.
-- ─────────────────────────────────────────────────────────────
create table public.monitor_items (
  user_id          uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  listing_id       uuid        not null,
  account_id       uuid        not null,
  mode             text        not null default 'ask' check (mode in ('ask', 'auto')),
  min_profit       numeric     check (min_profit >= 0),
  max_price        numeric     check (max_price > 0),
  ship_cost        numeric     check (ship_cost >= 0),                           -- what the supplier charges for shipping. Empty: as on the listing
  ship_charged     numeric     not null default 0 check (ship_charged >= 0),     -- what the buyer pays for shipping
  ad_pct           numeric     not null default 0 check (ad_pct between 0 and 100),
  supplier_price   numeric,
  supplier_stock   integer,
  note             text,                                                          -- why the last check could not use this one
  seen_at          timestamptz,
  restock_quantity integer,                                                       -- quantity before it was set to 0
  updated_at       timestamptz not null default now(),
  primary key (user_id, listing_id),
  -- Automatic changes need both limits.
  check (mode = 'ask' or (min_profit is not null and max_price is not null)),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id),
  foreign key (user_id, listing_id) references public.listings (user_id, id) on delete cascade
);

-- ─────────────────────────────────────────────────────────────
-- Every check. A run that is 'stopped' (too many changes) or 'failed' and not yet resolved
-- IS the safety stop: while it is there, the server changes nothing for that account.
-- ─────────────────────────────────────────────────────────────
create table public.monitor_runs (
  user_id     uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id          uuid        not null default gen_random_uuid(),
  account_id  uuid        not null,
  source      text        not null check (source in ('button', 'file', 'daily')),
  status      text        not null check (status in ('ok', 'stopped', 'failed')),
  code        text,                              -- which check failed
  reason      text,
  live        integer     not null default 0,    -- live listings in the account at that moment
  watched     integer     not null default 0,
  wanted      integer     not null default 0,    -- listings it wanted to change
  data        jsonb       not null default '{}' check (jsonb_typeof(data) = 'object'),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolution  text        check (resolution in ('approved', 'dismissed')),
  primary key (user_id, id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id) on delete cascade
);
create index monitor_runs_by_account on public.monitor_runs (user_id, account_id, created_at desc);
create unique index monitor_runs_one_stop on public.monitor_runs (user_id, account_id) where status <> 'ok' and resolved_at is null;

-- ─────────────────────────────────────────────────────────────
-- Changes to listings: waiting for an OK, held by the safety stop, or done. Also the change log.
-- ─────────────────────────────────────────────────────────────
create table public.listing_changes (
  user_id        uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id             uuid        not null default gen_random_uuid(),
  account_id     uuid        not null,
  listing_id     uuid        not null,
  run_id         uuid,
  title          text        not null default '',
  old_price      numeric,
  new_price      numeric     check (new_price > 0),       -- empty: price stays
  old_quantity   integer,
  new_quantity   integer     check (new_quantity >= 0),   -- empty: quantity stays
  supplier_price numeric,
  reason         text        not null default '',
  status         text        not null default 'suggested'
                 check (status in ('suggested', 'held', 'applying', 'applied', 'failed', 'dismissed', 'replaced')),
  error          text,
  created_at     timestamptz not null default now(),
  sent_at        timestamptz,                             -- when it went to eBay
  primary key (user_id, id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id)
);
create index listing_changes_by_account on public.listing_changes (user_id, account_id, created_at desc);
create index listing_changes_sent on public.listing_changes (user_id, listing_id, sent_at desc) where sent_at is not null;
-- A listing never has two changes under way at once.
create unique index listing_changes_one_pending on public.listing_changes (user_id, listing_id) where status in ('suggested', 'held', 'applying');

-- ─────────────────────────────────────────────────────────────
-- Row Level Security, and who may do what: the owner sees their own rows, the server writes them.
-- ─────────────────────────────────────────────────────────────
alter table public.supplier_orders  enable row level security;
alter table public.monitor_settings enable row level security;
alter table public.supplier_feeds   enable row level security;
alter table public.monitor_items    enable row level security;
alter table public.monitor_runs     enable row level security;
alter table public.listing_changes  enable row level security;

create policy "own rows" on public.supplier_orders  for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows" on public.monitor_settings for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows" on public.supplier_feeds   for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows" on public.monitor_items    for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows" on public.monitor_runs     for select to authenticated using ((select auth.uid()) = user_id);
create policy "own rows" on public.listing_changes  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.supplier_orders, public.monitor_settings, public.supplier_feeds,
              public.monitor_items, public.monitor_runs, public.listing_changes
  from public, anon, authenticated;
grant select on public.supplier_orders, public.monitor_settings, public.supplier_feeds,
                public.monitor_items, public.monitor_runs, public.listing_changes
  to authenticated;
grant select, insert, update on public.supplier_orders, public.monitor_settings, public.supplier_feeds,
                                public.monitor_items, public.monitor_runs, public.listing_changes
  to service_role;

-- The orders table was open for writing while it was empty and unused. Only the server fills it.
revoke insert, update, delete on public.orders from authenticated;
grant select, insert, update on public.orders to service_role;

-- The server reads listings and suppliers, and notes the new price and quantity after eBay accepts them.
grant select, update on public.listings  to service_role;
grant select         on public.suppliers to service_role;
