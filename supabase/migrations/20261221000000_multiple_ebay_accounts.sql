-- FlipLedger Phase 1: more than one eBay account under one login.
--
-- ADDITIVE ONLY. Creates new tables and two functions. It does not alter, update
-- or delete anything in public.user_data (the old one-row-per-user copy), which
-- stays as it was and can be used as a fallback.
--
-- Data is copied per user, the first time that user opens the new version of the
-- app (public.ledger_open). The copy is checked record by record against
-- user_data and the whole thing is undone if anything differs.
--
-- Run it as one transaction:  begin;  <this file>  commit;

-- ─────────────────────────────────────────────────────────────
-- Accounts
-- ─────────────────────────────────────────────────────────────
create table public.ebay_accounts (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id         uuid        not null default gen_random_uuid(),
  name       text        not null check (char_length(btrim(name)) between 1 and 40),
  color      text        not null check (color ~ '^#[0-9a-f]{6}$'),
  sort       integer     not null default 0,
  is_default boolean     not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
create unique index ebay_accounts_name_once    on public.ebay_accounts (user_id, lower(btrim(name)));
create unique index ebay_accounts_one_default  on public.ebay_accounts (user_id) where is_default;

-- ─────────────────────────────────────────────────────────────
-- Records. "data" is the record exactly as the app stores it; the other columns
-- are worked out from it by the database, so the two can never disagree.
-- (user_id, account_id) points at ebay_accounts, so a record can only ever belong
-- to an account owned by the same user, and an account with records can't be deleted.
-- ─────────────────────────────────────────────────────────────
create table public.sales (
  user_id       uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id            bigint      not null,
  account_id    uuid        not null,
  data          jsonb       not null check (jsonb_typeof(data) = 'object'),
  sale_date     text        generated always as (data->>'date') stored,
  sold          numeric     generated always as (coalesce(nullif(data->>'sold','')::numeric, 0)) stored,
  refund        numeric     generated always as (coalesce(nullif(data->>'refund','')::numeric, 0)) stored,
  salestax      numeric     generated always as (coalesce(nullif(data->>'salestax','')::numeric, 0)) stored,
  txfee         numeric     generated always as (coalesce(nullif(data->>'txfee','')::numeric, 0)) stored,
  adfee         numeric     generated always as (coalesce(nullif(data->>'adfee','')::numeric, 0)) stored,
  otherfee      numeric     generated always as (coalesce(nullif(data->>'otherfee','')::numeric, 0)) stored,
  shipping      numeric     generated always as (coalesce(nullif(data->>'shipping','')::numeric, 0)) stored,
  cogs          numeric     generated always as (coalesce(nullif(data->>'cogs','')::numeric, 0)) stored,
  ebay_order_id text        generated always as (nullif(data->>'ebayOrderId','')) stored,
  updated_at    timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id)
);
create index sales_by_account on public.sales (user_id, account_id, sale_date);
-- The same eBay order can only be logged once, whichever account it is under.
create unique index sales_ebay_order_once on public.sales (user_id, ebay_order_id) where ebay_order_id is not null;

create table public.expenses (
  user_id      uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id           bigint      not null,
  account_id   uuid        not null,
  data         jsonb       not null check (jsonb_typeof(data) = 'object'),
  expense_date text        generated always as (data->>'date') stored,
  category     text        generated always as (data->>'category') stored,
  amount       numeric     generated always as (coalesce(nullif(data->>'amount','')::numeric, 0)) stored,
  updated_at   timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id)
);
create index expenses_by_account on public.expenses (user_id, account_id, expense_date);

create table public.inventory_items (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id         bigint      not null,
  account_id uuid        not null,
  data       jsonb       not null check (jsonb_typeof(data) = 'object'),
  stock      numeric     generated always as (coalesce(nullif(data->>'stock','')::numeric, 0)) stored,
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id)
);
create index inventory_items_by_account on public.inventory_items (user_id, account_id);

-- Stock movements. Several can share one id (same millisecond), so n tells them apart.
create table public.inventory_log (
  user_id    uuid     not null default auth.uid() references auth.users(id) on delete cascade,
  id         bigint   not null,
  n          integer  not null default 0,
  account_id uuid     not null,
  data       jsonb    not null check (jsonb_typeof(data) = 'object'),
  primary key (user_id, id, n),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id)
);
create index inventory_log_by_account on public.inventory_log (user_id, account_id);

