-- =====================================================================
-- Procurement smoke test: supplier prices, deliveries with broken eggs,
-- supplier performance.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/procurement_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as proc    from auth.users where email = 'procurement.supervisor@demo.local' \gset
select id as whsup   from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as whstaff from auth.users where email = 'warehouse.staff@demo.local' \gset
select id as fin     from auth.users where email = 'finance.staff@demo.local' \gset
select id as mgr     from auth.users where email = 'valencia.manager@demo.local' \gset
select id as dalisay from core.suppliers where name = 'Dalisay Duck Farm' \gset
select id as sumilao from core.suppliers where name = 'Sumilao Duck Raisers Association' \gset
select id as pang    from core.suppliers where name = 'Pangantucan Egg Traders' \gset
select id as mainwh  from core.inventory_locations where name = 'Main warehouse' \gset
select id as valstore from core.inventory_locations where name = 'Valencia store' \gset
select id as egg     from core.products where name = 'Fresh duck egg' \gset
select id as balut   from core.products where name = 'Cooked balut' \gset
select set_config('test.dalisay', :'dalisay', false), set_config('test.sumilao', :'sumilao', false), set_config('test.pang', :'pang', false),
       set_config('test.mainwh', :'mainwh', false), set_config('test.valstore', :'valstore', false),
       set_config('test.egg', :'egg', false), set_config('test.balut', :'balut', false);

create type pg_temp.record_shape as (n bigint, del bigint, br bigint, acc bigint, cost numeric);
create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.eggs(delivered integer, broken integer, cost numeric default null) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('product_id', current_setting('test.egg'), 'delivered', delivered,
                                                               'broken', broken, 'unit_cost', cost)))
$$;
create function pg_temp.on_hand() returns integer language sql as $$
  select coalesce((select qty from core.stock_balances where location_id = current_setting('test.mainwh')::uuid
                                                          and product_id = current_setting('test.egg')::uuid), 0)
$$;
grant execute on all functions in schema pg_temp to authenticated;
-- The seed already has deliveries today: performance is checked as the change from here.
select deliveries as base_n, delivered as base_del, broken as base_br, accepted as base_acc, cost as base_cost
from (
  select count(distinct d.id) as deliveries, sum(dl.delivered) as delivered, sum(dl.broken) as broken, sum(dl.accepted) as accepted, sum(dl.cost) as cost
  from core.deliveries d join core.delivery_lines dl on dl.delivery_id = d.id
  where d.supplier_id = :'dalisay' and d.received_on = (core.manila_now())::date) x \gset
select set_config('test.base', format('(%s,%s,%s,%s,%s)', :'base_n', :'base_del', :'base_br', :'base_acc', :'base_cost'), false);

-- 1. The CEO sets the agreed price
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  -- The seed may already have prices: this one is the newest for today.
  perform core.set_supplier_price(current_setting('test.dalisay')::uuid, current_setting('test.egg')::uuid, 8, (core.manila_now())::date, 'Test price');
  if core.supplier_price_on(current_setting('test.dalisay')::uuid, current_setting('test.egg')::uuid, (core.manila_now())::date) <> 8 then
    raise exception 'FAIL: Dalisay''s egg price today is ₱8';
  end if;
  if not pg_temp.refused(format('select core.set_supplier_price(%L, %L, 7, %L)', current_setting('test.dalisay'), current_setting('test.egg'), (core.manila_now())::date - 1)) then
    raise exception 'FAIL: a price can''t start in the past';
  end if;
  if not pg_temp.refused(format('select core.set_supplier_price(%L, %L, 7, %L)', current_setting('test.dalisay'), current_setting('test.balut'), (core.manila_now())::date)) then
    raise exception 'FAIL: supplier prices are for eggs and raw balut only';
  end if;
end $$;
reset role;

