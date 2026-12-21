-- FlipLedger Phase 2: the amount on each eBay account's 1099-K, one per account and year.
--
-- ADDITIVE ONLY: one new table and one function. Needs 20261221000000_multiple_ebay_accounts.sql first.
-- (How a shared expense is split, and which sales are transfers, is saved inside the
-- expense and sale records themselves, so those tables don't change.)
--
-- Run it as one transaction:  begin;  <this file>  commit;

create table public.tax_1099k (
  user_id    uuid        not null default auth.uid() references auth.users(id) on delete cascade,
  account_id uuid        not null,
  tax_year   integer     not null check (tax_year between 2000 and 2100),
  gross      numeric     not null check (gross >= 0),   -- box 1a
  updated_at timestamptz not null default now(),
  primary key (user_id, account_id, tax_year),
  foreign key (user_id, account_id) references public.ebay_accounts (user_id, id)
);

alter table public.tax_1099k enable row level security;
create policy "own rows" on public.tax_1099k for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.tax_1099k from public, anon, authenticated;
grant select, insert, update, delete on public.tax_1099k to authenticated;

-- Can this account be removed, or does something still belong to it? Asked before it is removed.
-- It tries, and always undoes it, so tables added later are covered without changing this.
create function public.account_removable(p_account uuid) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.ebay_accounts where user_id = (select auth.uid()) and id = p_account and not is_default;
  raise exception using errcode = 'FL900';
exception
  when sqlstate 'FL900' then return true;
  when foreign_key_violation then return false;
end $$;
revoke execute on function public.account_removable(uuid) from public, anon;
grant  execute on function public.account_removable(uuid) to authenticated;