-- Money set aside for taxes. One pot for the person, not per eBay account.
create table public.tax_deposits (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id         bigint      not null,
  data       jsonb       not null check (jsonb_typeof(data) = 'object'),
  amount     numeric     generated always as (coalesce(nullif(data->>'amount','')::numeric, 0)) stored,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Empty until the bulk lister (Phase 5) and order pull (Phase 6). Created now so
-- account separation is enforced from the first row.
create table public.listings (
  user_id         uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id              uuid        not null default gen_random_uuid(),
  account_id      uuid        not null,
  ebay_listing_id text,
  sku             text,
  status          text        not null default 'draft',
  data            jsonb       not null default '{}' check (jsonb_typeof(data) = 'object'),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id)
);
create index listings_by_account on public.listings (user_id, account_id);

create table public.orders (
  user_id       uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  ebay_order_id text        not null,
  account_id    uuid        not null,
  data          jsonb       not null default '{}' check (jsonb_typeof(data) = 'object'),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (user_id, ebay_order_id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id)
);
create index orders_by_account on public.orders (user_id, account_id);

create table public.ledger_settings (
  user_id           uuid        primary key default auth.uid() references auth.users(id) on delete cascade,
  tax_rate          numeric     check (tax_rate between 0 and 100),
  copied_at         timestamptz not null default now(),  -- when user_data was copied over
  copied_version_at timestamptz                          -- user_data.updated_at at that moment
);

-- ─────────────────────────────────────────────────────────────
-- eBay connections. The app may see THAT an account is connected and to which
-- eBay username. The tokens live in their own table that only the server can open.
-- ─────────────────────────────────────────────────────────────
create table public.ebay_connections (
  user_id            uuid        not null references auth.users(id) on delete cascade,
  account_id         uuid        not null,
  ebay_username      text,
  ebay_user_key      text,       -- fingerprint of eBay's permanent user id
  refresh_expires_at timestamptz,
  connected_at       timestamptz not null default now(),
  primary key (user_id, account_id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id) on delete cascade
);
-- One eBay login can't be connected to two FlipLedger accounts.
create unique index ebay_connections_login_once on public.ebay_connections (user_id, ebay_user_key) where ebay_user_key is not null;

create table public.ebay_tokens (
  user_id    uuid        not null,
  account_id uuid        not null,
  token_enc  text        not null,   -- AES-256-GCM, key held only by the server
  updated_at timestamptz not null default now(),
  primary key (user_id, account_id),
  foreign key (user_id, account_id) references public.ebay_connections (user_id, account_id) on delete cascade
);

-- ─────────────────────────────────────────────────────────────
-- Row Level Security: each user sees and changes only their own rows.
-- ─────────────────────────────────────────────────────────────
alter table public.ebay_accounts    enable row level security;
alter table public.sales            enable row level security;
alter table public.expenses         enable row level security;
alter table public.inventory_items  enable row level security;
alter table public.inventory_log    enable row level security;
alter table public.tax_deposits     enable row level security;
alter table public.listings         enable row level security;
alter table public.orders           enable row level security;
alter table public.ledger_settings  enable row level security;
alter table public.ebay_connections enable row level security;
alter table public.ebay_tokens      enable row level security;   -- no policy on purpose: server only

create policy "own rows" on public.ebay_accounts   for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.sales           for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.expenses        for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.inventory_items for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.inventory_log   for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.tax_deposits    for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.listings        for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.orders          for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.ledger_settings for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "see own"  on public.ebay_connections for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.ebay_accounts, public.sales, public.expenses, public.inventory_items, public.inventory_log,
              public.tax_deposits, public.listings, public.orders, public.ledger_settings,
              public.ebay_connections, public.ebay_tokens
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.ebay_accounts, public.sales, public.expenses, public.inventory_items, public.inventory_log,
     public.tax_deposits, public.listings, public.orders, public.ledger_settings
  to authenticated;
grant select on public.ebay_connections to authenticated;
grant all on public.ebay_accounts, public.ebay_connections, public.ebay_tokens to service_role;

