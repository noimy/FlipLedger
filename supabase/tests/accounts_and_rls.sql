-- Tests for 20261221000000_multiple_ebay_accounts.sql.
--
-- Safe to run on the live database: it uses two made-up users and ALWAYS ends in
-- an error on purpose, which undoes everything it did.
--   Success looks like:  ERROR: ALL 31 TESTS PASSED (everything rolled back)
--   Failure looks like:  ERROR: TEST FAILED: <what went wrong>
--
-- In the Supabase SQL editor: paste   begin;   then this file, and run.
-- To test before the migration is applied:   begin;  <migration>  <this file>

do $test$
declare
  a uuid := gen_random_uuid();   -- made-up user A
  b uuid := gen_random_uuid();   -- made-up user B
  a_main uuid; a_drop uuid; b_main uuid;
  opened jsonb; legacy_before jsonb;
  t text; n bigint; passed int := 0;
  user_tables text[] := array['ebay_accounts','sales','expenses','inventory_items','inventory_log','tax_deposits','listings','orders','ledger_settings','ebay_connections'];
begin
  insert into auth.users (id) values (a), (b);
  insert into public.user_data (user_id, sales, expenses, deposits, inventory, invlog, tax_rate, updated_at) values
    (a, '[{"id":1700000000002,"date":"2026-02-01","title":"Two","sold":50.10,"refund":0,"salestax":4.1,"txfee":6.2,"adfee":1,"shipping":5.375,"cogs":12,"otherfee":0,"notes":"x"},
          {"id":1700000000001,"date":"2026-01-01","title":"One","sold":20,"refund":20,"salestax":0,"txfee":0.4,"adfee":0,"shipping":4,"cogs":8,"otherfee":0,"ebayOrderId":"01-00000-00001"}]',
        '[{"id":1700000000003,"date":"2026-01-05","name":"Tape","amount":9.99,"category":"Supplies"}]',
        '[{"id":1700000000004,"date":"2026-01-06","amount":40}]',
        '[{"id":1700000000005,"name":"Pods","stock":3,"cost":8,"lots":[{"id":1,"qty":3,"cost":8}]}]',
        '[{"id":1700000000006,"itemId":1700000000005,"change":-1,"stockAfter":2},{"id":1700000000006,"itemId":1700000000005,"change":1,"stockAfter":3}]', 15, now() - interval '1 day'),
    (b, '[{"id":1700000000001,"date":"2026-03-01","title":"B sale","sold":999,"cogs":1}]', '[]', '[]', '[]', '[]', null, now() - interval '1 day');
  select to_jsonb(u) into legacy_before from public.user_data u where user_id = a;

  -- ── User A opens the new version ─────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  opened := public.ledger_open();
  select id into a_main from public.ebay_accounts where is_default;
  select id into a_drop from public.ebay_accounts where not is_default;

  if (select string_agg(name, ',' order by sort) from public.ebay_accounts) is distinct from 'AirPods,Dropshipping' then raise exception 'TEST FAILED: starting accounts'; end if; passed := passed + 1;
  if (select count(*) from public.sales) <> 2 or (select count(*) from public.inventory_log) <> 2 or (select count(*) from public.tax_deposits) <> 1 then raise exception 'TEST FAILED: record counts after the copy'; end if; passed := passed + 1;
  if exists (select 1 from public.sales where account_id <> a_main) or exists (select 1 from public.expenses where account_id <> a_main) or exists (select 1 from public.inventory_items where account_id <> a_main) then raise exception 'TEST FAILED: old records must all go to AirPods'; end if; passed := passed + 1;
  if (select sum(sold) from public.sales) <> 70.10 or (select sum(shipping) from public.sales) <> 9.375 or (select sum(cogs) from public.sales) <> 20 or (select sum(amount) from public.expenses) <> 9.99 then raise exception 'TEST FAILED: totals changed in the copy'; end if; passed := passed + 1;
  if (opened->>'tax_rate')::numeric <> 15 or jsonb_array_length(opened->'sales') <> 2 then raise exception 'TEST FAILED: ledger_open result'; end if; passed := passed + 1;
  if opened->'old_copy_changed_at' <> 'null' then raise exception 'TEST FAILED: false alarm about an old tab'; end if; passed := passed + 1;

  opened := public.ledger_open();
  if (select count(*) from public.sales) <> 2 or (select count(*) from public.ebay_accounts) <> 2 then raise exception 'TEST FAILED: opening twice copied twice'; end if; passed := passed + 1;
  if (select to_jsonb(u) from public.user_data u where user_id = a) is distinct from legacy_before then raise exception 'TEST FAILED: the old copy was changed'; end if; passed := passed + 1;

  -- ── Saving ───────────────────────────────────────────────────
  perform public.ledger_save(jsonb_build_object(
    'sales', jsonb_build_object(
      'upsert', jsonb_build_array(
        jsonb_build_object('id', 1700000000010, 'account_id', a_drop, 'data', '{"id":1700000000010,"date":"2026-04-01","sold":30,"cogs":10,"ebayOrderId":"02-00000-00002"}'::jsonb),
        jsonb_build_object('id', 1700000000002, 'account_id', a_main, 'data', '{"id":1700000000002,"date":"2026-02-01","sold":55}'::jsonb)),
      'delete', jsonb_build_array(1700000000001)),
    'tax_rate', 20));
  if (select sum(sold) from public.sales where account_id = a_main) <> 55 then raise exception 'TEST FAILED: edit or delete not saved'; end if; passed := passed + 1;
  if (select sum(sold) from public.sales where account_id = a_drop) <> 30 then raise exception 'TEST FAILED: sale saved to the wrong account'; end if; passed := passed + 1;
  if (select tax_rate from public.ledger_settings) <> 20 then raise exception 'TEST FAILED: tax rate not saved'; end if; passed := passed + 1;

  begin
    perform public.ledger_save(jsonb_build_object('sales', jsonb_build_object('upsert', jsonb_build_array(
      jsonb_build_object('id', 1700000000011, 'account_id', a_main, 'data', '{"id":1700000000011,"sold":30,"ebayOrderId":"02-00000-00002"}'::jsonb)))));
    raise exception 'TEST FAILED: the same eBay order was logged twice';
  exception when unique_violation then passed := passed + 1; end;

  begin
    perform public.ledger_save(jsonb_build_object(
      'sales', jsonb_build_object('upsert', jsonb_build_array(jsonb_build_object('id', 1700000000012, 'account_id', a_main, 'data', '{"id":1700000000012,"sold":1}'::jsonb))),
      'accounts', jsonb_build_object('delete', jsonb_build_array(a_drop))));
    raise exception 'TEST FAILED: deleted an account that still has sales';
  exception when foreign_key_violation then passed := passed + 1; end;
  if exists (select 1 from public.sales where id = 1700000000012) then raise exception 'TEST FAILED: a failed save was partly kept'; end if; passed := passed + 1;

  begin
    perform public.ledger_save(jsonb_build_object('sales', jsonb_build_object('delete', (select jsonb_agg(g) from generate_series(1, 26) g))));
    raise exception 'TEST FAILED: mass delete was allowed';
  exception when raise_exception then
    if sqlerrm like 'TEST FAILED%' then raise; end if; passed := passed + 1;
  end;

  begin
    perform public.ledger_save(jsonb_build_object('accounts', jsonb_build_object('upsert', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'name', ' airpods ', 'color', '#112233')))));
    raise exception 'TEST FAILED: two accounts with the same name';
  exception when unique_violation then passed := passed + 1; end;

  perform public.ledger_save(jsonb_build_object('accounts', jsonb_build_object('upsert', jsonb_build_array(
    jsonb_build_object('id', a_main, 'name', 'Dropshipping', 'color', '#112233'), jsonb_build_object('id', a_drop, 'name', 'AirPods', 'color', '#445566')))));
  if (select name || color from public.ebay_accounts where id = a_main) <> 'Dropshipping#112233' or not (select is_default from public.ebay_accounts where id = a_main) then raise exception 'TEST FAILED: swapping two account names'; end if; passed := passed + 1;

  -- ── User B: separate ledger ──────────────────────────────────
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.ledger_open();
  select id into b_main from public.ebay_accounts where is_default;
  if (select count(*) from public.sales) <> 1 or (select sum(sold) from public.sales) <> 999 then raise exception 'TEST FAILED: user B sees the wrong sales'; end if; passed := passed + 1;

  foreach t in array user_tables loop
    execute format('select count(*) from public.%I where user_id = $1', t) into n using a;
    if n <> 0 then raise exception 'TEST FAILED: user B can read user A''s %', t; end if;
  end loop; passed := passed + 1;

  update public.sales set data = '{"id":1700000000002,"sold":0}' where user_id = a;
  get diagnostics n = row_count; if n <> 0 then raise exception 'TEST FAILED: user B changed user A''s sale'; end if; passed := passed + 1;
  delete from public.sales where user_id = a;
  get diagnostics n = row_count; if n <> 0 then raise exception 'TEST FAILED: user B deleted user A''s sale'; end if; passed := passed + 1;

  begin insert into public.sales (user_id, id, account_id, data) values (a, 5, a_main, '{"id":5}');
    raise exception 'TEST FAILED: user B added a sale to user A';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.sales (user_id, id, account_id, data) values (b, 5, a_main, '{"id":5}');
    raise exception 'TEST FAILED: user B filed a sale under user A''s account';
  exception when foreign_key_violation then passed := passed + 1; end;
  begin update public.sales set user_id = a where user_id = b;
    raise exception 'TEST FAILED: user B gave a sale to user A';
  exception when insufficient_privilege or foreign_key_violation or unique_violation then passed := passed + 1; end;

  -- ── eBay tokens: server only ─────────────────────────────────
  begin perform count(*) from public.ebay_tokens;
    raise exception 'TEST FAILED: a signed-in user can read eBay tokens';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.ebay_tokens (user_id, account_id, token_enc) values (b, b_main, 'x');
    raise exception 'TEST FAILED: a signed-in user can write eBay tokens';
  exception when insufficient_privilege then passed := passed + 1; end;
  begin insert into public.ebay_connections (user_id, account_id, ebay_username) values (b, b_main, 'fake');
    raise exception 'TEST FAILED: a signed-in user can fake an eBay connection';
  exception when insufficient_privilege then passed := passed + 1; end;

  execute 'reset role';
  execute 'set local role service_role';
  insert into public.ebay_connections (user_id, account_id, ebay_user_key) values (a, a_main, 'same-login');
  insert into public.ebay_tokens (user_id, account_id, token_enc) values (a, a_main, 'secret');
  if (select count(*) from public.ebay_tokens where user_id = a) <> 1 then raise exception 'TEST FAILED: the server can''t use eBay tokens'; end if; passed := passed + 1;
  begin insert into public.ebay_connections (user_id, account_id, ebay_user_key) values (a, a_drop, 'same-login');
    raise exception 'TEST FAILED: one eBay login connected to two accounts';
  exception when unique_violation then passed := passed + 1; end;

  -- ── Signed out ───────────────────────────────────────────────
  execute 'reset role';
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  foreach t in array user_tables || 'ebay_tokens'::text loop
    begin execute format('select count(*) from public.%I', t);
      raise exception 'TEST FAILED: signed-out visitors can open %', t;
    exception when insufficient_privilege then null; end;
  end loop; passed := passed + 1;
  begin perform public.ledger_open();
    raise exception 'TEST FAILED: signed-out visitors can call ledger_open';
  exception when insufficient_privilege then passed := passed + 1; end;

  execute 'reset role';
  if passed <> 31 then raise exception 'TEST FAILED: only % of 31 checks ran', passed; end if;
  raise exception 'ALL % TESTS PASSED (everything rolled back)', passed;
end $test$;
