-- FlipLedger research page: saved products, watched sellers, suppliers' search links.
--
-- ADDITIVE ONLY. Creates three new tables and changes nothing that exists.
-- Needs 20261221000000_multiple_ebay_accounts.sql first.
--
-- Run it as one transaction:  begin;  <this file>  commit;

-- ─────────────────────────────────────────────────────────────
-- Products the owner saved: what it is, where it could be bought, and the last
-- active eBay price seen (never a sold price).
-- account_id may be empty: research isn't always for one account. If an account is
-- deleted, its research stays and simply no longer belongs to an account.
-- ─────────────────────────────────────────────────────────────
create table public.research_items (
  user_id         uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id              uuid        not null default gen_random_uuid(),
  account_id      uuid,
  title           text        not null check (char_length(btrim(title)) between 1 and 300),
  phrase          text        check (char_length(phrase) <= 200),
  source          text        not null default 'other' check (source in ('amazon', 'ebay', 'other')),
  source_url      text        check (char_length(source_url) <= 2000 and source_url ~* '^https?://'),
  image_url       text        check (char_length(image_url) <= 2000 and image_url ~* '^https?://'),
  cost            numeric     check (cost >= 0),
  shipping_cost   numeric     check (shipping_cost >= 0),
  target_price    numeric     check (target_price >= 0),
  confidence      text        not null default 'unsure' check (confidence in ('exact', 'likely', 'unsure')),
  note            text        check (char_length(note) <= 2000),
  ebay_item_id    text        check (ebay_item_id ~ '^[0-9]{9,15}$'),
  last_price      numeric     check (last_price >= 0),
  last_checked_at timestamptz,                       -- empty when the price came from a file
  data            jsonb       not null default '{}' check (jsonb_typeof(data) = 'object'),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id) on delete set null (account_id),
  -- eBay bans shipping an Amazon purchase straight to a buyer. The lister goes by "source",
  -- so a product with an Amazon link can't be saved as anything else.
  constraint research_items_amazon_marked check (
    source = 'amazon' or source_url is null
    or source_url !~* '^https?://([a-z0-9-]+\.)*(amazon\.[a-z.]+|amzn\.(to|com|eu|asia)|a\.co)(:[0-9]+)?([/?#]|$)')
);
create index research_items_by_account on public.research_items (user_id, account_id, created_at desc);

-- ─────────────────────────────────────────────────────────────
-- eBay sellers the owner wants to look at again.
-- ─────────────────────────────────────────────────────────────
create table public.research_sellers (
  user_id         uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id              uuid        not null default gen_random_uuid(),
  account_id      uuid,
  seller          text        not null check (char_length(btrim(seller)) between 1 and 64),
  note            text        check (char_length(note) <= 500),
  last_checked_at timestamptz,
  data            jsonb       not null default '{}' check (jsonb_typeof(data) = 'object'),  -- last search words and listing count
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (user_id, id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id) on delete set null (account_id)
);
create unique index research_sellers_once on public.research_sellers (user_id, lower(btrim(seller)));

-- ─────────────────────────────────────────────────────────────
-- Search links of the owner's suppliers, e.g. https://supplier.example/search?q={q}
-- ─────────────────────────────────────────────────────────────
create table public.research_sources (
  user_id      uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id           uuid        not null default gen_random_uuid(),
  name         text        not null check (char_length(btrim(name)) between 1 and 40),
  url_template text        not null check (char_length(url_template) <= 500 and url_template ~* '^https?://[a-z0-9.-]+(:[0-9]+)?[/?].*\{q\}'),
  created_at   timestamptz not null default now(),
  primary key (user_id, id)
);

-- ─────────────────────────────────────────────────────────────
-- Row Level Security: each user sees and changes only their own rows.
-- The server doesn't touch these tables, so it gets no rights on them.
-- ─────────────────────────────────────────────────────────────
alter table public.research_items   enable row level security;
alter table public.research_sellers enable row level security;
alter table public.research_sources enable row level security;

create policy "own rows" on public.research_items   for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.research_sellers for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.research_sources for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.research_items, public.research_sellers, public.research_sources from public, anon, authenticated;
grant select, insert, update, delete on public.research_items, public.research_sellers, public.research_sources to authenticated;
