-- FlipLedger lister: drafts, suppliers, publishing settings and the first-listing lock.
--
-- ADDITIVE ONLY. Adds columns and rules to public.listings, which is still empty, and creates
-- three new tables. No existing column or record is changed.
-- Needs 20261221000000_multiple_ebay_accounts.sql first.
--
-- Run it as one transaction:  begin;  <this file>  commit;

-- ─────────────────────────────────────────────────────────────
-- Suppliers. An agreement is on file when both agreement fields are filled in.
-- ─────────────────────────────────────────────────────────────
create table public.suppliers (
  user_id        uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  id             uuid        not null default gen_random_uuid(),
  name           text        not null check (char_length(btrim(name)) between 1 and 80),
  agreement_note text        check (char_length(agreement_note) <= 2000),
  agreement_date date,
  contact_email  text        check (char_length(contact_email) <= 200),
  order_method   text        not null default 'csv' check (order_method in ('csv', 'api')),
  feed_url       text        check (char_length(feed_url) <= 2000 and feed_url ~* '^https?://'),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  primary key (user_id, id)
);
create unique index suppliers_name_once on public.suppliers (user_id, lower(btrim(name)));

-- ─────────────────────────────────────────────────────────────
-- Publishing settings, one row per eBay account.
-- ─────────────────────────────────────────────────────────────
create table public.lister_settings (
  user_id               uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  account_id            uuid        not null,
  payment_policy_id     text        check (payment_policy_id ~ '^[0-9]{1,30}$'),
  return_policy_id      text        check (return_policy_id ~ '^[0-9]{1,30}$'),
  fulfillment_policy_id text        check (fulfillment_policy_id ~ '^[0-9]{1,30}$'),   -- eBay's name for the shipping policy
  location_key          text        check (char_length(location_key) between 1 and 36),
  daily_limit           integer     not null default 10 check (daily_limit between 1 and 200),
  updated_at            timestamptz not null default now(),
  primary key (user_id, account_id),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id) on delete cascade
);

