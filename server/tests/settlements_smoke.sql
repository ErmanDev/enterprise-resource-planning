-- =====================================================================
-- Shortages, settlements and vendor statements smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/settlements_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select id as fin    from auth.users where email = 'finance.staff@demo.local' \gset
select id as sup    from auth.users where email = 'finance.supervisor@demo.local' \gset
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

-- 0. Mario reports ₱1,060 and finance records ₱1,100: ₱40 over
select set_config('request.jwt.claims', json_build_object('sub', :'vendor', 'role', 'authenticated')::text, false);
set role authenticated;
select id as report from core.submit_vendor_report(gen_random_uuid(), :'mario', (core.manila_now())::date,
  (select jsonb_agg(jsonb_build_object('product_id', p.id, 'ending', case p.name when 'Cooked balut' then 5 else 0 end,
                                       'damaged', case p.name when 'Cooked balut' then 2 else 0 end,
                                       'returned', case p.name when 'Cooked balut' then 3 else 0 end))
   from core.products p where p.name in ('Cooked balut', 'Penoy')), 500, 100) \gset
select set_config('test.report', :'report', false);
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
select core.record_collection(:'report', 1100, 0) is not null as recorded \gset
-- 1. Finance staff and the branch manager record money but don't settle
do $$ begin
  if not pg_temp.refused(format('select core.settle_collection(%L, %L, 64, %L)', current_setting('test.kiosk_report'), 'write_off', 'x')) then
    raise exception 'FAIL: finance staff should not settle';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.settle_collection(%L, %L, 40, %L)', current_setting('test.report'), 'refund', 'x')) then
    raise exception 'FAIL: a branch manager should not settle';
  end if;
end $$;
reset role;

-- 2. Finance supervisor settles the kiosk's ₱64 shortage: ₱40 from pay, ₱24 written off
select set_config('request.jwt.claims', json_build_object('sub', :'sup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  kr   text := current_setting('test.kiosk_report');
  kiosk uuid := current_setting('test.kiosk')::uuid;
  today date := (core.manila_now())::date;
  v    record;
  bal  numeric[];
begin
  if (select (balance, status) from core.v_collections where report_id = kr::uuid) is distinct from (64.00::numeric, 'short'::text) then
    raise exception 'FAIL: the seeded kiosk report starts ₱64 short';
  end if;
  if not pg_temp.refused(format('select core.settle_collection(%L, %L, 65, %L)', kr, 'write_off', 'Too much')) then
    raise exception 'FAIL: settling more than is short should be refused';
  end if;
  if not pg_temp.refused(format('select core.settle_collection(%L, %L, 10, %L)', kr, 'refund', 'Wrong way')) then
    raise exception 'FAIL: a refund on a short report should be refused';
  end if;
  if not pg_temp.refused(format('select core.settle_collection(%L, %L, 10, %L)', kr, 'deduction', '  ')) then
    raise exception 'FAIL: a settlement needs a reason';
  end if;

  perform core.settle_collection(kr::uuid, 'deduction', 40, 'Agreed with Mark: taken from Friday pay');
  select * into v from core.v_collections where report_id = kr::uuid;
  if (v.balance, v.status) is distinct from (24.00::numeric, 'short'::text) then
    raise exception 'FAIL: after a ₱40 deduction ₱24 is still short, got %', v;
  end if;
  if (select balance from core.outlet_statement(kiosk, today + 1, today + 1)) <> 24 then
    raise exception 'FAIL: tomorrow''s statement opens at ₱24 owed';
  end if;
  perform core.settle_collection(kr::uuid, 'write_off', 24, 'Torn ₱20 bill and loose change, accepted');
  select * into v from core.v_collections where report_id = kr::uuid;
  if (v.balance, v.status, jsonb_array_length(v.settlements)) is distinct from (0::numeric, 'settled'::text, 2)
     or v.settlements -> 0 ->> 'settled_by' is null then
    raise exception 'FAIL: the deduction and write-off settle it and are listed with who settled, got %', v;
  end if;
  if not pg_temp.refused(format('select core.settle_collection(%L, %L, 1, %L)', kr, 'write_off', 'Again')) then
    raise exception 'FAIL: nothing is left to settle';
  end if;

  -- Statement: opening, report, payment, deduction, write-off
  select array_agg(s.balance order by ord) into bal
  from core.outlet_statement(kiosk, today, today) with ordinality as s (entry_date, entry_kind, ref_no, note, by_name, cash, gcash, charge, credit, balance, ord);
  if bal is distinct from array[0, 644, 64, 24, 0]::numeric[] then
    raise exception 'FAIL: kiosk statement balances should run 0, 644, 64, 24, 0; got %', bal;
  end if;
  if (select string_agg(entry_kind, ',') from core.outlet_statement(kiosk, today, today)) <> 'opening,report,payment,deduction,write_off' then
    raise exception 'FAIL: statement entries in order';
  end if;

  -- Mario's ₱40 excess: ₱30 handed back, ₱10 kept
  if not pg_temp.refused(format('select core.settle_collection(%L, %L, 10, %L)', current_setting('test.report'), 'write_off', 'Wrong way')) then
    raise exception 'FAIL: a write-off on an over report should be refused';
  end if;
  perform core.settle_collection(current_setting('test.report')::uuid, 'refund', 30, 'Gave back his change');
  perform core.settle_collection(current_setting('test.report')::uuid, 'kept', 10, 'He told us to keep it');
  if (select status from core.v_collections where report_id = current_setting('test.report')::uuid) <> 'settled' then
    raise exception 'FAIL: the refund and the kept amount settle Mario''s excess';
  end if;
  select array_agg(s.balance order by ord) into bal
  from core.outlet_statement(current_setting('test.mario')::uuid, today, today) with ordinality as s (entry_date, entry_kind, ref_no, note, by_name, cash, gcash, charge, credit, balance, ord);
  if bal is distinct from array[0, 1060, -40, -10, 0]::numeric[] then
    raise exception 'FAIL: Mario''s statement should run 0, 1060, -40, -10, 0; got %', bal;
  end if;

  if not pg_temp.refused('update core.settlements set amount = 1')
     or not pg_temp.refused('delete from core.settlements') then
    raise exception 'FAIL: settlements must not be edited or deleted';
  end if;
end $$;
reset role;

-- 3. The manager's statement shows Valencia only; warehouse staff see nothing
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select count(*) from core.outlet_statement(current_setting('test.mario')::uuid, (core.manila_now())::date, (core.manila_now())::date)) <> 5
     or (select count(*) from core.outlet_statement(current_setting('test.kiosk')::uuid, (core.manila_now())::date, (core.manila_now())::date)) <> 1 then
    raise exception 'FAIL: manager sees Mario''s full statement and nothing for Kalilangan';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'whstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.settlements)
     or (select count(*) from core.outlet_statement(current_setting('test.kiosk')::uuid, (core.manila_now())::date, (core.manila_now())::date)) <> 1 then
    raise exception 'FAIL: warehouse staff see no settlements or statement entries';
  end if;
end $$;
reset role;

-- 4. Settlements are audited
do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'settlements' and action = 'INSERT') < 4 then
    raise exception 'FAIL: each settlement should be audited';
  end if;
end $$;

\echo ALL SETTLEMENT SMOKE CHECKS PASSED
rollback;
