-- Tests for the 20261222… migrations: 1099-K, research, lister, orders and monitoring.
--
-- Safe to run on the live database: it uses two made-up users and ALWAYS ends in
-- an error on purpose, which undoes everything it did.
--   Success looks like:  ERROR: ALL 37 TESTS PASSED (everything rolled back)
--   Failure looks like:  ERROR: TEST FAILED: <what went wrong>
--
-- In the Supabase SQL editor: paste   begin;   then this file, and run.
-- To test before the migrations are applied:   begin;  <all migrations, oldest first>  <this file>

do $test$
declare
  a uuid := gen_random_uuid();   -- made-up user A
  b uuid := gen_random_uuid();   -- made-up user B
  a_main uuid; a_drop uuid; b_main uuid; spare uuid := gen_random_uuid();
  good uuid := gen_random_uuid(); bare uuid := gen_random_uuid();                       -- suppliers with and without an agreement
  l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid(); l4 uuid := gen_random_uuid(); l5 uuid := gen_random_uuid();
  t text; n bigint; passed int := 0;
  app_writes  text[] := array['tax_1099k','research_items','research_sellers','research_sources','suppliers','lister_settings','listings'];
  server_only text[] := array['lister_unlock','orders','supplier_orders','monitor_settings','supplier_feeds','monitor_items','monitor_runs','listing_changes'];