-- ─────────────────────────────────────────────────────────────
-- First-listing lock. No row = locked: one listing at a time. The server adds the row after the
-- owner has looked at the first live listing and approved it. The app can only read it.
-- ─────────────────────────────────────────────────────────────
create table public.lister_unlock (
  user_id          uuid        primary key references auth.users(id) on delete cascade,
  first_listing_id uuid        not null,
  unlocked_at      timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────
-- Listings
-- ─────────────────────────────────────────────────────────────
alter table public.listings
  add column if not exists title         text,
  add column if not exists price         numeric check (price >= 0),
  add column if not exists quantity      int     check (quantity >= 0),
  add column if not exists cost          numeric check (cost >= 0),
  add column if not exists source        text,
  add column if not exists source_url    text,
  add column if not exists fulfillment   text check (fulfillment in ('in_hand', 'wholesale')),
  add column if not exists supplier_id   uuid,
  add column if not exists supplier_sku  text,
  add column if not exists ebay_offer_id text,
  add column if not exists published_at  timestamptz,
  add column if not exists ended_at      timestamptz,
  add column if not exists last_error    text;

alter table public.listings
  add constraint listings_known_status check (status in ('draft', 'queued', 'publishing', 'live', 'failed', 'ended')),
  -- A supplier that listings point to can't be deleted.
  add constraint listings_supplier foreign key (user_id, supplier_id) references public.suppliers (user_id, id),
  -- eBay bans buying from Amazon after the sale and shipping it to the buyer. So nothing goes live unless it is
  -- in hand, or a chosen supplier ships it and it doesn't come from Amazon. coalesce: "not filled in" counts as no.
  add constraint listings_may_go_live check (
    status not in ('queued', 'publishing', 'live')
    or coalesce(
      fulfillment = 'in_hand'
      or (fulfillment = 'wholesale' and supplier_id is not null
          and coalesce(source, '') !~* 'amazon|amzn'
          and coalesce(source_url, '') !~* '^\s*(https?://)?([a-z0-9-]+\.)*(amazon\.[a-z.]+|amzn\.[a-z]+|a\.co)([/:?#]|\s*$)'),
      false)
  );

create index listings_by_status on public.listings (user_id, status, account_id);
-- The same product can't be queued or live twice, whichever account it is on. The server also looks for
-- titles that are almost the same; these catch two calls arriving at the same moment.
create unique index listings_title_once on public.listings (user_id, lower(btrim(title)))
  where status in ('queued', 'publishing', 'live');
create unique index listings_code_once on public.listings (user_id, ltrim(upper(regexp_replace(data->>'code', '[^0-9A-Za-z]', '', 'g')), '0'))
  where status in ('queued', 'publishing', 'live') and data->>'code' ~ '[1-9A-Za-z]';
create unique index listings_own_sku_once on public.listings (user_id, lower(btrim(data->>'own_sku')))
  where status in ('queued', 'publishing', 'live') and coalesce(btrim(data->>'own_sku'), '') <> '';

-- ─────────────────────────────────────────────────────────────
-- Who may do what to a listing, and when.
--   The app (role authenticated) writes drafts. Only the server moves one towards eBay.
--   The lock, the daily limit and the supplier agreement hold for the server too, even if
--   two calls arrive at once: the advisory lock makes them take turns.
-- Runs with the caller's own rights, so current_user says who is asking.
-- Codes FL001-FL004 are turned into plain messages by api/ebay-list.js.
-- ─────────────────────────────────────────────────────────────
create function public.listings_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  from_app boolean := current_user in ('authenticated', 'anon');
  before   text    := case when tg_op = 'INSERT' then null else old.status end;
begin
  if tg_op = 'DELETE' then
    -- Once eBay has seen it, it stays on record, so "End all listings" can always find it.
    if from_app and (old.status not in ('draft', 'failed') or old.ebay_offer_id is not null) then
      raise exception 'This listing has been sent to eBay and is kept as a record' using errcode = 'FL001';
    end if;
    return old;
  end if;

  new.updated_at := now();
  -- eBay allows letters and digits only. Made from the id, so a repeated call always finds the same eBay offer.
  new.sku := 'FL' || upper(replace(new.id::text, '-', ''));

  if from_app and not (
       (before is null and new.status = 'draft')
    or (before in ('draft', 'failed') and new.status in (before, 'draft'))
    or (before = 'queued' and new.status = 'draft')                       -- taking it out of the queue
  ) then
    raise exception 'Only the server can publish or change a published listing' using errcode = 'FL001';
  end if;

  if new.status in ('queued', 'publishing') and new.status is distinct from before
     and new.fulfillment = 'wholesale' and not exists (
       select 1 from public.suppliers s
       where s.user_id = new.user_id and s.id = new.supplier_id
         and s.agreement_date is not null and btrim(coalesce(s.agreement_note, '')) <> '') then
    raise exception 'The supplier has no agreement on file' using errcode = 'FL002';
  end if;

  if new.status = 'publishing' and before is distinct from 'publishing' then
    perform pg_advisory_xact_lock(hashtextextended('lister:' || new.user_id::text, 0));
    if not exists (select 1 from public.lister_unlock u where u.user_id = new.user_id)
       and exists (select 1 from public.listings l
                   where l.user_id = new.user_id and l.id <> new.id and l.status in ('publishing', 'live')) then
      raise exception 'Bulk publishing is still locked' using errcode = 'FL003';
    end if;
    if (select count(*) from public.listings l
        where l.user_id = new.user_id and l.account_id = new.account_id and l.id <> new.id
          and (l.status = 'publishing' or l.published_at > now() - interval '24 hours'))
       >= coalesce((select s.daily_limit from public.lister_settings s
                    where s.user_id = new.user_id and s.account_id = new.account_id), 10) then
      raise exception 'The daily limit for this account is reached' using errcode = 'FL004';
    end if;
  end if;

  if new.status = 'live' and (before is null or before not in ('queued', 'publishing', 'live') or new.ebay_listing_id is null) then
    raise exception 'A listing can only go live through the queue' using errcode = 'FL001';
  end if;
  return new;
end $$;
create trigger listings_guard before insert or update or delete on public.listings
  for each row execute function public.listings_guard();
revoke execute on function public.listings_guard() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────
-- Row Level Security: each user sees and changes only their own rows.
-- ─────────────────────────────────────────────────────────────
alter table public.suppliers       enable row level security;
alter table public.lister_settings enable row level security;
alter table public.lister_unlock   enable row level security;

create policy "own rows" on public.suppliers       for all    to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own rows" on public.lister_settings for all    to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "see own"  on public.lister_unlock   for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.suppliers, public.lister_settings, public.lister_unlock from public, anon, authenticated;
grant select, insert, update, delete on public.suppliers to authenticated;
grant select, insert, update on public.lister_settings to authenticated;
grant select on public.lister_unlock to authenticated;

-- The app may fill in a draft. It may not write what eBay said (listing number, offer number, dates, errors), the SKU,
-- or move a listing to another account. Which status it may set is decided in listings_guard above.
revoke insert, update on public.listings from authenticated;
grant insert (id, account_id, status, data, title, price, quantity, cost, source, source_url, fulfillment, supplier_id, supplier_sku),
      update (status, data, title, price, quantity, cost, source, source_url, fulfillment, supplier_id, supplier_sku)
  on public.listings to authenticated;

grant select, update on public.listings to service_role;
grant select on public.suppliers, public.lister_settings to service_role;
grant select, insert on public.lister_unlock to service_role;
