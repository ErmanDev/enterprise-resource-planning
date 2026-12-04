-- =====================================================================
-- Vendor daily report and accounted sales smoke test. Run against the
-- seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/vendor_reports_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select id as kat    from auth.users where email = 'kiosk.attendant@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as balut from core.products where name = 'Cooked balut' \gset
select id as penoy from core.products where name = 'Penoy' \gset
select id as mario    from core.inventory_locations where name = 'Mario Castro (vendor)' \gset
select id as ana      from core.inventory_locations where name = 'Ana Lopez (vendor)' \gset
select id as kiosk    from core.inventory_locations where name = 'Kalilangan public market kiosk' \gset
select id as valstore from core.inventory_locations where name = 'Valencia store' \gset
select set_config('test.balut', :'balut', false), set_config('test.penoy', :'penoy', false),
       set_config('test.mario', :'mario', false), set_config('test.ana', :'ana', false),
       set_config('test.kiosk', :'kiosk', false), set_config('test.valstore', :'valstore', false),
       set_config('test.client', gen_random_uuid()::text, false);

create function pg_temp.on_hand(loc text, prd text) returns integer language sql as
  $$ select coalesce((select qty from core.stock_balances where location_id = loc::uuid and product_id = prd::uuid), 0) $$;
create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.line(prd text, ending integer, damaged integer default 0, returned integer default 0) returns jsonb language sql as
  $$ select jsonb_build_object('product_id', prd, 'ending', ending, 'damaged', damaged, 'returned', returned) $$;
create function pg_temp.send(loc text, day date, lines jsonb, client text default gen_random_uuid()::text) returns text language sql as
  $$ select format('select core.submit_vendor_report(%L, %L, %L, %L, 0, 0)', client, loc, day, lines) $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Mario (vendor): his day, the refusals, then the report
