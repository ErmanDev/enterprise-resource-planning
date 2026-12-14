-- =====================================================================
-- Branch performance and dispatch smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/branch_logistics_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as whsup  from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as whstaff from auth.users where email = 'warehouse.staff@demo.local' \gset
select id as driver_user from auth.users where email = 'delivery.driver@demo.local' \gset
select e.id as driver from hr.employees e where e.auth_user_id = :'driver_user' \gset
select e.id as whstaff_emp from hr.employees e where e.auth_user_id = :'whstaff' \gset
select id as cookarea from core.inventory_locations where name = 'Cooking area' \gset
select id as kalstore from core.inventory_locations where name = 'Kalilangan store' \gset
select id as valstore from core.inventory_locations where name = 'Valencia store' \gset
select id as balut    from core.products where name = 'Cooked balut' \gset
select set_config('test.cookarea', :'cookarea', false), set_config('test.kalstore', :'kalstore', false), set_config('test.valstore', :'valstore', false),
       set_config('test.balut', :'balut', false), set_config('test.driver', :'driver', false), set_config('test.whstaff_emp', :'whstaff_emp', false);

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
create function pg_temp.today() returns date language sql as $$ select (core.manila_now())::date $$;
create function pg_temp.balut(n integer) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('product_id', current_setting('test.balut'), 'qty', n))
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Branch performance (seed, Valencia today: ₱164 sold − ₱18 refunded; 3 + 1 damaged; count 2 short; yesterday closed)
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare v record;
begin
  select * into v from core.branch_performance(pg_temp.today() - 1, pg_temp.today()) where branch_name = 'Valencia';
  if (v.counter_sales, v.damaged, v.count_diff, v.days_closed, v.cash_diff) is distinct from (146.00::numeric, 4, -2, 1, 0.00::numeric) then
    raise exception 'FAIL: Valencia: ₱146 net counter sales, 4 damaged, 2 short at the count, 1 day closed; got %', v;
  end if;
  if exists (select 1 from core.branch_performance(pg_temp.today() - 1, pg_temp.today()) where branch_name <> 'Valencia') then
    raise exception 'FAIL: the Valencia manager only sees Valencia';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select outlet_sales from core.branch_performance(pg_temp.today(), pg_temp.today()) where branch_name = 'Kalilangan') <= 0 then
    raise exception 'FAIL: the CEO sees Kalilangan''s kiosk report in outlet sales';
  end if;
end $$;
reset role;

