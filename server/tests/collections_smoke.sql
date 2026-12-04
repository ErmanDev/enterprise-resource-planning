-- =====================================================================
-- Collections (expected vs actual) and vendor performance smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/collections_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select id as fin    from auth.users where email = 'finance.staff@demo.local' \gset
select id as hov    from auth.users where email = 'head.of.vendors@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as whstaff from auth.users where email = 'warehouse.staff@demo.local' \gset
select id as mario from core.inventory_locations where name = 'Mario Castro (vendor)' \gset
select id as kiosk from core.inventory_locations where name = 'Kalilangan public market kiosk' \gset
select id as kiosk_report from core.vendor_reports where location_id = :'kiosk' \gset
select set_config('test.mario', :'mario', false), set_config('test.kiosk', :'kiosk', false), set_config('test.kiosk_report', :'kiosk_report', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 0. Mario sends today's report: 40 balut + 10 penoy sold = ₱1,060 expected
select set_config('request.jwt.claims', json_build_object('sub', :'vendor', 'role', 'authenticated')::text, false);
set role authenticated;
select id as report from core.submit_vendor_report(gen_random_uuid(), :'mario', (core.manila_now())::date,
  (select jsonb_agg(jsonb_build_object('product_id', p.id, 'ending', case p.name when 'Cooked balut' then 5 else 0 end,
                                       'damaged', case p.name when 'Cooked balut' then 2 else 0 end,
                                       'returned', case p.name when 'Cooked balut' then 3 else 0 end))
   from core.products p where p.name in ('Cooked balut', 'Penoy')), 500, 100) \gset
select set_config('test.report', :'report', false);
do $$ begin
  if not pg_temp.refused(format('select core.record_collection(%L, 100, 0)', current_setting('test.report'))) then
    raise exception 'FAIL: a vendor should not record his own collection';
  end if;
  if exists (select 1 from core.v_collections) then
    raise exception 'FAIL: a vendor does not see collections yet (statements come later)';
  end if;
end $$;
reset role;

-- 1. Finance: unpaid → short → settled → over
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  rep  text := current_setting('test.report');
  today date := (core.manila_now())::date;
  v    record;
begin
  select * into v from core.v_collections where report_id = rep::uuid;
  if (v.expected, v.collected, v.status) is distinct from (1060.00::numeric, 0::numeric, 'unpaid') then
    raise exception 'FAIL: before any money, ₱1,060 is expected and unpaid, got %', v;
  end if;

  perform core.record_collection(rep::uuid, 500, 0, today, 'Handed over at the store');
  select * into v from core.v_collections where report_id = rep::uuid;
  if (v.collected, v.balance, v.status) is distinct from (500.00::numeric, 560.00::numeric, 'short') then
    raise exception 'FAIL: after ₱500 the balance is ₱560 short, got %', v;
  end if;
  perform core.record_collection(rep::uuid, 0, 560, today);
  select * into v from core.v_collections where report_id = rep::uuid;
  if (v.collected_cash, v.collected_gcash, v.balance, v.status) is distinct from (500.00::numeric, 560.00::numeric, 0::numeric, 'settled') then
    raise exception 'FAIL: ₱500 cash + ₱560 GCash settles it, got %', v;
  end if;
  if jsonb_array_length(v.payments) <> 2 or v.payments -> 0 ->> 'received_by' <> 'Mark Torres' then
    raise exception 'FAIL: both payments are listed with who received them';
  end if;
  perform core.record_collection(rep::uuid, 10, 0, today);
  if (select status from core.v_collections where report_id = rep::uuid) <> 'over' then
    raise exception 'FAIL: money beyond what was expected shows as over';
  end if;

  if not pg_temp.refused(format('select core.record_collection(%L, 0, 0)', rep)) then
    raise exception 'FAIL: a collection of nothing should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_collection(%L, -5, 10)', rep)) then
    raise exception 'FAIL: negative money should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_collection(%L, 5, 0, %L)', rep, today + 1)) then
    raise exception 'FAIL: a future date should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_collection(%L, 5, 0, %L)', rep, today - 1)) then
    raise exception 'FAIL: money received before the report day should be refused';
  end if;
  if not pg_temp.refused('update core.collections set cash = 1')
     or not pg_temp.refused('delete from core.collections') then
    raise exception 'FAIL: collections must not be edited or deleted';
  end if;
end $$;
reset role;

-- 2. Valencia manager: records for Valencia, can't see or record Kalilangan
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not exists (select 1 from core.v_collections where report_id = current_setting('test.report')::uuid)
     or exists (select 1 from core.v_collections where location_id = current_setting('test.kiosk')::uuid) then
    raise exception 'FAIL: manager sees Valencia collections only';
  end if;
  if not pg_temp.refused(format('select core.record_collection(%L, 100, 0)', current_setting('test.kiosk_report'))) then
    raise exception 'FAIL: manager should not record for a Kalilangan kiosk';
  end if;
end $$;
reset role;

-- 3. Head of vendors: sees, can't record; performance for today
select set_config('request.jwt.claims', json_build_object('sub', :'hov', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare v record;
begin
  if (select count(*) from core.v_collections) < 2 then
    raise exception 'FAIL: head of vendors sees every collection';
  end if;
  if not pg_temp.refused(format('select core.record_collection(%L, 100, 0)', current_setting('test.kiosk_report'))) then
    raise exception 'FAIL: head of vendors watches collections but does not record them';
  end if;
  select * into v from core.vendor_performance((core.manila_now())::date, (core.manila_now())::date)
  where location_id = current_setting('test.mario')::uuid;
  if (v.days_out, v.reports, v.available, v.sold, v.damaged, v.returned, v.accounted, v.collected)
     is distinct from (1, 1, 60, 50, 2, 3, 1060.00::numeric, 1070.00::numeric) then
    raise exception 'FAIL: Mario today: 1 day out, 1 report, 50 of 60 sold, 2 damaged, 3 returned, ₱1,060 expected, ₱1,070 collected; got %', v;
  end if;
  if exists (select 1 from core.vendor_performance((core.manila_now())::date - 30, (core.manila_now())::date - 1)) then
    raise exception 'FAIL: nothing happened before today in the demo';
  end if;
end $$;
reset role;

-- 4. Warehouse staff (no collections access) sees none
select set_config('request.jwt.claims', json_build_object('sub', :'whstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_collections) or exists (select 1 from core.collections) then
    raise exception 'FAIL: warehouse staff should not see collections';
  end if;
end $$;
reset role;

-- 5. Collections are audited
do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'collections' and action = 'INSERT') < 3 then
    raise exception 'FAIL: each collection should be audited';
  end if;
end $$;

\echo ALL COLLECTION SMOKE CHECKS PASSED
rollback;