-- 2. Warehouse supervisor receives deliveries
select set_config('request.jwt.claims', json_build_object('sub', :'whsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  before integer := pg_temp.on_hand();
  d core.deliveries;
  v record;
begin
  if not pg_temp.refused(format('select core.set_supplier_price(%L, %L, 9, %L)', current_setting('test.dalisay'), current_setting('test.egg'), (core.manila_now())::date)) then
    raise exception 'FAIL: the warehouse supervisor receives but does not set prices';
  end if;

  d := core.record_delivery(current_setting('test.dalisay')::uuid, current_setting('test.mainwh')::uuid, (core.manila_now())::date, pg_temp.eggs(500, 12), 'Two trays cracked');
  if d.ref_no !~ '^DLV-\d{4,}$' or d.total_cost is not null or pg_temp.on_hand() <> before + 488 then
    raise exception 'FAIL: 500 delivered, 12 broken: 488 good eggs into stock, and the cost isn''t shown; got % (stock %→%)', d, before, pg_temp.on_hand();
  end if;
  select * into v from core.v_deliveries where id = d.id;
  if (v.delivered, v.broken, v.supplier_name, v.lines -> 0 ->> 'accepted', v.lines -> 0 ->> 'unit_cost', v.total_cost)
     is distinct from (500, 12, 'Dalisay Duck Farm', '488', null::text, null::numeric) then
    raise exception 'FAIL: the delivery lists 500 delivered, 12 broken, 488 accepted; got %', v;
  end if;
  if (select note from core.stock_movements where id = d.movement_id) <> 'Delivery ' || d.ref_no || ' from Dalisay Duck Farm' then
    raise exception 'FAIL: the stock receipt names the delivery and supplier';
  end if;

  if not pg_temp.refused(format('select core.record_delivery(%L, %L, %L, pg_temp.eggs(200, 0, 8.5))', current_setting('test.pang'), current_setting('test.mainwh'), (core.manila_now())::date)) then
    raise exception 'FAIL: only the CEO types a purchase price';
  end if;
  -- No agreed price from Pangantucan: received anyway, the CEO fills in the cost later
  d := core.record_delivery(current_setting('test.pang')::uuid, current_setting('test.mainwh')::uuid, (core.manila_now())::date, pg_temp.eggs(200, 0));
  perform set_config('test.unpriced', d.id::text, false);
  if not pg_temp.refused('select unit_cost from core.delivery_lines') or not pg_temp.refused('select total_cost from core.deliveries')
     or exists (select 1 from core.supplier_prices) or not pg_temp.refused(format('select core.set_delivery_cost(%L, %L, 1)', d.id, current_setting('test.egg'))) then
    raise exception 'FAIL: the warehouse supervisor can''t read or set purchase prices by any route';
  end if;

  d := core.record_delivery(current_setting('test.sumilao')::uuid, current_setting('test.mainwh')::uuid, (core.manila_now())::date, pg_temp.eggs(10, 10), 'All crushed in the jeep');
  if d.movement_id is not null then
    raise exception 'FAIL: an all-broken delivery puts nothing in stock';
  end if;

  if not pg_temp.refused(format('select core.record_delivery(%L, %L, %L, pg_temp.eggs(10, 11))', current_setting('test.dalisay'), current_setting('test.mainwh'), (core.manila_now())::date)) then
    raise exception 'FAIL: more broken than delivered should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_delivery(%L, %L, %L, pg_temp.eggs(0, 0))', current_setting('test.dalisay'), current_setting('test.mainwh'), (core.manila_now())::date)) then
    raise exception 'FAIL: nothing delivered should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_delivery(%L, %L, %L, pg_temp.eggs(10, 0))', current_setting('test.dalisay'), current_setting('test.valstore'), (core.manila_now())::date)) then
    raise exception 'FAIL: eggs are received at a warehouse or production area, not a store';
  end if;
  if not pg_temp.refused(format('select core.record_delivery(%L, %L, %L, pg_temp.eggs(10, 0))', current_setting('test.dalisay'), current_setting('test.mainwh'), (core.manila_now())::date + 1)) then
    raise exception 'FAIL: a delivery in the future should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_delivery(%L, %L, %L, jsonb_build_array(jsonb_build_object(''product_id'', %L, ''delivered'', 5)))',
                                current_setting('test.dalisay'), current_setting('test.mainwh'), (core.manila_now())::date, current_setting('test.balut'))) then
    raise exception 'FAIL: cooked balut doesn''t come from egg suppliers';
  end if;
