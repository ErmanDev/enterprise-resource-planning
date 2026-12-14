-- =====================================================================
-- Transfers, returns and damages smoke test. Run against the seeded local DB
-- (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/stock_transfers_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as whs   from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as staff from auth.users where email = 'warehouse.staff@demo.local' \gset
select id as mgr   from auth.users where email = 'valencia.manager@demo.local' \gset
select id as balut from core.products where name = 'Cooked balut' \gset
select id as penoy from core.products where name = 'Penoy' \gset
select id as valstore from core.inventory_locations where name = 'Valencia store' \gset
insert into core.inventory_locations (name, kind) values ('Test shelf', 'warehouse') returning id as shelf \gset
insert into core.inventory_locations (name, kind, is_active) values ('Test closed shelf', 'warehouse', false) returning id as closed \gset
insert into core.inventory_locations (name, kind) values ('Test shelf 2', 'warehouse') returning id as shelf2 \gset
select set_config('test.balut', :'balut', false), set_config('test.penoy', :'penoy', false),
       set_config('test.shelf', :'shelf', false), set_config('test.closed', :'closed', false),
       set_config('test.valstore', :'valstore', false), set_config('test.shelf2', :'shelf2', false);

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

-- 1. Warehouse supervisor: transfer to another shelf, damage, and the refusals
select set_config('request.jwt.claims', json_build_object('sub', :'whs', 'role', 'authenticated')::text, false);
set role authenticated;
select core.record_stock('opening', :'shelf', (core.manila_now())::date,
  jsonb_build_array(jsonb_build_object('product_id', :'balut', 'qty', 100), jsonb_build_object('product_id', :'penoy', 'qty', 20)));

do $$
declare
  shelf text := current_setting('test.shelf');
  vals  text := current_setting('test.shelf2');
  balut text := current_setting('test.balut');
  penoy text := current_setting('test.penoy');
  today date := (core.manila_now())::date;
  one   jsonb := jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 1));
  val_before integer := pg_temp.on_hand(vals, balut);
  mov   core.stock_movements;
begin
  mov := core.record_stock('transfer', shelf::uuid, today,
    jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 30), jsonb_build_object('product_id', penoy, 'qty', 5)),
    null, vals::uuid);
  if pg_temp.on_hand(shelf, balut) <> 70 or pg_temp.on_hand(shelf, penoy) <> 15 or pg_temp.on_hand(vals, balut) <> val_before + 30 then
    raise exception 'FAIL: transfer should move 30 balut and 5 penoy from one shelf to the other';
  end if;
  if (select count(*) from core.stock_movement_lines where movement_id = mov.id) <> 4
     or mov.from_location_id <> shelf::uuid or mov.to_location_id <> vals::uuid then
    raise exception 'FAIL: a transfer is one movement with a line on each side, and records both places';
  end if;
  if (select other_location_name from core.v_stock_history where movement_id = mov.id and location_id = shelf::uuid and product_id = balut::uuid) <> 'Test shelf 2' then
    raise exception 'FAIL: history should show where the stock went';
  end if;

  perform core.record_stock('damage', shelf::uuid, today, jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 4)), 'Dropped a tray');
  if pg_temp.on_hand(shelf, balut) <> 66 then
    raise exception 'FAIL: damage of 4 should leave 66, got %', pg_temp.on_hand(shelf, balut);
  end if;

  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'damage', shelf, today, one)) then
    raise exception 'FAIL: a damage without a note should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, %L)', 'damage', shelf, today,
      jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', -4)), 'minus')) then
    raise exception 'FAIL: a damage is entered as a positive number';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L)', 'transfer', shelf, today, one)) then
    raise exception 'FAIL: a transfer without a destination should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, null, %L)', 'transfer', shelf, today, one, shelf)) then
    raise exception 'FAIL: a transfer to the same location should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, null, %L)', 'transfer', shelf, today, one, current_setting('test.closed'))) then
    raise exception 'FAIL: a transfer to a closed location should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, null, %L)', 'receipt', shelf, today, one, vals)) then
    raise exception 'FAIL: a receipt must not name a destination';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, null, %L)', 'transfer', shelf, today,
      jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 500)), vals)) then
    raise exception 'FAIL: transferring more than is on hand should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, %L, %L)', 'return', shelf, today, one, null, vals)) then
    raise exception 'FAIL: a return without a reason should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, null, %L)', 'transfer', shelf, today, one, current_setting('test.valstore'))) then
    raise exception 'FAIL: stock for a branch goes as a delivery, so the branch confirms it';
  end if;
  if pg_temp.on_hand(shelf, balut) <> 66 or pg_temp.on_hand(vals, balut) <> val_before + 30 then
    raise exception 'FAIL: refused movements must not change any balance';
  end if;
end $$;
reset role;

-- 2. Warehouse staff can record damage
select set_config('request.jwt.claims', json_build_object('sub', :'staff', 'role', 'authenticated')::text, false);
set role authenticated;
select core.record_stock('damage', :'shelf', (core.manila_now())::date, jsonb_build_array(jsonb_build_object('product_id', :'penoy', 'qty', 1)), 'Cracked');
reset role;

-- 3. Valencia manager: receives 30, returns some, can't move central stock
select set_config('request.jwt.claims', json_build_object('sub', :'whs', 'role', 'authenticated')::text, false);
set role authenticated;
select (core.assign_delivery(:'shelf', :'valstore', null, (core.manila_now())::date, jsonb_build_array(jsonb_build_object('product_id', :'balut', 'qty', 30)))).id as dsp \gset
select (core.dispatch_out(:'dsp')).status \gset
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
select (core.receive_delivery(:'dsp', jsonb_build_array(jsonb_build_object('product_id', :'balut', 'received', 30)))).status \gset
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  shelf text := current_setting('test.shelf');
  vals  text := current_setting('test.valstore');
  balut text := current_setting('test.balut');
  today date := (core.manila_now())::date;
begin
  if not exists (select 1 from core.v_stock_history where location_id = vals::uuid and kind = 'delivery' and qty = 30) then
    raise exception 'FAIL: manager should see the delivery that arrived';
  end if;
  if exists (select 1 from core.v_stock_history where location_id = shelf::uuid) then
    raise exception 'FAIL: manager should not see the central side of the transfer';
  end if;
  perform core.record_stock('return', vals::uuid, today, jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 10)), 'Unsold at closing', shelf::uuid);
  if not pg_temp.refused(format('select core.record_stock(%L, %L, %L, %L, null, %L)', 'transfer', shelf, today,
      jsonb_build_array(jsonb_build_object('product_id', balut, 'qty', 1)), vals)) then
    raise exception 'FAIL: manager should not move central stock';
  end if;
end $$;
reset role;

do $$ begin
  if pg_temp.on_hand(current_setting('test.shelf'), current_setting('test.balut')) <> 46 then
    raise exception 'FAIL: the return of 10 should bring the shelf from 36 to 46, got %', pg_temp.on_hand(current_setting('test.shelf'), current_setting('test.balut'));
  end if;
  if pg_temp.on_hand(current_setting('test.shelf'), current_setting('test.penoy')) <> 14 then
    raise exception 'FAIL: staff damage should leave 14 penoy';
  end if;
end $$;

\echo ALL STOCK TRANSFER SMOKE CHECKS PASSED
rollback;