-- 2. The warehouse supervisor assigns and dispatches a delivery
select set_config('request.jwt.claims', json_build_object('sub', :'whsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  src0 integer := pg_temp.qty(current_setting('test.cookarea')::uuid, current_setting('test.balut')::uuid);
  d core.dispatches;
  v record;
begin
  if not exists (select 1 from core.drivers() where id = current_setting('test.driver')::uuid) then
    raise exception 'FAIL: the driver is in the pick list';
  end if;
  d := core.assign_delivery(current_setting('test.cookarea')::uuid, current_setting('test.kalstore')::uuid, current_setting('test.driver')::uuid,
                            pg_temp.today(), pg_temp.balut(50), 'Afternoon run');
  if d.ref_no !~ '^DSP-\d{4,}$' or d.status <> 'assigned' or pg_temp.qty(current_setting('test.cookarea')::uuid, current_setting('test.balut')::uuid) <> src0 then
    raise exception 'FAIL: an assignment doesn''t move stock yet; got %', d;
  end if;
  select * into v from core.v_dispatches where id = d.id;
  if (v.units, v.driver_name, v.to_name, v.lines -> 0 ->> 'product_name') is distinct from (50, 'Tony Lim', 'Kalilangan store', 'Cooked balut') then
    raise exception 'FAIL: the delivery lists 50 cooked balut to Kalilangan with its driver; got %', v;
  end if;

  d := core.dispatch_out(d.id);
  if d.status <> 'dispatched' or pg_temp.qty(current_setting('test.cookarea')::uuid, current_setting('test.balut')::uuid) <> src0 - 50
     or pg_temp.qty(pg_temp.transit(), current_setting('test.balut')::uuid) < 50 then
    raise exception 'FAIL: dispatch moves 50 out of the cooking area into In transit; got %', d;
  end if;
  if not pg_temp.refused(format('select core.dispatch_out(%L)', d.id)) then
    raise exception 'FAIL: a delivery leaves once';
  end if;
  if not pg_temp.refused(format('select core.cancel_delivery(%L, '' '')', d.id)) then
    raise exception 'FAIL: cancelling a delivery on the road needs a reason';
  end if;

  -- Not enough stock: assigned fine, refused at dispatch with what's on hand
  d := core.assign_delivery(current_setting('test.cookarea')::uuid, current_setting('test.valstore')::uuid, current_setting('test.driver')::uuid,
                            pg_temp.today(), pg_temp.balut(src0 + 1000));
  if not pg_temp.refused(format('select core.dispatch_out(%L)', d.id)) then
    raise exception 'FAIL: dispatching more than on hand should be refused';
  end if;
  if not pg_temp.refused(format('select core.cancel_delivery(%L, '' '')', d.id)) then
    raise exception 'FAIL: cancelling needs a reason';
  end if;
  d := core.cancel_delivery(d.id, 'Not enough cooked today');
  if d.status <> 'cancelled' then
    raise exception 'FAIL: an assigned delivery can be cancelled';
  end if;

  -- A delivery planned for tomorrow waits for its day
  d := core.assign_delivery(current_setting('test.cookarea')::uuid, current_setting('test.valstore')::uuid, current_setting('test.driver')::uuid,
                            pg_temp.today() + 1, pg_temp.balut(5));
  if not pg_temp.refused(format('select core.dispatch_out(%L)', d.id)) then
    raise exception 'FAIL: tomorrow''s delivery is dispatched tomorrow';
  end if;

  if not pg_temp.refused(format('select core.assign_delivery(%L, %L, %L, %L, pg_temp.balut(5))', current_setting('test.cookarea'), current_setting('test.kalstore'),
                                current_setting('test.whstaff_emp'), pg_temp.today())) then
    raise exception 'FAIL: only a delivery driver can be assigned';
  end if;
  if not pg_temp.refused(format('select core.assign_delivery(%L, %L, %L, %L, pg_temp.balut(5))', (select id from core.inventory_locations where kind = 'vendor' limit 1), current_setting('test.kalstore'),
                                current_setting('test.driver'), pg_temp.today())) then
    raise exception 'FAIL: deliveries leave from a warehouse, cooking or production area, or a branch store';
  end if;
  if not pg_temp.refused(format('select core.assign_delivery(%L, %L, %L, %L, pg_temp.balut(5))', current_setting('test.cookarea'), current_setting('test.kalstore'),
                                current_setting('test.driver'), pg_temp.today() - 1)) then
    raise exception 'FAIL: a delivery can''t be planned in the past';
  end if;
  if not pg_temp.refused(format('select core.record_stock(''adjustment'', %L, %L, pg_temp.balut(-1), ''x'')', pg_temp.transit(), pg_temp.today())) then
    raise exception 'FAIL: In transit stock is not changed by hand';
  end if;
end $$;
reset role;

-- 3. Who sees which deliveries
select set_config('request.jwt.claims', json_build_object('sub', :'driver_user', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select count(*) from core.v_dispatches) <> 5 then
    raise exception 'FAIL: the driver sees their 5 deliveries (3 here + 2 seeded)';
  end if;
  if not pg_temp.refused(format('select core.dispatch_out(id) from core.dispatches where status = ''assigned'' limit 1')) then
    raise exception 'FAIL: the driver doesn''t dispatch';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select count(*) from core.v_dispatches where to_name = 'Valencia store' and created_at >= now()) <> 2
     or exists (select 1 from core.v_dispatches where to_name = 'Kalilangan store') then
    raise exception 'FAIL: the Valencia manager sees the deliveries to Valencia only';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'whstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select count(*) from core.v_dispatches) <> 9 then
    raise exception 'FAIL: warehouse staff see every delivery';
  end if;
  if not pg_temp.refused(format('select core.assign_delivery(%L, %L, %L, %L, pg_temp.balut(5))', current_setting('test.cookarea'), current_setting('test.kalstore'),
                                current_setting('test.driver'), pg_temp.today())) then
    raise exception 'FAIL: warehouse staff don''t assign deliveries';
  end if;
  if not pg_temp.refused('update core.dispatches set status = ''received''') then
    raise exception 'FAIL: deliveries are changed through their functions only';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'dispatches') < 5 then
    raise exception 'FAIL: deliveries should be audited';
  end if;
end $$;

\echo ALL BRANCH AND LOGISTICS SMOKE CHECKS PASSED
rollback;
