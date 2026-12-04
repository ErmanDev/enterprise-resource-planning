-- =====================================================================
-- Vendor and kiosk records smoke test. Run against the seeded local DB
-- (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/vendors_kiosks_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as hov    from auth.users where email = 'head.of.vendors@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select id as kat    from auth.users where email = 'kiosk.attendant@demo.local' \gset
select id as ana     from core.inventory_locations where name = 'Ana Lopez (vendor)' \gset
select id as mario   from core.inventory_locations where name = 'Mario Castro (vendor)' \gset
select id as kiosk   from core.inventory_locations where name = 'Kalilangan public market kiosk' \gset
select id as mainwh  from core.inventory_locations where name = 'Main warehouse' \gset
select id as joan    from hr.employees where email = 'kiosk.attendant@demo.local' \gset
select e.id as ana_emp from hr.employees e where e.first_name = 'Ana' and e.last_name = 'Lopez' \gset
select set_config('test.ana', :'ana', false), set_config('test.mario', :'mario', false), set_config('test.kiosk', :'kiosk', false),
       set_config('test.mainwh', :'mainwh', false), set_config('test.joan', :'joan', false), set_config('test.ana_emp', :'ana_emp', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Head of vendors keeps the records
select set_config('request.jwt.claims', json_build_object('sub', :'hov', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  ana   text := current_setting('test.ana');
  kiosk text := current_setting('test.kiosk');
  joan  text := current_setting('test.joan');
begin
  perform core.update_outlet(ana::uuid, '  Bus terminal  ');
  if (select area from core.v_inventory_locations where id = ana::uuid) <> 'Bus terminal' then
    raise exception 'FAIL: head of vendors should set a vendor''s selling area';
  end if;
  perform core.update_outlet(kiosk::uuid, 'Stall 12', null);
  perform core.update_outlet(kiosk::uuid, 'Stall 12', joan::uuid);
  if (select attendant_name from core.v_inventory_locations where id = kiosk::uuid) <> 'Joan Rivera' then
    raise exception 'FAIL: the kiosk should show its attendant';
  end if;
  if not exists (select 1 from core.v_kiosk_attendants where id = joan::uuid) then
    raise exception 'FAIL: head of vendors should see who can staff a kiosk';
  end if;

  if not pg_temp.refused(format('select core.update_outlet(%L, %L, %L)', ana, 'x', joan)) then
    raise exception 'FAIL: a vendor location has no attendant';
  end if;
  if not pg_temp.refused(format('select core.update_outlet(%L, %L, %L)', kiosk, 'x', current_setting('test.ana_emp'))) then
    raise exception 'FAIL: only a kiosk attendant can staff a kiosk';
  end if;
  if not pg_temp.refused(format('select core.update_outlet(%L, %L)', current_setting('test.mainwh'), 'x')) then
    raise exception 'FAIL: only vendors and kiosks are outlets';
  end if;
  if not pg_temp.refused(format('update core.inventory_locations set area = %L where id = %L', 'direct', ana)) then
    raise exception 'FAIL: the area must only change through update_outlet';
  end if;
end $$;
reset role;

-- 2. Valencia manager: own branch's vendors only
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
select core.update_outlet(:'mario', 'Plaza');
do $$ begin
  if not pg_temp.refused(format('select core.update_outlet(%L, %L)', current_setting('test.kiosk'), 'x')) then
    raise exception 'FAIL: Valencia manager should not change a Kalilangan kiosk';
  end if;
end $$;
reset role;

-- 3. Vendor sees only the stock issued to him
select set_config('request.jwt.claims', json_build_object('sub', :'vendor', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not exists (select 1 from core.v_stock_on_hand where location_id = current_setting('test.mario')::uuid and product_name = 'Cooked balut' and qty = 50) then
    raise exception 'FAIL: vendor should see the 50 cooked balut issued to him';
  end if;
  if exists (select 1 from core.v_stock_on_hand where location_id <> current_setting('test.mario')::uuid)
     or exists (select 1 from core.v_stock_history where location_id <> current_setting('test.mario')::uuid) then
    raise exception 'FAIL: vendor should see no other location';
  end if;
  if (select other_location_name from core.v_stock_history where location_id = current_setting('test.mario')::uuid limit 1) <> 'Valencia store' then
    raise exception 'FAIL: vendor should see where his stock came from';
  end if;
  if not pg_temp.refused(format('select core.update_outlet(%L, %L)', current_setting('test.mario'), 'x')) then
    raise exception 'FAIL: a vendor should not change his own record';
  end if;
end $$;
reset role;

-- 4. Kiosk attendant sees the kiosk's stock
select set_config('request.jwt.claims', json_build_object('sub', :'kat', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not exists (select 1 from core.v_stock_on_hand where location_id = current_setting('test.kiosk')::uuid)
     or exists (select 1 from core.v_stock_on_hand where location_id <> current_setting('test.kiosk')::uuid) then
    raise exception 'FAIL: kiosk attendant should see the kiosk''s stock and nothing else';
  end if;
end $$;
reset role;

-- 5. Record changes are audited
do $$ begin
  if not exists (select 1 from audit.activity_log where table_name = 'inventory_locations' and record_id = current_setting('test.ana') and action = 'UPDATE') then
    raise exception 'FAIL: outlet changes should be audited';
  end if;
end $$;

\echo ALL VENDOR AND KIOSK SMOKE CHECKS PASSED
rollback;