select set_config('request.jwt.claims', json_build_object('sub', :'vendor', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  mario text := current_setting('test.mario');
  balut text := current_setting('test.balut');
  penoy text := current_setting('test.penoy');
  today date := (core.manila_now())::date;
  d     record;
  r     core.vendor_reports;
  again core.vendor_reports;
  price_b numeric := core.price_on(balut::uuid, 'retail', (select branch_id from core.inventory_locations where id = mario::uuid), today);
  price_p numeric := core.price_on(penoy::uuid, 'retail', (select branch_id from core.inventory_locations where id = mario::uuid), today);
begin
  select * into d from core.vendor_day(mario::uuid, today) where product_id = balut::uuid;
  if (d.opening, d.received, d.expected_end) is distinct from (0, 50, 50) or d.unit_price is distinct from price_b then
    raise exception 'FAIL: Mario''s day should start at 0, receive 50 and expect 50 at the retail price, got %', d;
  end if;

  if not pg_temp.refused(pg_temp.send(mario, today, jsonb_build_array(pg_temp.line(balut, 5)))) then
    raise exception 'FAIL: a report that leaves out a product he had should be refused';
  end if;
  if not pg_temp.refused(pg_temp.send(mario, today, jsonb_build_array(pg_temp.line(balut, 45, 3, 3), pg_temp.line(penoy, 0)))) then
    raise exception 'FAIL: left + damaged + returned more than he had should be refused';
  end if;
  if not pg_temp.refused(pg_temp.send(mario, today + 1, jsonb_build_array(pg_temp.line(balut, 5), pg_temp.line(penoy, 0)))) then
    raise exception 'FAIL: a future date should be refused';
  end if;
  if not pg_temp.refused(pg_temp.send(current_setting('test.ana'), today, '[]')) then
    raise exception 'FAIL: a vendor should not report for someone else';
  end if;
  if not pg_temp.refused(pg_temp.send(mario, today, jsonb_build_array(pg_temp.line(balut, -1), pg_temp.line(penoy, 0)))) then
    raise exception 'FAIL: negative numbers should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'sale', mario, today, jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 1)))) then
    raise exception 'FAIL: sales must not be posted by hand';
  end if;

  -- Yesterday he had nothing: the report saves, nothing is posted
  again := core.submit_vendor_report(gen_random_uuid(), mario::uuid, today - 1, '[]', 0, 0, 'Day off');
  if again.accounted_value <> 0 or exists (select 1 from core.stock_movements where note = 'Vendor report ' || again.ref_no) then
    raise exception 'FAIL: a day with nothing sold posts nothing';
  end if;

  -- 5 left, 2 damaged, 3 back to the store: 40 sold. All 10 penoy sold.
  r := core.submit_vendor_report(current_setting('test.client')::uuid, mario::uuid, today,
         jsonb_build_array(pg_temp.line(balut, 5, 2, 3), pg_temp.line(penoy, 0)), 500, 100, ' Rain in the evening ');
  if r.ref_no !~ '^VDR-' or r.concerns <> 'Rain in the evening' then
    raise exception 'FAIL: the report should be saved with its concerns';
  end if;
  if (select sold from core.vendor_report_lines where report_id = r.id and product_id = balut::uuid) <> 40
     or (select sold from core.vendor_report_lines where report_id = r.id and product_id = penoy::uuid) <> 10 then
    raise exception 'FAIL: accounted sales should be 40 balut and 10 penoy';
  end if;
  if r.accounted_value <> 40 * coalesce(price_b, 0) + 10 * coalesce(price_p, 0) then
    raise exception 'FAIL: accounted value should be 40 × % + 10 × %, got %', price_b, price_p, r.accounted_value;
  end if;
  if pg_temp.on_hand(mario, balut) <> 5 or pg_temp.on_hand(mario, penoy) <> 0 then
    raise exception 'FAIL: after the report Mario should hold exactly what he counted';
  end if;
  select * into d from core.stock_day_summary(mario::uuid, today) where product_id = balut::uuid;
  if (d.sold, d.damaged, d.moved_out, d.end_qty) is distinct from (40, 2, 3, 5) then
    raise exception 'FAIL: day summary should show 40 sold, 2 damaged, 3 returned, 5 left, got %', d;
  end if;

  -- The phone resends after a dropped connection: same report back, nothing posted twice
  again := core.submit_vendor_report(current_setting('test.client')::uuid, mario::uuid, today,
             jsonb_build_array(pg_temp.line(balut, 5, 2, 3), pg_temp.line(penoy, 0)), 500, 100);
  if again.id <> r.id or pg_temp.on_hand(mario, balut) <> 5 then
    raise exception 'FAIL: a resend should return the saved report and post nothing';
  end if;
  if not pg_temp.refused(pg_temp.send(mario, today, jsonb_build_array(pg_temp.line(balut, 5), pg_temp.line(penoy, 0)))) then
    raise exception 'FAIL: a second report for the same day should be refused';
  end if;
  if not pg_temp.refused(pg_temp.send(mario, today - 2, '[]')) then
    raise exception 'FAIL: an earlier day after a later one should be refused';
  end if;
  if exists (select 1 from core.v_vendor_reports where location_id <> mario::uuid) then
    raise exception 'FAIL: a vendor sees only his own reports';
  end if;
end $$;
reset role;

-- 2. Valencia manager sees the report, and the 3 returned are in the store
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select difference from core.v_vendor_reports where location_id = current_setting('test.mario')::uuid and report_date = (core.manila_now())::date) is distinct from
     (select 600 - accounted_value from core.vendor_reports where location_id = current_setting('test.mario')::uuid and report_date = (core.manila_now())::date) then
    raise exception 'FAIL: manager should see the report with declared minus accounted';
  end if;
  if not exists (select 1 from core.v_stock_history where location_id = current_setting('test.valstore')::uuid
                 and kind = 'return' and qty = 3 and other_location_name = 'Mario Castro (vendor)') then
    raise exception 'FAIL: the 3 returned should arrive at Valencia store';
  end if;
end $$;
reset role;

-- 3. Kiosk attendant sees the kiosk's report (sent by the seed), not the vendor's
select set_config('request.jwt.claims', json_build_object('sub', :'kat', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not exists (select 1 from core.v_vendor_reports where location_id = current_setting('test.kiosk')::uuid)
     or exists (select 1 from core.v_vendor_reports where location_id <> current_setting('test.kiosk')::uuid) then
    raise exception 'FAIL: kiosk attendant should see the kiosk''s report and nothing else';
  end if;
end $$;
reset role;

\echo ALL VENDOR REPORT SMOKE CHECKS PASSED
rollback;