-- ─────────────────────────────────────────────────────────────
-- ledger_open: everything the app needs, in one consistent read.
-- The first call for a user sets up AirPods + Dropshipping and copies user_data.
-- Runs with the caller's own rights, so the rules above still apply.
-- ─────────────────────────────────────────────────────────────
create function public.ledger_open() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  uid  uuid := auth.uid();
  main uuid;
  src  public.user_data;
  bad  bigint;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ledger:' || uid::text, 0));

  if not exists (select 1 from public.ledger_settings where user_id = uid) then
    insert into public.ebay_accounts (user_id, name, color, sort, is_default)
      values (uid, 'AirPods', '#3d8c6e', 0, true) returning id into main;
    insert into public.ebay_accounts (user_id, name, color, sort)
      values (uid, 'Dropshipping', '#4a74a8', 1);

    select * into src from public.user_data where user_id = uid;

    insert into public.sales (user_id, id, account_id, data)
      select uid, (r->>'id')::numeric::bigint, main, r from jsonb_array_elements(coalesce(src.sales, '[]')) r;
    insert into public.expenses (user_id, id, account_id, data)
      select uid, (r->>'id')::numeric::bigint, main, r from jsonb_array_elements(coalesce(src.expenses, '[]')) r;
    insert into public.inventory_items (user_id, id, account_id, data)
      select uid, (r->>'id')::numeric::bigint, main, r from jsonb_array_elements(coalesce(src.inventory, '[]')) r;
    insert into public.tax_deposits (user_id, id, data)
      select uid, (r->>'id')::numeric::bigint, r from jsonb_array_elements(coalesce(src.deposits, '[]')) r;
    insert into public.inventory_log (user_id, id, n, account_id, data)
      select uid, (r->>'id')::numeric::bigint,
             (row_number() over (partition by (r->>'id')::numeric::bigint order by pos))::int - 1, main, r
      from jsonb_array_elements(coalesce(src.invlog, '[]')) with ordinality as t(r, pos);

    -- Every old record must be in the new tables unchanged, and nothing extra.
    select
        (select count(*) from jsonb_array_elements(coalesce(src.sales, '[]')) r
          where not exists (select 1 from public.sales s where s.user_id = uid and s.account_id = main and s.id = (r->>'id')::numeric and s.data = r))
      + (select count(*) from jsonb_array_elements(coalesce(src.expenses, '[]')) r
          where not exists (select 1 from public.expenses s where s.user_id = uid and s.account_id = main and s.id = (r->>'id')::numeric and s.data = r))
      + (select count(*) from jsonb_array_elements(coalesce(src.inventory, '[]')) r
          where not exists (select 1 from public.inventory_items s where s.user_id = uid and s.account_id = main and s.id = (r->>'id')::numeric and s.data = r))
      + (select count(*) from jsonb_array_elements(coalesce(src.deposits, '[]')) r
          where not exists (select 1 from public.tax_deposits s where s.user_id = uid and s.id = (r->>'id')::numeric and s.data = r))
      + abs(jsonb_array_length(coalesce(src.sales, '[]'))     - (select count(*) from public.sales           where user_id = uid))
      + abs(jsonb_array_length(coalesce(src.expenses, '[]'))  - (select count(*) from public.expenses        where user_id = uid))
      + abs(jsonb_array_length(coalesce(src.inventory, '[]')) - (select count(*) from public.inventory_items where user_id = uid))
      + abs(jsonb_array_length(coalesce(src.deposits, '[]'))  - (select count(*) from public.tax_deposits    where user_id = uid))
      + abs(jsonb_array_length(coalesce(src.invlog, '[]'))    - (select count(*) from public.inventory_log   where user_id = uid))
      into bad;
    if bad <> 0 then raise exception 'Copy check failed (% differences). Nothing was changed.', bad; end if;

    insert into public.ledger_settings (user_id, tax_rate, copied_version_at)
      values (uid, case when src.tax_rate between 0 and 100 then src.tax_rate end, src.updated_at);
  end if;

  return jsonb_build_object(
    'accounts',    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'color', color, 'sort', sort, 'is_default', is_default) order by sort, created_at), '[]') from public.ebay_accounts where user_id = uid),
    'connections', (select coalesce(jsonb_agg(jsonb_build_object('account_id', account_id, 'ebay_username', ebay_username, 'refresh_expires_at', refresh_expires_at, 'connected_at', connected_at)), '[]') from public.ebay_connections where user_id = uid),
    'sales',       (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'account_id', account_id, 'data', data)), '[]') from public.sales where user_id = uid),
    'expenses',    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'account_id', account_id, 'data', data)), '[]') from public.expenses where user_id = uid),
    'inventory',   (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'account_id', account_id, 'data', data)), '[]') from public.inventory_items where user_id = uid),
    'invLog',      (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'n', n, 'account_id', account_id, 'data', data)), '[]') from public.inventory_log where user_id = uid),
    'deposits',    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'data', data)), '[]') from public.tax_deposits where user_id = uid),
    'tax_rate',    (select tax_rate from public.ledger_settings where user_id = uid),
    -- Set when an old, still-open version of the app saved to user_data after the copy.
    'old_copy_changed_at', (select u.updated_at from public.user_data u join public.ledger_settings s using (user_id)
                             where u.user_id = uid and u.updated_at > coalesce(s.copied_version_at, s.copied_at))
  );
end $$;

