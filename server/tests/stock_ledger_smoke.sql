-- =====================================================================
-- Stock ledger smoke test. Run against the seeded local DB
-- (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/stock_ledger_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as whs    from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as staff  from auth.users where email = 'warehouse.staff@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select id as balut from core.products where name = 'Cooked balut' \gset
select id as penoy from core.products where name = 'Penoy' \gset
select id as valstore from core.inventory_locations where name = 'Valencia store' \gset
-- Two fresh central locations so the numbers start at zero
insert into core.inventory_locations (name, kind) values ('Test shelf', 'warehouse') returning id as shelf \gset
insert into core.inventory_locations (name, kind, is_active) values ('Test closed shelf', 'warehouse', false) returning id as closed \gset
select set_config('test.balut', :'balut', false), set_config('test.penoy', :'penoy', false),
       set_config('test.shelf', :'shelf', false), set_config('test.closed', :'closed', false),
       set_config('test.valstore', :'valstore', false);

create function pg_temp.on_hand(loc text, prd text) returns integer language sql as
  $$ select coalesce((select qty from core.stock_balances where location_id = loc::uuid and product_id = prd::uuid), 0) $$;
create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Warehouse supervisor: opening, receipt, adjustment, and the refusals
select set_config('request.jwt.claims', json_build_object('sub', :'whs', 'role', 'authenticated')::text, false);
set role authenticated;

select ref_no as mov_ref from core.record_stock('opening', :'shelf', (core.manila_now())::date,
  jsonb_build_array(jsonb_build_object('product_id', :'balut', 'qty', 100), jsonb_build_object('product_id', :'penoy', 'qty', 50))) \gset
\echo Movement recorded: :mov_ref
select core.record_stock('receipt', :'shelf', (core.manila_now())::date, jsonb_build_array(jsonb_build_object('product_id', :'balut', 'qty', 30)));
select core.record_stock('adjustment', :'shelf', (core.manila_now())::date,
  jsonb_build_array(jsonb_build_object('product_id', :'balut', 'qty', -5)), 'Five cracked in the crate');

do $$
declare
  shelf text := current_setting('test.shelf');
  balut text := current_setting('test.balut');
  penoy text := current_setting('test.penoy');
  today date := (core.manila_now())::date;
  one   jsonb := jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 1));
begin
  if pg_temp.on_hand(shelf, balut) <> 125 or pg_temp.on_hand(shelf, penoy) <> 50 then
    raise exception 'FAIL: balances should be 125 balut and 50 penoy, got % and %', pg_temp.on_hand(shelf, balut), pg_temp.on_hand(shelf, penoy);
  end if;
  if (select count(*) from core.v_stock_history where location_id = shelf::uuid) <> 4 then
    raise exception 'FAIL: history should have 4 lines';
  end if;
  if (select sum(qty) from core.v_stock_history where location_id = shelf::uuid and product_id = balut::uuid) <> pg_temp.on_hand(shelf, balut) then
    raise exception 'FAIL: balance must equal the sum of its history';
  end if;

  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'opening', shelf, today, one)) then
    raise exception 'FAIL: a second opening for the same product should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'receipt', shelf, today,
      jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', -3)))) then
    raise exception 'FAIL: a negative receipt should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'receipt', shelf, today + 1, one)) then
    raise exception 'FAIL: a future date should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'adjustment', shelf, today, one)) then
    raise exception 'FAIL: an adjustment without a reason should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, %L)', 'adjustment', shelf, today,
      jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', -200)), 'too much')) then
    raise exception 'FAIL: taking more than is on hand should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'receipt', shelf, today, one || one)) then
    raise exception 'FAIL: the same product twice in one movement should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'receipt', current_setting('test.closed'), today, one)) then
    raise exception 'FAIL: a closed location should be refused';
  end if;
  if pg_temp.on_hand(shelf, balut) <> 125 then
    raise exception 'FAIL: refused movements must not change the balance';
  end if;

  if not pg_temp.refused(format('insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
      select movement_id, location_id, product_id, 999, occurred_on from core.stock_movement_lines limit 1')) then
    raise exception 'FAIL: lines must only be written through record_stock';
  end if;
  if not pg_temp.refused(format('update core.stock_balances set qty = 1 where location_id = %L', shelf)) then
    raise exception 'FAIL: balances must not be editable';
  end if;
  if not pg_temp.refused('delete from core.stock_movements') then
    raise exception 'FAIL: movements must not be deletable';
  end if;
end $$;
reset role;

-- 2. Warehouse staff: records receipts, can't adjust
select set_config('request.jwt.claims', json_build_object('sub', :'staff', 'role', 'authenticated')::text, false);
set role authenticated;
select core.record_stock('receipt', :'shelf', (core.manila_now())::date, jsonb_build_array(jsonb_build_object('product_id', :'penoy', 'qty', 10)));
do $$ begin
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, %L)', 'adjustment', current_setting('test.shelf'), (core.manila_now())::date,
      jsonb_build_array(jsonb_build_object('product_id', current_setting('test.penoy'), 'qty', -1)), 'staff try')) then
    raise exception 'FAIL: warehouse staff should not adjust stock';
  end if;
end $$;
reset role;

-- 3. Valencia manager: own branch only, for seeing and recording
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare before integer := pg_temp.on_hand(current_setting('test.valstore'), current_setting('test.balut'));
begin
  perform core.record_stock('receipt', current_setting('test.valstore')::uuid, (core.manila_now())::date,
    jsonb_build_array(jsonb_build_object('product_id', current_setting('test.balut'), 'qty', 40)));
  if pg_temp.on_hand(current_setting('test.valstore'), current_setting('test.balut')) <> before + 40 then
    raise exception 'FAIL: manager receipt at Valencia store should add 40';
  end if;
  if exists (select 1 from core.v_stock_on_hand where location_id = current_setting('test.shelf')::uuid)
     or exists (select 1 from core.v_stock_history where location_id = current_setting('test.shelf')::uuid) then
    raise exception 'FAIL: manager should not see central stock';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'receipt', current_setting('test.shelf'), (core.manila_now())::date,
      jsonb_build_array(jsonb_build_object('product_id', current_setting('test.balut'), 'qty', 1)))) then
    raise exception 'FAIL: manager should not record central stock';
  end if;
end $$;
reset role;

-- 4. Vendor (no stock permission) sees only the stock they carry
select set_config('request.jwt.claims', json_build_object('sub', :'vendor', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_stock_on_hand where location_kind <> 'vendor')
     or exists (select 1 from core.v_stock_history h join core.inventory_locations l on l.id = h.location_id where l.kind <> 'vendor') then
    raise exception 'FAIL: vendor should not see stock outside their own location';
  end if;
end $$;
reset role;

-- 5. Each movement is in the audit log
do $$ begin
  if (select count(*) from audit.activity_log a join core.stock_movements m on a.record_id = m.id::text
        where a.table_name = 'stock_movements'
          and m.id in (select movement_id from core.stock_movement_lines where location_id = current_setting('test.shelf')::uuid)) <> 4 then
    raise exception 'FAIL: each movement should be audited';
  end if;
end $$;

\echo ALL STOCK LEDGER SMOKE CHECKS PASSED
rollback;
