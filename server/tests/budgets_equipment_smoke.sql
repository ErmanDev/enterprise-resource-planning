-- =====================================================================
-- Budgets, equipment and supplies smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/budgets_equipment_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as finsup from auth.users where email = 'finance.supervisor@demo.local' \gset
select id as fin    from auth.users where email = 'finance.staff@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as whsup  from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as driver from auth.users where email = 'delivery.driver@demo.local' \gset
select id as valencia from core.branches where name = 'Valencia' \gset
select id as kalilangan from core.branches where name = 'Kalilangan' \gset
select set_config('test.valencia', :'valencia', false), set_config('test.kalilangan', :'kalilangan', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.month() returns date language sql as $$ select date_trunc('month', (core.manila_now())::date)::date $$;
create function pg_temp.cat(n text) returns uuid language sql as $$ select id from core.expense_categories where name = n $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Budgets: finance sets them; budget vs actual
select set_config('request.jwt.claims', json_build_object('sub', :'finsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  r record;
  n integer;
begin
  -- Start clean whatever the seed set for this month and last
  perform core.set_budget(pg_temp.month(), null, pg_temp.cat('Electricity'), 3000);
  perform core.set_budget(pg_temp.month(), null, pg_temp.cat('Electricity'), 3000);   -- setting again updates
  perform core.set_budget(pg_temp.month(), current_setting('test.valencia')::uuid, pg_temp.cat('Firewood or cooking fuel'), 2000);
  if not pg_temp.refused('select core.set_budget(pg_temp.month(), null, pg_temp.cat(''Fuel''), -1)') then
    raise exception 'FAIL: no negative budgets';
  end if;
  if not pg_temp.refused('select core.set_budget((pg_temp.month() - interval ''3 months'')::date, null, pg_temp.cat(''Fuel''), 1)') then
    raise exception 'FAIL: old months are closed';
  end if;
  select * into r from core.budget_vs_actual(pg_temp.month()) where branch_name = 'Head office' and category_name = 'Electricity';
  if (r.budget, r.spent, r.pending) is distinct from (3000.00, 3250.00, 0::numeric) then
    raise exception 'FAIL: head-office electricity ₱3,250 spent of ₱3,000; got %', r;
  end if;
  select * into r from core.budget_vs_actual(pg_temp.month()) where branch_name = 'Head office' and category_name = 'Fuel';
  if (r.budget, r.spent, r.pending) is distinct from (2000.00, 0::numeric, 1200.00) then
    raise exception 'FAIL: fuel ₱2,000 budget, ₱1,200 diesel waiting; got %', r;
  end if;
  select * into r from core.budget_vs_actual(pg_temp.month()) where branch_name = 'Valencia' and category_name = 'Firewood or cooking fuel';
  if (r.budget, r.spent, r.pending) is distinct from (2000.00, 0::numeric, 450.00) then
    raise exception 'FAIL: Valencia firewood ₱2,000 budget, ₱450 waiting; got %', r;
  end if;
  -- Next month starts as a copy
  n := core.copy_budgets((pg_temp.month() + interval '1 month')::date);
  if n < 2 or (select count(*) from core.budgets where month = (pg_temp.month() + interval '1 month')::date) < 2 then
    raise exception 'FAIL: next month copies this month''s budgets; got %', n;
  end if;
  if core.copy_budgets((pg_temp.month() + interval '1 month')::date) <> 0 then
    raise exception 'FAIL: copying again adds nothing';
  end if;
end $$;
reset role;

select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.budget_vs_actual(pg_temp.month()) where branch_name <> 'Valencia') then
    raise exception 'FAIL: the Valencia manager sees only Valencia''s budget';
  end if;
  if not exists (select 1 from core.budget_vs_actual(pg_temp.month()) where branch_name = 'Valencia') then
    raise exception 'FAIL: the Valencia manager sees Valencia''s budget';
  end if;
  if not pg_temp.refused(format('select core.set_budget(pg_temp.month(), %L, pg_temp.cat(''Chili''), 100)', current_setting('test.valencia'))) then
    raise exception 'FAIL: only finance sets budgets';
  end if;
end $$;
reset role;

-- 2. Equipment: the Valencia manager registers for Valencia only
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
insert into core.equipment (name, type, asset_class, branch_id, condition, acquired_on, purchase_cost, replacement_cost)
values ('Test scale', 'Weighing scale', 'repairable', :'valencia', 'good', current_date - 100, 1500, 1800) returning id as scale \gset
select set_config('test.scale', :'scale', false);
do $$
declare e record;
begin
  if not pg_temp.refused(format('insert into core.equipment (name, asset_class, branch_id) values (''x'', ''durable'', %L)', current_setting('test.kalilangan'))) then
    raise exception 'FAIL: the Valencia manager doesn''t register for Kalilangan';
  end if;
  if not pg_temp.refused('insert into core.equipment (name, asset_class) values (''x'', ''durable'')') then
    raise exception 'FAIL: the Valencia manager doesn''t register for head office';
  end if;
  update core.equipment set condition = 'needs_repair', note = 'Reads 20 g heavy' where id = current_setting('test.scale')::uuid;
  select * into e from core.v_equipment where id = current_setting('test.scale')::uuid;
  if e.ref_no !~ '^EQP-\d{4,}$' or e.condition <> 'needs_repair' or not e.can_manage then
    raise exception 'FAIL: EQP number, needs repair, manageable; got %', e;
  end if;
  if not pg_temp.refused(format('update core.equipment set branch_id = %L where id = %L', current_setting('test.kalilangan'), current_setting('test.scale'))) then
    raise exception 'FAIL: the Valencia manager can''t move equipment to Kalilangan';
  end if;
end $$;
do $$ begin
  if not pg_temp.refused(format('select core.dispose_equipment(%L, '' '')', current_setting('test.scale'))) then
    raise exception 'FAIL: disposing needs a reason';
  end if;
  perform core.dispose_equipment(current_setting('test.scale')::uuid, 'Beyond repair; sold for parts');
  if (select status from core.v_equipment where id = current_setting('test.scale')::uuid) <> 'disposed' then
    raise exception 'FAIL: disposed';
  end if;
  update core.equipment set condition = 'good' where id = current_setting('test.scale')::uuid;
  if (select condition from core.equipment where id = current_setting('test.scale')::uuid) <> 'needs_repair' then
    raise exception 'FAIL: a disposed item can''t be edited';
  end if;
end $$;
reset role;

-- 3. Supplies
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
insert into core.supplies (name, unit, branch_id, reorder_level) values ('Test trays', 'pcs', :'valencia', 50) returning id as trays \gset
select set_config('test.trays', :'trays', false);
do $$
declare s record;
begin
  if core.record_supply(current_setting('test.trays')::uuid, 'received', 200, 'From the supplier') <> 200 then
    raise exception 'FAIL: 200 in';
  end if;
  if core.record_supply(current_setting('test.trays')::uuid, 'used', 120) <> 80 then
    raise exception 'FAIL: 80 left after using 120';
  end if;
  if not pg_temp.refused(format('select core.record_supply(%L, ''used'', 81)', current_setting('test.trays'))) then
    raise exception 'FAIL: can''t use more than on hand';
  end if;
  if core.record_supply(current_setting('test.trays')::uuid, 'count', 45, 'Counted on the shelf') <> 45 then
    raise exception 'FAIL: the count sets on hand to 45';
  end if;
  if core.record_supply(current_setting('test.trays')::uuid, 'count', 45) <> 45
     or (select count(*) from core.supply_movements where supply_id = current_setting('test.trays')::uuid) <> 3 then
    raise exception 'FAIL: a count that matches records nothing';
  end if;
  select * into s from core.v_supplies where id = current_setting('test.trays')::uuid;
  if (s.on_hand, s.low) is distinct from (45, true) then
    raise exception 'FAIL: 45 on hand is at or below the reorder level of 50; got %', s;
  end if;
  if not pg_temp.refused(format('select core.record_supply(%L, ''received'', 0)', current_setting('test.trays'))) then
    raise exception 'FAIL: received must be more than zero';
  end if;
end $$;
reset role;

-- 4. Who sees what
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not exists (select 1 from core.v_equipment where id = current_setting('test.scale')::uuid)
     or exists (select 1 from core.v_equipment where can_manage) then
    raise exception 'FAIL: finance staff see equipment but don''t manage it';
  end if;
  if not pg_temp.refused(format('select core.record_supply(%L, ''used'', 1)', current_setting('test.trays'))) then
    raise exception 'FAIL: finance staff don''t record supplies';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'driver', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_equipment) or exists (select 1 from core.v_supplies) or exists (select 1 from core.budgets) then
    raise exception 'FAIL: a driver sees no equipment, supplies or budgets';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name in ('equipment', 'supply_movements', 'budgets')) < 6 then
    raise exception 'FAIL: equipment, supplies and budgets are audited';
  end if;
end $$;

\echo ALL BUDGET AND EQUIPMENT SMOKE CHECKS PASSED
rollback;