-- ─────────────────────────────────────────────────────────────
-- ledger_save: saves only the records that changed, all or nothing.
-- { accounts|sales|expenses|inventory|invLog|deposits: { upsert:[…], delete:[…] }, tax_rate }
-- Refuses to delete more than 25 records at once unless the app says it is a
-- deliberate "replace everything" restore.
-- ─────────────────────────────────────────────────────────────
create function public.ledger_save(changes jsonb, allow_bulk_delete boolean default false) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  uid    uuid := auth.uid();
  part   text;
  tbl    text;
  n_gone int := 0;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '28000'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ledger:' || uid::text, 0));
  if not exists (select 1 from public.ledger_settings where user_id = uid) then
    raise exception 'Open the ledger before saving to it';
  end if;

  foreach part in array array['sales','expenses','inventory','deposits'] loop
    n_gone := n_gone + coalesce(jsonb_array_length(changes->part->'delete'), 0);
  end loop;
  if n_gone > 25 and not allow_bulk_delete then
    raise exception 'Stopped: this save would delete % records at once', n_gone;
  end if;

  -- Free up the old names first, so two accounts can swap names in one save.
  update public.ebay_accounts set name = id::text
    where user_id = uid and id in (
      select (r->>'id')::uuid from jsonb_array_elements(coalesce(changes->'accounts'->'upsert', '[]')) r
      union all
      select (v#>>'{}')::uuid from jsonb_array_elements(coalesce(changes->'accounts'->'delete', '[]')) v);
  insert into public.ebay_accounts (user_id, id, name, color, sort)
    select uid, (r->>'id')::uuid, btrim(r->>'name'), lower(r->>'color'), coalesce((r->>'sort')::int, 0)
    from jsonb_array_elements(coalesce(changes->'accounts'->'upsert', '[]')) r
    on conflict (user_id, id) do update
      set name = excluded.name, color = excluded.color, sort = excluded.sort, updated_at = now();

  -- Deletes first, so replacing a record that holds the same eBay order number works.
  foreach part in array array['sales','expenses','inventory','deposits'] loop
    tbl := case part when 'inventory' then 'inventory_items' when 'deposits' then 'tax_deposits' else part end;
    execute format('delete from public.%I where user_id = $1 and id in (select (v#>>''{}'')::numeric::bigint from jsonb_array_elements($2) v)', tbl)
      using uid, coalesce(changes->part->'delete', '[]');
  end loop;
  delete from public.inventory_log l using jsonb_array_elements(coalesce(changes->'invLog'->'delete', '[]')) r
    where l.user_id = uid and l.id = (r->>'id')::numeric::bigint and l.n = coalesce((r->>'n')::int, 0);

  foreach part in array array['sales','expenses','inventory'] loop
    tbl := case part when 'inventory' then 'inventory_items' else part end;
    execute format(
      'insert into public.%I (user_id, id, account_id, data)
         select $1, (r->>''id'')::numeric::bigint, (r->>''account_id'')::uuid, r->''data'' from jsonb_array_elements($2) r
         on conflict (user_id, id) do update set account_id = excluded.account_id, data = excluded.data, updated_at = now()', tbl)
      using uid, coalesce(changes->part->'upsert', '[]');
  end loop;
  insert into public.tax_deposits (user_id, id, data)
    select uid, (r->>'id')::numeric::bigint, r->'data' from jsonb_array_elements(coalesce(changes->'deposits'->'upsert', '[]')) r
    on conflict (user_id, id) do update set data = excluded.data, updated_at = now();
  insert into public.inventory_log (user_id, id, n, account_id, data)
    select uid, (r->>'id')::numeric::bigint, coalesce((r->>'n')::int, 0), (r->>'account_id')::uuid, r->'data'
    from jsonb_array_elements(coalesce(changes->'invLog'->'upsert', '[]')) r
    on conflict (user_id, id, n) do update set account_id = excluded.account_id, data = excluded.data;

  -- Fails (and undoes the whole save) if the account still has records in it.
  delete from public.ebay_accounts
    where user_id = uid and not is_default
      and id in (select (v#>>'{}')::uuid from jsonb_array_elements(coalesce(changes->'accounts'->'delete', '[]')) v);

  if changes ? 'tax_rate' then
    update public.ledger_settings set tax_rate = (changes->>'tax_rate')::numeric where user_id = uid;
  end if;
end $$;

revoke execute on function public.ledger_open()                from public, anon;
revoke execute on function public.ledger_save(jsonb, boolean)  from public, anon;
grant  execute on function public.ledger_open()                to authenticated;
grant  execute on function public.ledger_save(jsonb, boolean)  to authenticated;
