-- =====================================================================
-- Logistics smoke test: vehicles, receiving confirmation, driver collections.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/logistics_receiving_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as whsup  from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as fin    from auth.users where email = 'finance.staff@demo.local' \gset
select id as driver_user from auth.users where email = 'delivery.driver@demo.local' \gset
select e.id as driver from hr.employees e where e.auth_user_id = :'driver_user' \gset
select id as kalstore from core.inventory_locations where name = 'Kalilangan store' \gset
select id as kalkiosk from core.inventory_locations where name = 'Kalilangan public market kiosk' \gset
select id as cookarea from core.inventory_locations where name = 'Cooking area' \gset
select id as balut    from core.products where name = 'Cooked balut' \gset
select id as dsp1 from core.dispatches where status = 'dispatched' \gset
select id as kiosk_report from core.vendor_reports where location_id = :'kalkiosk' order by report_date desc limit 1 \gset
select set_config('test.kalstore', :'kalstore', false), set_config('test.balut', :'balut', false), set_config('test.dsp1', :'dsp1', false),
       set_config('test.report', :'kiosk_report', false), set_config('test.driver', :'driver', false), set_config('test.cookarea', :'cookarea', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.qty(loc uuid, product uuid) returns integer language sql security definer as $$
  select coalesce((select qty from core.stock_balances where location_id = loc and product_id = product), 0)
$$;
create function pg_temp.transit() returns uuid language sql security definer as $$
  select id from core.inventory_locations where kind::text = 'transit'
$$;
create function pg_temp.got(n integer) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('product_id', current_setting('test.balut'), 'received', n))
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Vehicles: the warehouse supervisor adds one and uses it on a delivery
select set_config('request.jwt.claims', json_build_object('sub', :'whsup', 'role', 'authenticated')::text, false);
set role authenticated;
insert into core.vehicles (plate_no, description) values ('LAB 2024', 'Motorcycle with box') returning id as van \gset
select set_config('test.van', :'van', false);
do $$
declare d core.dispatches;
begin
  if not pg_temp.refused('insert into core.vehicles (plate_no) values (''lab 2024'')') then
    raise exception 'FAIL: plate numbers are unique';
  end if;
  d := core.assign_delivery(current_setting('test.cookarea')::uuid, current_setting('test.kalstore')::uuid, current_setting('test.driver')::uuid,
                            (core.manila_now())::date, jsonb_build_array(jsonb_build_object('product_id', current_setting('test.balut'), 'qty', 5)),
                            null, current_setting('test.van')::uuid);
  if (select plate_no from core.v_dispatches where id = d.id) <> 'LAB 2024' then
    raise exception 'FAIL: the delivery names its vehicle';
  end if;
end $$;
reset role;

