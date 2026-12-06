-- =====================================================================
-- Returns smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/returns_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as mgr     from auth.users where email = 'valencia.manager@demo.local' \gset
select id as att     from auth.users where email = 'kiosk.attendant@demo.local' \gset
select id as fin     from auth.users where email = 'finance.staff@demo.local' \gset
select id as whstaff from auth.users where email = 'warehouse.staff@demo.local' \gset
select id as val_store from core.inventory_locations where name = 'Valencia store' \gset
select id as kiosk from core.inventory_locations where name = 'Kalilangan public market kiosk' \gset
select id as balut from core.products where name = 'Cooked balut' \gset
select id as penoy from core.products where name = 'Penoy' \gset
select id as raw   from core.products where name = 'Raw balut' \gset
select set_config('test.val_store', :'val_store', false), set_config('test.kiosk', :'kiosk', false),
       set_config('test.balut', :'balut', false), set_config('test.penoy', :'penoy', false), set_config('test.raw', :'raw', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.line(prd text, qty integer, cond text default 'resell') returns jsonb language sql as $$
  select jsonb_build_object('product_id', current_setting('test.' || prd), 'qty', qty, 'condition', cond)
$$;
create function pg_temp.on_hand(loc text, prd text) returns integer language sql as $$
  select coalesce((select qty from core.stock_balances where location_id = current_setting('test.' || loc)::uuid
                                                          and product_id = current_setting('test.' || prd)::uuid), 0)
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Valencia manager sells 4 balut + 2 penoy, then takes some back
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
select id as sale from core.record_sale(gen_random_uuid(), :'val_store',
  jsonb_build_array(pg_temp.line('balut', 4) - 'condition', pg_temp.line('penoy', 2) - 'condition'), 124, 0) \gset
select id as old_sale from core.record_sale(gen_random_uuid(), :'val_store', jsonb_build_array(pg_temp.line('balut', 1) - 'condition'), 22, 0) \gset
select set_config('test.sale', :'sale', false), set_config('test.old_sale', :'old_sale', false);
do $$
declare
  sale text := current_setting('test.sale');
  balut0 integer := pg_temp.on_hand('val_store', 'balut');
  penoy0 integer := pg_temp.on_hand('val_store', 'penoy');
  cid uuid := gen_random_uuid();
  r core.sale_returns;
  again core.sale_returns;
  v record;
  d record;
begin
  r := core.record_return(cid, sale::uuid,
         jsonb_build_array(pg_temp.line('balut', 1), pg_temp.line('balut', 1, 'damaged'), pg_temp.line('penoy', 1)),
         40, 22, 'Customer changed their mind; one balut was cracked');
  if r.ref_no !~ '^RET-\d{4,}$' or r.total <> 62 then
    raise exception 'FAIL: returning 2 balut + 1 penoy refunds ₱62 with a RET number, got %', r;
  end if;
  if (pg_temp.on_hand('val_store', 'balut'), pg_temp.on_hand('val_store', 'penoy')) is distinct from (balut0 + 1, penoy0 + 1) then
    raise exception 'FAIL: the good balut and penoy go back on hand; the cracked one does not';
  end if;
  again := core.record_return(cid, sale::uuid, jsonb_build_array(pg_temp.line('balut', 1)), 22, 0, 'resend');
  if again.id <> r.id or pg_temp.on_hand('val_store', 'balut') <> balut0 + 1 then
    raise exception 'FAIL: a resend returns the saved return and changes no stock';
  end if;

  select * into v from core.v_sales where id = sale::uuid;
  if v.returned <> 62 or (select (x ->> 'returned')::integer from jsonb_array_elements(v.items) x where x ->> 'product_name' = 'Cooked balut') <> 2
     or jsonb_array_length(v.returns) <> 1 or v.returns -> 0 ->> 'by' is null then
    raise exception 'FAIL: the sale shows ₱62 returned, 2 balut back, and the return with who took it; got %', v;
  end if;
  select * into d from core.stock_day_summary(current_setting('test.val_store')::uuid, (core.manila_now())::date) where product_name = 'Cooked balut';
  if d.damaged < 1 then
    raise exception 'FAIL: the cracked balut counts as damaged at the store, got %', d;
  end if;

  if not pg_temp.refused(format('select core.record_return(gen_random_uuid(), %L, jsonb_build_array(pg_temp.line(''balut'', 3)), 66, 0, ''x'')', sale)) then
    raise exception 'FAIL: returning more than is left of the sale (2) should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_return(gen_random_uuid(), %L, jsonb_build_array(pg_temp.line(''raw'', 1)), 15, 0, ''x'')', sale)) then
    raise exception 'FAIL: a product that wasn''t on the sale should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_return(gen_random_uuid(), %L, jsonb_build_array(pg_temp.line(''penoy'', 1)), 10, 0, ''x'')', sale)) then
    raise exception 'FAIL: a refund that doesn''t match the sale price should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_return(gen_random_uuid(), %L, jsonb_build_array(pg_temp.line(''penoy'', 1)), 18, 0, ''  '')', sale)) then
    raise exception 'FAIL: a return needs a reason';
  end if;
  if not pg_temp.refused(format('select core.record_return(gen_random_uuid(), %L, jsonb_build_array(pg_temp.line(''penoy'', 1, ''lost'')), 18, 0, ''x'')', sale)) then
    raise exception 'FAIL: the condition is resell or damaged';
  end if;
  if not pg_temp.refused(format('select core.record_return(gen_random_uuid(), %L, jsonb_build_array(pg_temp.line(''penoy'', 0)), 0, 0, ''x'')', sale)) then
    raise exception 'FAIL: a quantity of 0 should be refused';
  end if;
  perform core.record_return(gen_random_uuid(), sale::uuid, jsonb_build_array(pg_temp.line('penoy', 1, 'damaged')), 0, 18, 'Spoiled');
  if (select returned from core.v_sales where id = sale::uuid) <> 80 then
    raise exception 'FAIL: a second return of the same sale adds up (₱80 returned)';
  end if;