begin
  -- ── Every table, by what the database itself says ────────────
  select string_agg(c.relname, ', ') into t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if t is not null then raise exception 'TEST FAILED: no Row Level Security on %', t; end if; passed := passed + 1;
  select string_agg(tablename || '.' || policyname, ', ') into t from pg_policies
    where schemaname = 'public' and tablename = any (app_writes || server_only)
      and (coalesce(qual, with_check) !~ 'auth\.uid\(\).*= user_id' or (cmd = 'ALL' and coalesce(with_check, '') !~ 'auth\.uid\(\).*= user_id') or roles <> array['authenticated']::name[]);
  if t is not null then raise exception 'TEST FAILED: rule does not limit to own rows: %', t; end if; passed := passed + 1;
  select string_agg(distinct table_name, ', ') into t from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'PUBLIC') and table_name = any (app_writes || server_only);
  if t is not null then raise exception 'TEST FAILED: signed-out visitors have rights on %', t; end if; passed := passed + 1;
  select string_agg(distinct table_name, ', ') into t from information_schema.role_table_grants where table_schema = 'public' and grantee = 'authenticated' and table_name = any (server_only) and privilege_type <> 'SELECT';
  if t is not null then raise exception 'TEST FAILED: the app can write %', t; end if; passed := passed + 1;

  insert into auth.users (id) values (a), (b);
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.ledger_open();
  select id into b_main from public.ebay_accounts where is_default;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.ledger_open();
  select id into a_main from public.ebay_accounts where is_default;
  select id into a_drop from public.ebay_accounts where not is_default;

  -- ── 1099-K and removing accounts ─────────────────────────────
  insert into public.tax_1099k (account_id, tax_year, gross) values (a_main, 2026, 100), (a_drop, 2026, 50), (a_main, 2025, 7);
  insert into public.tax_1099k (account_id, tax_year, gross) values (a_main, 2026, 120) on conflict (user_id, account_id, tax_year) do update set gross = excluded.gross;
  if (select sum(gross) from public.tax_1099k where tax_year = 2026) <> 170 then raise exception 'TEST FAILED: one 1099-K per account and year'; end if; passed := passed + 1;
  begin insert into public.tax_1099k (account_id, tax_year, gross) values (a_main, 2024, -1);
    raise exception 'TEST FAILED: negative 1099-K amount'; exception when check_violation then passed := passed + 1; end;
  begin insert into public.tax_1099k (account_id, tax_year, gross) values (b_main, 2026, 1);
    raise exception 'TEST FAILED: 1099-K filed under another user''s account'; exception when foreign_key_violation then passed := passed + 1; end;
  if public.account_removable(a_drop) then raise exception 'TEST FAILED: an account with a 1099-K counts as empty'; end if; passed := passed + 1;
  insert into public.ebay_accounts (id, name, color, sort) values (spare, 'Spare', '#112233', 5);
  if not public.account_removable(spare) or not exists (select 1 from public.ebay_accounts where id = spare) then raise exception 'TEST FAILED: an empty account must be removable, and asking must not remove it'; end if; passed := passed + 1;

  -- ── Research ─────────────────────────────────────────────────
  insert into public.research_items (title, account_id, source, source_url) values ('Lamp', spare, 'amazon', 'https://www.amazon.com/dp/B000000000');
  insert into public.research_sellers (seller, account_id) values ('some_shop', a_drop);
  insert into public.research_sources (name, url_template) values ('Wholesaler', 'https://supplier.example/s?q={q}');
  begin insert into public.research_items (title, source, source_url) values ('Lamp', 'other', 'https://smile.amazon.co.uk/dp/B000000000');
    raise exception 'TEST FAILED: an Amazon link saved as something else'; exception when check_violation then passed := passed + 1; end;
  begin insert into public.research_sellers (seller) values (' Some_Shop ');
    raise exception 'TEST FAILED: the same seller twice'; exception when unique_violation then passed := passed + 1; end;
  perform public.ledger_save(jsonb_build_object('accounts', jsonb_build_object('delete', jsonb_build_array(spare))));
  if (select count(*) from public.research_items where account_id is null) <> 1 then raise exception 'TEST FAILED: research must outlive its account'; end if; passed := passed + 1;

  -- ── Lister: what the app may do ──────────────────────────────
  insert into public.suppliers (id, name, agreement_note, agreement_date) values (good, 'Good Wholesale', 'Signed reseller agreement', '2026-01-01'), (bare, 'No Papers', null, null);
  insert into public.lister_settings (account_id, daily_limit) values (a_drop, 2);
  insert into public.listings (id, account_id, status, title, price, quantity, fulfillment, supplier_id, source) values
    (l1, a_drop, 'draft', 'First thing', 20, 1, 'in_hand', null, 'amazon'), (l2, a_drop, 'draft', 'Second thing', 20, 1, 'wholesale', good, 'wholesaler'),
    (l3, a_drop, 'draft', 'Third thing', 20, 1, 'wholesale', good, 'amazon'), (l4, a_drop, 'draft', 'Fourth thing', 20, 1, 'wholesale', bare, 'wholesaler'), (l5, a_main, 'draft', 'first THING ', 20, 1, 'in_hand', null, null);
  if (select sku from public.listings where id = l1) <> 'FL' || upper(replace(l1::text, '-', '')) then raise exception 'TEST FAILED: SKU'; end if; passed := passed + 1;
  foreach t in array array['queued', 'publishing', 'live', 'ended'] loop
    begin update public.listings set status = t where id = l1;
      raise exception 'TEST FAILED: the app can set a listing to %', t;
    exception when sqlstate 'FL001' then null; end;
  end loop; passed := passed + 1;
  begin update public.listings set ebay_listing_id = '1' where id = l1;
    raise exception 'TEST FAILED: the app can write eBay''s listing number'; exception when insufficient_privilege then passed := passed + 1; end;
  begin update public.listings set account_id = a_main where id = l1;
    raise exception 'TEST FAILED: the app can move a listing to another account'; exception when insufficient_privilege then passed := passed + 1; end;
  begin delete from public.suppliers where id = good;
    raise exception 'TEST FAILED: deleted a supplier that listings use'; exception when foreign_key_violation then passed := passed + 1; end;
  begin insert into public.lister_unlock (user_id, first_listing_id) values (a, l1);
    raise exception 'TEST FAILED: the app can lift the first-listing lock'; exception when insufficient_privilege then passed := passed + 1; end;

  -- ── Lister: the rules hold for the server too ────────────────
  execute 'reset role';
  execute 'set local role service_role';
  update public.listings set status = 'queued' where id = l1;
  begin update public.listings set status = 'queued' where id = l3;
    raise exception 'TEST FAILED: Amazon item queued as wholesale'; exception when check_violation then passed := passed + 1; end;
  begin update public.listings set status = 'queued' where id = l4;
    raise exception 'TEST FAILED: supplier without an agreement'; exception when sqlstate 'FL002' then passed := passed + 1; end;
  begin update public.listings set status = 'queued' where id = l5;
    raise exception 'TEST FAILED: the same product queued on two accounts'; exception when unique_violation then passed := passed + 1; end;
  begin update public.listings set status = 'live', ebay_listing_id = '5' where id = l2;
    raise exception 'TEST FAILED: live without the queue'; exception when sqlstate 'FL001' then passed := passed + 1; end;
  update public.listings set status = 'publishing' where id = l1;
  update public.listings set status = 'live', ebay_listing_id = '110000000001', ebay_offer_id = '9', published_at = now() where id = l1;
  update public.listings set status = 'queued' where id = l2;
  begin update public.listings set status = 'publishing' where id = l2;
    raise exception 'TEST FAILED: a second listing went out before the first was approved'; exception when sqlstate 'FL003' then passed := passed + 1; end;
  insert into public.lister_unlock (user_id, first_listing_id) values (a, l1);
  update public.listings set status = 'publishing' where id = l2;
  update public.listings set status = 'live', ebay_listing_id = '110000000002', ebay_offer_id = '10', published_at = now() where id = l2;
  update public.listings set title = 'Third and different', source = 'wholesaler', status = 'queued' where id = l3;
  begin update public.listings set status = 'publishing' where id = l3;
    raise exception 'TEST FAILED: over the daily limit'; exception when sqlstate 'FL004' then passed := passed + 1; end;
  update public.listings set price = 21, quantity = 0 where id = l2;
  if (select price from public.listings where id = l2) <> 21 then raise exception 'TEST FAILED: the server must be able to update a live listing'; end if; passed := passed + 1;

  -- ── Orders and monitoring ────────────────────────────────────
  insert into public.orders (user_id, ebay_order_id, account_id) values (a, '01-00000-00001', a_drop);
  insert into public.supplier_orders (user_id, ebay_order_id, line_item_id, account_id, supplier_id, supplier_name, supplier_sku, quantity) values (a, '01-00000-00001', '1', a_drop, good, 'Good Wholesale', 'X1', 1);
  begin insert into public.supplier_orders (user_id, ebay_order_id, line_item_id, account_id, supplier_id, supplier_name, supplier_sku, quantity) values (a, '01-00000-00001', '1', a_drop, good, 'Good Wholesale', 'X1', 1);
    raise exception 'TEST FAILED: the same item ordered from the supplier twice'; exception when unique_violation then passed := passed + 1; end;
  insert into public.monitor_settings (user_id, account_id) values (a, a_drop);
  if (select auto_check from public.monitor_settings where user_id = a) then raise exception 'TEST FAILED: the daily check must start switched off'; end if; passed := passed + 1;
  insert into public.supplier_feeds (user_id, supplier_id, row_count) values (a, good, 10);
  insert into public.monitor_items (user_id, listing_id, account_id) values (a, l2, a_drop);
  begin update public.monitor_items set mode = 'auto' where user_id = a;
    raise exception 'TEST FAILED: automatic without limits'; exception when check_violation then passed := passed + 1; end;
  insert into public.monitor_runs (user_id, account_id, source, status) values (a, a_drop, 'button', 'stopped');
  begin insert into public.monitor_runs (user_id, account_id, source, status) values (a, a_drop, 'daily', 'failed');
    raise exception 'TEST FAILED: two open safety stops'; exception when unique_violation then passed := passed + 1; end;
  insert into public.listing_changes (user_id, account_id, listing_id, new_price) values (a, a_drop, l2, 22);
  begin insert into public.listing_changes (user_id, account_id, listing_id, new_price) values (a, a_drop, l2, 23);
    raise exception 'TEST FAILED: two changes under way for one listing'; exception when unique_violation then passed := passed + 1; end;

  -- ── The app again: sent listings stay on record ──────────────
  execute 'reset role';
  execute 'set local role authenticated';
  begin delete from public.listings where id = l1;
    raise exception 'TEST FAILED: deleted a live listing'; exception when sqlstate 'FL001' then passed := passed + 1; end;
  if public.account_removable(a_drop) then raise exception 'TEST FAILED: an account with listings counts as empty'; end if; passed := passed + 1;
  foreach t in array app_writes || server_only loop
    execute format('select count(*) from public.%I', t) into n;
    if n = 0 then raise exception 'TEST FAILED: the owner can''t see their own %', t; end if;
  end loop; passed := passed + 1;

  -- ── User B: nothing of A's ───────────────────────────────────
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  foreach t in array app_writes || server_only loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'TEST FAILED: user B can read user A''s %', t; end if;
  end loop; passed := passed + 1;
  foreach t in array app_writes loop
    if t <> 'lister_settings' then
      execute format('delete from public.%I where user_id = $1', t) using a;
      get diagnostics n = row_count; if n <> 0 then raise exception 'TEST FAILED: user B deleted user A''s %', t; end if;
    end if;
  end loop;
  update public.tax_1099k set gross = 0; get diagnostics n = row_count;
  if n <> 0 then raise exception 'TEST FAILED: user B changed user A''s 1099-K'; end if; passed := passed + 1;
  begin insert into public.research_sources (user_id, name, url_template) values (a, 'x', 'https://x.example/?q={q}');
    raise exception 'TEST FAILED: user B added a supplier link to user A'; exception when insufficient_privilege then passed := passed + 1; end;
  if public.account_removable(a_main) is null then raise exception 'TEST FAILED: account_removable'; end if;

  -- ── Signed out ───────────────────────────────────────────────
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  foreach t in array app_writes || server_only loop
    begin execute format('select count(*) from public.%I', t);
      raise exception 'TEST FAILED: signed-out visitors can open %', t;
    exception when insufficient_privilege then null; end;
  end loop; passed := passed + 1;

  execute 'reset role';
  if passed <> 37 then raise exception 'TEST FAILED: only % of 37 checks ran', passed; end if;
  raise exception 'ALL % TESTS PASSED (everything rolled back)', passed;
end $test$;
