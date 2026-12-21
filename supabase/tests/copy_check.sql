-- Before/after check of the copy into the new tables, on the real data.
-- Opens the ledger as each existing user, compares totals, then ALWAYS ends in an
-- error on purpose, which undoes everything. The error text is the report.
--
-- In the Supabase SQL editor: paste   begin;   then this file, and run.
-- To check before the migration is applied:   begin;  <migration>  <this file>

do $check$
declare
  u record; report text := ''; before jsonb; after jsonb; i int := 0; all_same boolean := true;
begin
  for u in select * from public.user_data order by jsonb_array_length(coalesce(sales, '[]')) desc loop
    i := i + 1;
    select jsonb_build_object('sales', count(*), 'sold', coalesce(sum((r->>'sold')::numeric), 0), 'refund', coalesce(sum((r->>'refund')::numeric), 0),
             'tax', coalesce(sum((r->>'salestax')::numeric), 0), 'cogs', coalesce(sum((r->>'cogs')::numeric), 0), 'ship', coalesce(sum((r->>'shipping')::numeric), 0),
             'txfee', coalesce(sum((r->>'txfee')::numeric), 0), 'adfee', coalesce(sum((r->>'adfee')::numeric), 0), 'other', coalesce(sum((r->>'otherfee')::numeric), 0))
      into before from jsonb_array_elements(coalesce(u.sales, '[]')) r;
    before := before
      || (select jsonb_build_object('exp', count(*), 'exp_total', coalesce(sum((r->>'amount')::numeric), 0)) from jsonb_array_elements(coalesce(u.expenses, '[]')) r)
      || (select jsonb_build_object('items', count(*), 'stock', coalesce(sum((r->>'stock')::numeric), 0)) from jsonb_array_elements(coalesce(u.inventory, '[]')) r)
      || jsonb_build_object('log', jsonb_array_length(coalesce(u.invlog, '[]')), 'deposits', jsonb_array_length(coalesce(u.deposits, '[]')), 'rate', u.tax_rate);

    perform set_config('request.jwt.claims', json_build_object('sub', u.user_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    perform public.ledger_open();
    select jsonb_build_object('sales', count(*), 'sold', coalesce(sum(sold), 0), 'refund', coalesce(sum(refund), 0), 'tax', coalesce(sum(salestax), 0),
             'cogs', coalesce(sum(cogs), 0), 'ship', coalesce(sum(shipping), 0), 'txfee', coalesce(sum(txfee), 0), 'adfee', coalesce(sum(adfee), 0), 'other', coalesce(sum(otherfee), 0))
      into after from public.sales s join public.ebay_accounts a on a.id = s.account_id and a.name = 'AirPods';
    after := after
      || (select jsonb_build_object('exp', count(*), 'exp_total', coalesce(sum(amount), 0)) from public.expenses)
      || (select jsonb_build_object('items', count(*), 'stock', coalesce(sum(stock), 0)) from public.inventory_items)
      || jsonb_build_object('log', (select count(*) from public.inventory_log), 'deposits', (select count(*) from public.tax_deposits), 'rate', (select tax_rate from public.ledger_settings));
    execute 'reset role';

    all_same := all_same and before = after;
    report := report || format(E'\nUSER %s: %s\n  before %s\n  after  %s', i, case when before = after then 'SAME' else 'DIFFERENT' end, before, after);
  end loop;
  raise exception '% (everything rolled back)%', case when all_same then 'COPY CHECK PASSED' else 'COPY CHECK FAILED' end, report;
end $check$;