end $$;
reset role;

-- 2. A sale older than a week can't be returned
update core.sales set sold_on = (core.manila_now())::date - 8 where id = :'old_sale';
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.record_return(gen_random_uuid(), %L, jsonb_build_array(pg_temp.line(''balut'', 1)), 22, 0, ''Late'')', current_setting('test.old_sale'))) then
    raise exception 'FAIL: a sale older than a week should not be returned';
  end if;
end $$;
reset role;

-- 3. Kiosk: sale and return on the phone; collections and performance net of the refund
select set_config('request.jwt.claims', json_build_object('sub', :'att', 'role', 'authenticated')::text, false);
set role authenticated;
select id as ksale from core.record_sale(gen_random_uuid(), :'kiosk', jsonb_build_array(pg_temp.line('balut', 2) - 'condition'), 40, 0, clock_timestamp()) \gset
select core.record_return(gen_random_uuid(), :'ksale', jsonb_build_array(pg_temp.line('balut', 1)), 20, 0, 'Bought one too many') is not null as returned \gset
do $$
declare t record;
begin
  select * into t from core.sales_day_totals((core.manila_now())::date, current_setting('test.kiosk')::uuid);
  if (t.sales, t.total, t.cash, t.returns, t.refunded) is distinct from (1, 40.00::numeric, 20.00::numeric, 1, 20.00::numeric) then
    raise exception 'FAIL: kiosk today: 1 sale ₱40, 1 return ₱20, ₱20 cash left on hand; got %', t;
  end if;
  if not pg_temp.refused(format('select core.record_return(gen_random_uuid(), %L, jsonb_build_array(pg_temp.line(''balut'', 1)), 22, 0, ''x'')',
                                (select id from core.sales where location_id = current_setting('test.val_store')::uuid limit 1))) then
    raise exception 'FAIL: an attendant takes returns only at their own kiosk';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare v record;
begin
  if (select expected from core.v_collections where location_id = current_setting('test.kiosk')::uuid) <> 664 then
    raise exception 'FAIL: the kiosk should hand over ₱644 report + ₱40 sale − ₱20 refund = ₱664';
  end if;
  select * into v from core.vendor_performance((core.manila_now())::date, (core.manila_now())::date) where location_id = current_setting('test.kiosk')::uuid;
  if (v.sold, v.accounted) is distinct from (34, 664.00::numeric) then
    raise exception 'FAIL: kiosk performance: 33 reported + 2 sold − 1 returned = 34, ₱664; got %', v;
  end if;
  if not pg_temp.refused(format('select core.record_return(gen_random_uuid(), %L, jsonb_build_array(pg_temp.line(''balut'', 1)), 20, 0, ''x'')', current_setting('test.sale'))) then
    raise exception 'FAIL: finance sees sales but does not take returns';
  end if;
  if (select count(*) from core.sale_returns) < 3 then
    raise exception 'FAIL: finance sees every return';
  end if;
end $$;
reset role;

-- 4. Warehouse staff: no returns
select set_config('request.jwt.claims', json_build_object('sub', :'whstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.sale_returns) or exists (select 1 from core.sale_return_lines) then
    raise exception 'FAIL: warehouse staff see no returns';
  end if;
  if not pg_temp.refused('update core.sale_returns set total = 1') or not pg_temp.refused('delete from core.sale_return_lines') then
    raise exception 'FAIL: returns must not be edited or deleted';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'sale_returns' and action = 'INSERT') < 3 then
    raise exception 'FAIL: each return should be audited';
  end if;
end $$;

\echo ALL RETURN SMOKE CHECKS PASSED
rollback;
