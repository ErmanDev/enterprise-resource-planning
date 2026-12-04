-- =====================================================================
-- Physical counts and day summary smoke test. Run against the seeded local DB
-- (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/stock_counts_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as whs   from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as staff from auth.users where email = 'warehouse.staff@demo.local' \gset
select id as mgr   from auth.users where email = 'valencia.manager@demo.local' \gset
select id as balut from core.products where name = 'Cooked balut' \gset
select id as penoy from core.products where name = 'Penoy' \gset
select id as raw   from core.products where name = 'Raw balut' \gset
insert into core.inventory_locations (name, kind) values ('Test shelf', 'warehouse') returning id as shelf \gset
insert into core.inventory_locations (name, kind, is_active) values ('Test closed shelf', 'warehouse', false) returning id as closed \gset
select set_config('test.balut', :'balut', false), set_config('test.penoy', :'penoy', false), set_config('test.raw', :'raw', false),
       set_config('test.shelf', :'shelf', false), set_config('test.closed', :'closed', false);

create function pg_temp.on_hand(loc text, prd text) returns integer language sql as
  $$ select coalesce((select qty from core.stock_balances where location_id = loc::uuid and product_id = prd::uuid), 0) $$;
create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.line(prd text, n integer) returns jsonb language sql as
  $$ select jsonb_build_object('product_id', prd, 'counted', n) $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Warehouse supervisor: a day of movements, then a count
select set_config('request.jwt.claims', json_build_object('sub', :'whs', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  shelf text := current_setting('test.shelf');
  balut text := current_setting('test.balut');
  penoy text := current_setting('test.penoy');
  raw   text := current_setting('test.raw');
  today date := (core.manila_now())::date;
  c     core.stock_counts;
  s     record;
begin
  perform core.record_stock('receipt', shelf::uuid, today - 1, jsonb_build_array(jsonb_build_object('product_id', penoy, 'qty', 4)));
  perform core.record_stock('receipt', shelf::uuid, today, jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 100), jsonb_build_object('product_id', penoy, 'qty', 20)));
  perform core.record_stock('receipt', shelf::uuid, today, jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 10)));
  perform core.record_stock('damage', shelf::uuid, today, jsonb_build_array(jsonb_build_object('product_id', penoy, 'qty', 2)), 'Cracked');

  -- Refusals first, so the balances stay 110 balut and 22 penoy
  if not pg_temp.refused(format('select core.record_count(%L, %L)', shelf, jsonb_build_array(pg_temp.line(balut, 110)))) then
    raise exception 'FAIL: a count that leaves out a product on hand should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_count(%L, %L)', shelf, jsonb_build_array(pg_temp.line(balut, -1), pg_temp.line(penoy, 22)))) then
    raise exception 'FAIL: a negative count should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_count(%L, %L)', shelf, jsonb_build_array(pg_temp.line(balut, 1), pg_temp.line(balut, 2), pg_temp.line(penoy, 22)))) then
    raise exception 'FAIL: the same product twice should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_count(%L, %L)', current_setting('test.closed'), jsonb_build_array(pg_temp.line(balut, 1)))) then
    raise exception 'FAIL: a closed location should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'count', shelf, today, jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 1)))) then
    raise exception 'FAIL: count corrections must not be posted by hand';
  end if;

  -- 3 balut missing, penoy right, 5 raw balut found that weren't on record
  c := core.record_count(shelf::uuid, jsonb_build_array(pg_temp.line(balut, 107), pg_temp.line(penoy, 22), pg_temp.line(raw, 5)), 'Month-end count');
  if c.movement_id is null or c.ref_no !~ '^CNT-' then
    raise exception 'FAIL: a count with differences should post a correction';
  end if;
  if pg_temp.on_hand(shelf, balut) <> 107 or pg_temp.on_hand(shelf, penoy) <> 22 or pg_temp.on_hand(shelf, raw) <> 5 then
    raise exception 'FAIL: after the count stock should be 107 balut, 22 penoy, 5 raw';
  end if;
  if (select count(*) from core.stock_movement_lines where movement_id = c.movement_id) <> 2 then
    raise exception 'FAIL: only products that were off get a correction line';
  end if;
  if (select jsonb_array_length(discrepancies) from core.v_stock_counts where id = c.id) <> 2
     or (select products from core.v_stock_counts where id = c.id) <> 3 then
    raise exception 'FAIL: the count should list 3 products, 2 of them off';
  end if;

  c := core.record_count(shelf::uuid, jsonb_build_array(pg_temp.line(balut, 107), pg_temp.line(penoy, 22), pg_temp.line(raw, 5)));
  if c.movement_id is not null then
    raise exception 'FAIL: a count with nothing off should not post a correction';
  end if;

  -- Day summary: today
  select * into s from core.stock_day_summary(shelf::uuid, today) where product_id = balut::uuid;
  if (s.start_qty, s.received, s.count_fix, s.end_qty) is distinct from (0, 110, -3, 107) then
    raise exception 'FAIL: today''s balut should be 0 + 110 - 3 = 107, got %', s;
  end if;
  select * into s from core.stock_day_summary(shelf::uuid, today) where product_id = penoy::uuid;
  if (s.start_qty, s.received, s.damaged, s.end_qty) is distinct from (4, 20, 2, 22) then
    raise exception 'FAIL: today''s penoy should be 4 + 20 - 2 = 22, got %', s;
  end if;
  -- Yesterday: only the backdated penoy
  if (select count(*) from core.stock_day_summary(shelf::uuid, today - 1)) <> 1
     or (select end_qty from core.stock_day_summary(shelf::uuid, today - 1)) <> 4 then
    raise exception 'FAIL: yesterday should show only 4 penoy';
  end if;
end $$;
reset role;

-- 2. Warehouse staff can count
select set_config('request.jwt.claims', json_build_object('sub', :'staff', 'role', 'authenticated')::text, false);
set role authenticated;
select ref_no as staff_count from core.record_count(:'shelf',
  jsonb_build_array(pg_temp.line(:'balut', 107), pg_temp.line(:'penoy', 21), pg_temp.line(:'raw', 5))) \gset
\echo Staff count: :staff_count
reset role;

-- 3. Valencia manager can't count or see central stock
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.record_count(%L, %L)', current_setting('test.shelf'),
      jsonb_build_array(pg_temp.line(current_setting('test.balut'), 1)))) then
    raise exception 'FAIL: manager should not count central stock';
  end if;
  if exists (select 1 from core.v_stock_counts where location_id = current_setting('test.shelf')::uuid)
     or exists (select 1 from core.stock_day_summary(current_setting('test.shelf')::uuid, (core.manila_now())::date)) then
    raise exception 'FAIL: manager should not see central counts or summaries';
  end if;
end $$;
reset role;

-- 4. Counts are audited
do $$ begin
  if (select count(*) from audit.activity_log a join core.stock_counts c on a.record_id = c.id::text
        where a.table_name = 'stock_counts' and c.location_id = current_setting('test.shelf')::uuid) < 3 then
    raise exception 'FAIL: each count should be audited';
  end if;
end $$;

\echo ALL STOCK COUNT SMOKE CHECKS PASSED
rollback;