end $$;
reset role;

-- 3. A new price applies to later deliveries only (the CEO sets prices and sees costs)
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
select core.set_supplier_price(:'dalisay', :'egg', 8.25, (core.manila_now())::date, 'Feed cost up') is not null as priced \gset
select core.record_delivery(:'dalisay', :'mainwh', (core.manila_now())::date, pg_temp.eggs(100, 4)) is not null as received \gset
do $$
declare v record; b record_shape;
begin
  if (select total_cost from core.v_deliveries where id = current_setting('test.unpriced')::uuid) is not null then
    raise exception 'FAIL: a delivery without an agreed price waits for one';
  end if;
  if (select unpriced from core.supplier_performance((core.manila_now())::date, (core.manila_now())::date) where supplier_id = current_setting('test.pang')::uuid) <> 200 then
    raise exception 'FAIL: 200 eggs wait for a price';
  end if;
  perform core.set_delivery_cost(current_setting('test.unpriced')::uuid, current_setting('test.egg')::uuid, 8.5);
  if (select total_cost from core.v_deliveries where id = current_setting('test.unpriced')::uuid) <> 1700 then
    raise exception 'FAIL: 200 × ₱8.50 = ₱1,700 once the CEO enters the price';
  end if;
  if (select array_agg(distinct (l ->> 'unit_cost')::numeric order by (l ->> 'unit_cost')::numeric) from core.v_deliveries d cross join jsonb_array_elements(d.lines) l
      where d.supplier_id = current_setting('test.dalisay')::uuid and d.received_on = (core.manila_now())::date
        and l ->> 'product_name' = 'Fresh duck egg')
     is distinct from array[8.00, 8.25]::numeric[] then
    raise exception 'FAIL: the earlier delivery keeps ₱8.00, the new one is ₱8.25';
  end if;
  select * into v from core.supplier_performance((core.manila_now())::date, (core.manila_now())::date)
  where supplier_id = current_setting('test.dalisay')::uuid;
  b := current_setting('test.base')::record_shape;
  if (v.deliveries - b.n, v.delivered - b.del, v.broken - b.br, v.accepted - b.acc, v.cost - b.cost) is distinct from (2, 600, 16, 584, 4696.00::numeric) then
    raise exception 'FAIL: Dalisay today gains 2 deliveries, 600 eggs, 16 broken, 584 good, ₱4,696; got % (before %)', v, b;
  end if;
end $$;
reset role;

-- 4. Who sees deliveries
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select count(*) from core.v_deliveries where received_on = (core.manila_now())::date) < 4
     or exists (select 1 from core.v_supplier_prices) or exists (select 1 from core.v_deliveries where total_cost is not null) then
    raise exception 'FAIL: finance sees deliveries but no purchase prices';
  end if;
  if not pg_temp.refused(format('select core.record_delivery(%L, %L, %L, pg_temp.eggs(10, 0))', current_setting('test.dalisay'), current_setting('test.mainwh'), (core.manila_now())::date)) then
    raise exception 'FAIL: finance does not receive deliveries';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_deliveries) or exists (select 1 from core.supplier_prices) then
    raise exception 'FAIL: a branch manager sees no supplier deliveries or prices';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'whstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.record_delivery(%L, %L, %L, pg_temp.eggs(10, 0))', current_setting('test.dalisay'), current_setting('test.mainwh'), (core.manila_now())::date)) then
    raise exception 'FAIL: warehouse staff don''t receive supplier deliveries';
  end if;
  if not pg_temp.refused('update core.deliveries set total_cost = 1') or not pg_temp.refused('delete from core.delivery_lines') then
    raise exception 'FAIL: deliveries must not be edited or deleted';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'deliveries' and action = 'INSERT') < 4
     or (select count(*) from audit.activity_log where table_name = 'supplier_prices' and action = 'INSERT') < 2
     or not exists (select 1 from audit.activity_log where table_name = 'delivery_lines' and action = 'UPDATE' and actor_roles like '%CEO%') then
    raise exception 'FAIL: deliveries and supplier prices should be audited';
  end if;
end $$;

\echo ALL PROCUREMENT SMOKE CHECKS PASSED
rollback;
