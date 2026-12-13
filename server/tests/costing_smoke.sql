-- =====================================================================
-- Costing smoke test: cost rates, batch cost, unit cost, wholesale profit.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/costing_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as finsup from auth.users where email = 'finance.supervisor@demo.local' \gset
select id as fin    from auth.users where email = 'finance.staff@demo.local' \gset
select id as prod   from auth.users where email = 'production.staff@demo.local' \gset
select id as prodsup from auth.users where email = 'production.supervisor@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as b1 from core.incubation_batches where ref_no = 'BAT-0001' \gset
select id as prodarea from core.inventory_locations where name = 'Production area' \gset
select set_config('test.b1', :'b1', false), set_config('test.prodarea', :'prodarea', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.cost(product text) returns numeric language sql as $$
  select unit_cost from core.unit_costs((core.manila_now())::date) where product_name = product
$$;
create function pg_temp.today() returns date language sql as $$ select (core.manila_now())::date $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. The CEO sets the rates
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  b record;
  w record;
begin
  if not pg_temp.refused('select core.set_cost_rate(''overhead_per_egg'', 1, pg_temp.today() - 1)') then
    raise exception 'FAIL: a rate can''t start in the past';
  end if;
  if not pg_temp.refused('select core.set_cost_rate(''rent'', 1, pg_temp.today())') then
    raise exception 'FAIL: unknown rate';
  end if;
  perform core.set_cost_rate('incubation_per_egg', 0.80, pg_temp.today(), 'Power and labour');
  perform core.set_cost_rate('overhead_per_egg', 0.50, pg_temp.today());
  perform core.set_cost_rate('delivery_per_unit', 0.30, pg_temp.today());
  perform core.set_cost_rate('overhead_per_egg', 0.60, pg_temp.today() + 30, 'New lease');

  -- 2. BAT-0001 (1000 Dalisay eggs, loaded a week ago before any price: the first agreed price, ₱8)
  select * into b from core.batch_costs() where ref_no = 'BAT-0001';
  if (b.egg_unit_cost, b.egg_cost, b.incubation_cost, b.overhead_cost, b.total_cost) is distinct from (8.0000, 8000.00, 800.00, 500.00, 9300.00)
     or b.cost_per_good is not null then
    raise exception 'FAIL: BAT-0001 costs ₱8,000 eggs + ₱800 incubation + ₱500 overhead = ₱9,300, not yet harvested; got %', b;
  end if;
  select * into b from core.batch_costs() where ref_no = 'BAT-0002';
  if b.egg_unit_cost <> 7.75 then
    raise exception 'FAIL: BAT-0002 uses Sumilao''s agreed ₱7.75; got %', b;
  end if;
  select * into b from core.batch_costs() where ref_no = 'BAT-0003';
  if b.egg_unit_cost <> 8.00 then
    raise exception 'FAIL: BAT-0003 uses what Dalisay was paid this week (₱3,904 for 488 good eggs = ₱8); got %', b;
  end if;
  if round(pg_temp.cost('Fresh duck egg'), 2) <> 8.09 then
    raise exception 'FAIL: fresh eggs cost ₱8,132 / 1,005 good = ₱8.09; got %', pg_temp.cost('Fresh duck egg');
  end if;
  -- BAT-0004 (seeded, harvested): 500 Sumilao eggs at ₱7.75 + ₱400 + ₱250 = ₱4,525 over 430 balut + 40 penoy
  select * into b from core.batch_costs() where ref_no = 'BAT-0004';
  if (b.total_cost, b.good, b.cost_per_good) is distinct from (4525.00, 470, 9.6277) then
    raise exception 'FAIL: BAT-0004 ₱4,525 over 470 good = ₱9.6277; got %', b;
  end if;
  if pg_temp.cost('Raw balut') <> 9.6277 then
    raise exception 'FAIL: raw balut costs ₱9.6277 from the one harvest; got %', pg_temp.cost('Raw balut');
  end if;
  select * into w from core.wholesale_profit(pg_temp.today(), pg_temp.today()) where customer_name = 'Malaybalay Balut Traders';
  if (w.units, w.sales, w.fees, w.delivery_cost, w.goods_cost, w.profit) is distinct from (120, 1560.00, 60.00, 36.00, 1155.32, 428.68) then
    raise exception 'FAIL: 120 units, ₱1,560 + ₱60 fee − 120 × ₱9.6277 − ₱36 delivery = ₱428.68; got %', w;
  end if;
end $$;
reset role;

-- 3. Final candling of BAT-0001: 875 of the 903 balut left, and the 85 penoy of the first candling (40 lost in all)
select set_config('request.jwt.claims', json_build_object('sub', :'prod', 'role', 'authenticated')::text, false);
set role authenticated;
select core.final_candling(:'b1', (core.manila_now())::date, 875, 0, 28, :'prodarea', 'Day 17') is not null as harvested;
reset role;

select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  b record;
  w record;
begin
  select * into b from core.batch_costs() where ref_no = 'BAT-0001';
  if (b.good, b.cost_per_good, b.loss_cost) is distinct from (960, 9.6875, 372.00) then
    raise exception 'FAIL: ₱9,300 over 960 good pieces = ₱9.6875 each; 40 lost = ₱372; got %', b;
  end if;
  -- Both harvests: (₱9,300 + ₱4,525) / (960 + 470) = ₱9.6678
  if pg_temp.cost('Raw balut') <> 9.6678 or pg_temp.cost('Penoy') <> 9.6678 then
    raise exception 'FAIL: raw balut and penoy cost ₱9.6678; got % / %', pg_temp.cost('Raw balut'), pg_temp.cost('Penoy');
  end if;
  select * into w from core.wholesale_profit(pg_temp.today(), pg_temp.today()) where customer_name = 'Malaybalay Balut Traders';
  if (w.goods_cost, w.profit) is distinct from (1160.14, 423.86) then
    raise exception 'FAIL: 120 × ₱9.6678 = ₱1,160.14; profit ₱1,560 + ₱60 − ₱1,160.14 − ₱36 = ₱423.86; got %', w;
  end if;
  if (select count(*) from core.v_cost_rates where scheduled) <> 1 then
    raise exception 'FAIL: the new overhead rate is scheduled';
  end if;
end $$;
reset role;

-- 4. Costs are for the CEO only
select set_config('request.jwt.claims', json_build_object('sub', :'finsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.batch_costs()) or exists (select 1 from core.v_cost_rates) or exists (select 1 from core.unit_costs(pg_temp.today()))
     or exists (select 1 from core.wholesale_profit(pg_temp.today(), pg_temp.today())) or not pg_temp.refused('select core.set_cost_rate(''overhead_per_egg'', 1, pg_temp.today())') then
    raise exception 'FAIL: finance supervisors see no costs and set no rates';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.batch_costs()) or exists (select 1 from core.v_cost_rates) or exists (select 1 from core.unit_costs(pg_temp.today()))
     or exists (select 1 from core.wholesale_profit(pg_temp.today(), pg_temp.today())) or not pg_temp.refused('select core.set_cost_rate(''overhead_per_egg'', 1, pg_temp.today())') then
    raise exception 'FAIL: finance staff see no costs and set no rates';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'prodsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.batch_costs()) or exists (select 1 from core.v_cost_rates) or exists (select 1 from core.unit_costs(pg_temp.today()))
     or exists (select 1 from core.wholesale_profit(pg_temp.today(), pg_temp.today())) or not pg_temp.refused('select core.set_cost_rate(''overhead_per_egg'', 1, pg_temp.today())') then
    raise exception 'FAIL: production supervisors see no costs and set no rates';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.batch_costs()) or exists (select 1 from core.v_cost_rates) or exists (select 1 from core.unit_costs(pg_temp.today())) then
    raise exception 'FAIL: a branch manager sees no costs';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'cost_rates') < 4 then
    raise exception 'FAIL: cost rates are audited';
  end if;
end $$;

\echo ALL COSTING SMOKE CHECKS PASSED
rollback;
