-- =====================================================================
-- Incubation smoke test: incubators, loading batches, candling.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/incubation_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as prodsup from auth.users where email = 'production.supervisor@demo.local' \gset
select id as prodstaff from auth.users where email = 'production.staff@demo.local' \gset
select id as proc    from auth.users where email = 'procurement.supervisor@demo.local' \gset
select id as whsup   from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as dalisay from core.suppliers where name = 'Dalisay Duck Farm' \gset
select id as mainwh  from core.inventory_locations where name = 'Main warehouse' \gset
select id as prodarea from core.inventory_locations where name = 'Production area' \gset
select id as valstore from core.inventory_locations where name = 'Valencia store' \gset
select id as egg     from core.products where name = 'Fresh duck egg' \gset
select id as rawbalut from core.products where name = 'Raw balut' \gset
select set_config('test.dalisay', :'dalisay', false), set_config('test.mainwh', :'mainwh', false), set_config('test.prodarea', :'prodarea', false),
       set_config('test.valstore', :'valstore', false), set_config('test.egg', :'egg', false), set_config('test.rawbalut', :'rawbalut', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.on_hand() returns integer language sql security definer as $$
  select coalesce((select qty from core.stock_balances where location_id = current_setting('test.mainwh')::uuid
                                                          and product_id = current_setting('test.egg')::uuid), 0)
$$;
create function pg_temp.movement(id uuid) returns text language sql security definer as $$
  select m.kind::text || ' | ' || m.note from core.stock_movements m where m.id = $1
$$;
create function pg_temp.today() returns date language sql as $$ select (core.manila_now())::date $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. The production supervisor adds an incubator
select set_config('request.jwt.claims', json_build_object('sub', :'prodsup', 'role', 'authenticated')::text, false);
set role authenticated;
insert into core.incubators (name, location_id, capacity) values ('Test incubator', :'prodarea', 2000) returning id as inc \gset
select set_config('test.inc', :'inc', false);
do $$ begin
  if not pg_temp.refused(format('insert into core.incubators (name, location_id, capacity) values (''Store incubator'', %L, 100)', current_setting('test.valstore'))) then
    raise exception 'FAIL: an incubator is in a production area';
  end if;
  if not pg_temp.refused(format('insert into core.incubators (name, location_id, capacity) values (''test incubator'', %L, 100)', current_setting('test.prodarea'))) then
    raise exception 'FAIL: incubator names are unique';
  end if;
end $$;
reset role;

-- 2. Production staff load and candle
select set_config('request.jwt.claims', json_build_object('sub', :'prodstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  before integer := pg_temp.on_hand();
  b core.incubation_batches;
  c core.candlings;
  v record;
begin
  if not pg_temp.refused(format('insert into core.incubators (name, location_id, capacity) values (''Staff incubator'', %L, 100)', current_setting('test.prodarea'))) then
    raise exception 'FAIL: production staff don''t add incubators';
  end if;

  b := core.load_batch(current_setting('test.inc')::uuid, current_setting('test.dalisay')::uuid, current_setting('test.mainwh')::uuid,
                       current_setting('test.egg')::uuid, 500, pg_temp.today() - 7, 'Morning load');
  if b.ref_no !~ '^BAT-\d{4,}$' or pg_temp.on_hand() <> before - 500 then
    raise exception 'FAIL: loading 500 eggs takes them out of stock; got % (stock %→%)', b, before, pg_temp.on_hand();
  end if;
  if pg_temp.movement(b.movement_id) is distinct from 'incubation | Batch ' || b.ref_no || ' into Test incubator' then
    raise exception 'FAIL: the stock movement is an incubation naming the batch and incubator';
  end if;
  select * into v from core.v_batches where id = b.id;
  if (v.day, v.next_candling_on, v.ready_on, v.in_incubator, v.supplier_name) is distinct from (7, pg_temp.today(), pg_temp.today() + 10, 500, 'Dalisay Duck Farm') then
    raise exception 'FAIL: day 7, first candling due today, ready in 10 days, 500 in; got %', v;
  end if;

  c := core.first_candling(b.id, pg_temp.today(), 403, 85, 12, current_setting('test.prodarea')::uuid, 'Clear eggs to penoy');
  select * into v from core.v_batches where id = b.id;
  if (v.candlings, v.first_balut, v.first_penoy, v.first_rejected, v.first_recovery, v.in_incubator, v.next_candling_on, v.results -> 0 ->> 'day')
     is distinct from (1, 403, 85, 12, 80.6, 403, pg_temp.today() + 7, '7') then
    raise exception 'FAIL: first candling: 403 balut of 500 = 80.6%%, next on day 14; got %', v;
  end if;
  if (select eggs_in from core.v_incubators where id = current_setting('test.inc')::uuid) <> 403 then
    raise exception 'FAIL: the incubator holds 403 eggs';
  end if;

  if not pg_temp.refused(format('select core.first_candling(%L, %L, 403, 85, 12, %L)', b.id, pg_temp.today(), current_setting('test.prodarea'))) then
    raise exception 'FAIL: a batch has one first candling';
  end if;
  b := core.load_batch(current_setting('test.inc')::uuid, current_setting('test.dalisay')::uuid, current_setting('test.mainwh')::uuid,
                       current_setting('test.egg')::uuid, 100, pg_temp.today() - 6);
  if not pg_temp.refused(format('select core.first_candling(%L, %L, 90, 5, 4, %L)', b.id, pg_temp.today(), current_setting('test.prodarea'))) then
    raise exception 'FAIL: 90 + 5 + 4 is not the 100 loaded: every egg must be accounted for';
  end if;
  if not pg_temp.refused(format('select core.first_candling(%L, %L, 90, 5, 5)', b.id, pg_temp.today())) then
    raise exception 'FAIL: penoy needs somewhere to go';
  end if;
  if not pg_temp.refused(format('select core.first_candling(%L, %L, 100, 0, 0)', b.id, pg_temp.today() - 7)) then
    raise exception 'FAIL: candling before the loading day should be refused';
  end if;
  if not pg_temp.refused(format('select core.first_candling(%L, %L, 100, 0, 0)', b.id, pg_temp.today() + 1)) then
    raise exception 'FAIL: candling in the future should be refused';
  end if;
  if not pg_temp.refused(format('select core.first_candling(%L, %L, 101, -1, 0)', b.id, pg_temp.today())) then
    raise exception 'FAIL: negative counts should be refused';
  end if;
  if not pg_temp.refused(format('select core.final_candling(%L, %L, 100, 0, 0, %L)', b.id, pg_temp.today(), current_setting('test.prodarea'))) then
    raise exception 'FAIL: the first candling comes before the final one';
  end if;

  if not pg_temp.refused(format('select core.load_batch(%L, %L, %L, %L, %s, %L)', current_setting('test.inc'), current_setting('test.dalisay'),
                                current_setting('test.mainwh'), current_setting('test.egg'), pg_temp.on_hand() + 1, pg_temp.today())) then
    raise exception 'FAIL: loading more eggs than on hand should be refused';
  end if;
  if not pg_temp.refused(format('select core.load_batch(%L, %L, %L, %L, 10, %L)', current_setting('test.inc'), current_setting('test.dalisay'),
                                current_setting('test.mainwh'), current_setting('test.rawbalut'), pg_temp.today())) then
    raise exception 'FAIL: only fresh eggs go into an incubator';
  end if;
  if not pg_temp.refused(format('select core.load_batch(%L, %L, %L, %L, 10, %L)', current_setting('test.inc'), current_setting('test.dalisay'),
                                current_setting('test.valstore'), current_setting('test.egg'), pg_temp.today())) then
    raise exception 'FAIL: eggs come from a warehouse or production area, not a store';
  end if;
  if not pg_temp.refused(format('select core.load_batch(%L, %L, %L, %L, 10, %L)', current_setting('test.inc'), current_setting('test.dalisay'),
                                current_setting('test.mainwh'), current_setting('test.egg'), pg_temp.today() - 8)) then
    raise exception 'FAIL: a batch loaded more than a week ago should be refused';
  end if;
end $$;
reset role;

-- 3. A retired incubator takes no new batches
select set_config('request.jwt.claims', json_build_object('sub', :'prodsup', 'role', 'authenticated')::text, false);
set role authenticated;
update core.incubators set is_active = false where id = :'inc';
do $$ begin
  if not pg_temp.refused(format('select core.load_batch(%L, %L, %L, %L, 10, %L)', current_setting('test.inc'), current_setting('test.dalisay'),
                                current_setting('test.mainwh'), current_setting('test.egg'), pg_temp.today())) then
    raise exception 'FAIL: an incubator not in use takes no batches';
  end if;
end $$;
reset role;

-- 4. Who sees and does what
select set_config('request.jwt.claims', json_build_object('sub', :'proc', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not exists (select 1 from core.v_batches where incubator_name = 'Test incubator') then
    raise exception 'FAIL: procurement sees batches (fertility per supplier)';
  end if;
  if not pg_temp.refused(format('select core.first_candling(id, %L, eggs, 0, 0) from core.incubation_batches where ref_no = ''BAT-0002''', pg_temp.today())) then
    raise exception 'FAIL: procurement doesn''t record candling';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'whsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_batches) or exists (select 1 from core.incubators) then
    raise exception 'FAIL: the warehouse supervisor sees no batches or incubators';
  end if;
  if not pg_temp.refused(format('select core.load_batch(%L, %L, %L, %L, 10, %L)', current_setting('test.inc'), current_setting('test.dalisay'),
                                current_setting('test.mainwh'), current_setting('test.egg'), pg_temp.today())) then
    raise exception 'FAIL: the warehouse supervisor doesn''t load batches';
  end if;
  if not pg_temp.refused(format('select core.record_stock(''incubation'', %L, %L, jsonb_build_array(jsonb_build_object(''product_id'', %L, ''qty'', 5)))',
                                current_setting('test.mainwh'), pg_temp.today(), current_setting('test.egg'))) then
    raise exception 'FAIL: incubation loads can''t be posted by hand through record_stock';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'prodstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not pg_temp.refused('update core.incubation_batches set eggs = 1') or not pg_temp.refused('delete from core.candlings') then
    raise exception 'FAIL: batches and candlings must not be edited or deleted';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'incubation_batches' and action = 'INSERT') < 1
     or (select count(*) from audit.activity_log where table_name = 'candlings' and action = 'INSERT') < 1
     or (select count(*) from audit.activity_log where table_name = 'incubators' and action = 'UPDATE') < 1 then
    raise exception 'FAIL: incubators, batches and candlings should be audited';
  end if;
end $$;

\echo ALL INCUBATION SMOKE CHECKS PASSED
rollback;