-- 2. Receiving the seeded delivery (40 cooked balut on the road to Kalilangan)
select set_config('request.jwt.claims', json_build_object('sub', :'driver_user', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.receive_delivery(%L, pg_temp.got(40))', current_setting('test.dsp1'))) then
    raise exception 'FAIL: the driver can''t confirm their own delivery';
  end if;
  if exists (select 1 from core.v_dispatches where can_receive) then
    raise exception 'FAIL: the driver is never offered Receive';
  end if;
  -- The driver says it was handed over, with what went wrong; stock doesn't move
  perform core.confirm_dropoff(current_setting('test.dsp1')::uuid, ' Two cracked ');
  if (select (status::text, driver_done_at is not null, driver_note) from core.v_dispatches where id = current_setting('test.dsp1')::uuid)
     is distinct from ('dispatched'::text, true, 'Two cracked'::text) then
    raise exception 'FAIL: the driver''s confirmation is kept and the delivery still waits for the receiver';
  end if;
  if not pg_temp.refused(format('select core.confirm_dropoff(%L)', current_setting('test.dsp1'))) then
    raise exception 'FAIL: a driver confirms a delivery once';
  end if;
  if not exists (select 1 from core.vehicles) then
    raise exception 'FAIL: drivers see the vehicles';
  end if;
  if not pg_temp.refused('insert into core.vehicles (plate_no) values (''XYZ 1'')') then
    raise exception 'FAIL: drivers don''t add vehicles';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.receive_delivery(%L, pg_temp.got(40))', current_setting('test.dsp1'))) then
    raise exception 'FAIL: the Valencia manager doesn''t receive at Kalilangan';
  end if;
  if not pg_temp.refused(format('select core.confirm_dropoff(%L)', current_setting('test.dsp1'))) then
    raise exception 'FAIL: only the driver confirms the hand-over';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  store0 integer := pg_temp.qty(current_setting('test.kalstore')::uuid, current_setting('test.balut')::uuid);
  tr0 integer := pg_temp.qty(pg_temp.transit(), current_setting('test.balut')::uuid);
  d core.dispatches;
  v record;
begin
  if not (select can_receive from core.v_dispatches where id = current_setting('test.dsp1')::uuid) then
    raise exception 'FAIL: the CEO is offered Receive';
  end if;
  if not pg_temp.refused(format('select core.receive_delivery(%L, pg_temp.got(38))', current_setting('test.dsp1'))) then
    raise exception 'FAIL: a short delivery needs a reason';
  end if;
  if not pg_temp.refused(format('select core.receive_delivery(%L, pg_temp.got(41), ''x'')', current_setting('test.dsp1'))) then
    raise exception 'FAIL: more than was sent should be refused';
  end if;
  if not pg_temp.refused(format('select core.receive_delivery(%L, ''[]'')', current_setting('test.dsp1'))) then
    raise exception 'FAIL: every product needs a count';
  end if;
  d := core.receive_delivery(current_setting('test.dsp1')::uuid, pg_temp.got(38), 'Two cracked on the rough road');
  if d.status <> 'received' or pg_temp.qty(current_setting('test.kalstore')::uuid, current_setting('test.balut')::uuid) <> store0 + 38
     or pg_temp.qty(pg_temp.transit(), current_setting('test.balut')::uuid) <> tr0 - 40 then
    raise exception 'FAIL: 38 into the store, 40 out of In transit; got %', d;
  end if;
  select * into v from core.v_dispatches where id = d.id;
  if (v.short, v.received_by, v.lines -> 0 ->> 'received') is distinct from (2, 'Juan Dela Cruz', '38') then
    raise exception 'FAIL: the delivery shows 2 short, received by the CEO; got %', v;
  end if;
  if not pg_temp.refused(format('select core.receive_delivery(%L, pg_temp.got(38), ''again'')', current_setting('test.dsp1'))) then
    raise exception 'FAIL: a delivery is received once';
  end if;
end $$;
reset role;

-- 3. Driver collections: the Kalilangan kiosk still owes ₱64 on its report
select set_config('request.jwt.claims', json_build_object('sub', :'driver_user', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  c core.driver_collections;
  day jsonb := core.driver_day();
begin
  if not (day ->> 'is_driver')::boolean or not exists (select 1 from jsonb_array_elements(day -> 'open_reports') x where (x ->> 'open')::numeric = 64) then
    raise exception 'FAIL: the driver sees the kiosk report with ₱64 still owed; got %', day -> 'open_reports';
  end if;
  c := core.record_driver_collection(current_setting('test.report')::uuid, 50, 0, 'Picked up at the market');
  if c.ref_no !~ '^DRC-\d{4,}$' then
    raise exception 'FAIL: a driver collection gets a DRC number';
  end if;
  if not pg_temp.refused(format('select core.record_driver_collection(%L, 20, 0)', current_setting('test.report'))) then
    raise exception 'FAIL: only ₱14 is still owed once ₱50 is with the driver';
  end if;
  if not pg_temp.refused(format('select core.turn_over_collection(%L, 50, 0)', c.id)) then
    raise exception 'FAIL: a driver can''t confirm their own hand-over';
  end if;
  if (select count(*) from core.v_driver_collections) <> 1 then
    raise exception 'FAIL: the driver sees their own collection';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_driver_collections) then
    raise exception 'FAIL: the Valencia manager doesn''t see Kalilangan collections';
  end if;
  if not pg_temp.refused(format('select core.record_driver_collection(%L, 1, 0)', current_setting('test.report'))) then
    raise exception 'FAIL: only drivers record driver collections';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  dc record;
  t core.driver_collections;
  v record;
begin
  select * into dc from core.v_driver_collections where turned_over_at is null;
  if dc.driver_name <> 'Tony Lim' or dc.collected <> 50 then
    raise exception 'FAIL: finance sees ₱50 with Tony Lim; got %', dc;
  end if;
  if not pg_temp.refused(format('select core.turn_over_collection(%L, 45, 0)', dc.id)) then
    raise exception 'FAIL: handing over less needs a reason';
  end if;
  if not pg_temp.refused(format('select core.turn_over_collection(%L, 60, 0)', dc.id)) then
    raise exception 'FAIL: more than collected should be refused';
  end if;
  t := core.turn_over_collection(dc.id, 45, 0, 'Driver says ₱5 went to fuel');
  select * into v from core.v_driver_collections where id = dc.id;
  if v.driver_short <> 5 then
    raise exception 'FAIL: the driver is ₱5 short; got %', v;
  end if;
  select * into v from core.v_collections where report_id = current_setting('test.report')::uuid;
  if v.balance <> 14 or not exists (select 1 from jsonb_array_elements(v.payments) p where p ->> 'note' like 'Collected by Tony Lim (DRC-%') then
    raise exception 'FAIL: the report now has ₱14 left, with the driver''s ₱50 as a payment; got %', v;
  end if;
  if not pg_temp.refused(format('select core.turn_over_collection(%L, 45, 0, ''again'')', dc.id)) then
    raise exception 'FAIL: a collection is handed over once';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'driver_collections') < 2
     or (select count(*) from audit.activity_log where table_name = 'vehicles') < 1 then
    raise exception 'FAIL: driver collections and vehicles should be audited';
  end if;
end $$;

\echo ALL LOGISTICS RECEIVING SMOKE CHECKS PASSED
rollback;
