-- =====================================================================
-- Sales and POS smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/pos_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo     from auth.users where email = 'ceo@demo.local' \gset
select id as mgr     from auth.users where email = 'valencia.manager@demo.local' \gset
select id as att     from auth.users where email = 'kiosk.attendant@demo.local' \gset
select id as fin     from auth.users where email = 'finance.staff@demo.local' \gset
select id as vendor  from auth.users where email = 'vendor@demo.local' \gset
select id as whstaff from auth.users where email = 'warehouse.staff@demo.local' \gset
select id as att_emp from hr.employees where email = 'kiosk.attendant@demo.local' \gset
select id as kal from core.branches where name = 'Kalilangan' \gset
select id as val_store from core.inventory_locations where name = 'Valencia store' \gset
select id as kal_store from core.inventory_locations where name = 'Kalilangan store' \gset
select id as kiosk from core.inventory_locations where name = 'Kalilangan public market kiosk' \gset
select id as mario from core.inventory_locations where name = 'Mario Castro (vendor)' \gset
select id as balut from core.products where name = 'Cooked balut' \gset
select id as penoy from core.products where name = 'Penoy' \gset
-- A second kiosk with no report yet, to see POS sales and the daily report work together.
insert into core.inventory_locations (name, kind, branch_id, attendant_id)
values ('Test kiosk', 'kiosk', :'kal', :'att_emp') returning id as tkiosk \gset
select set_config('test.val_store', :'val_store', false), set_config('test.kal_store', :'kal_store', false),
       set_config('test.kiosk', :'kiosk', false), set_config('test.tkiosk', :'tkiosk', false),
       set_config('test.mario', :'mario', false), set_config('test.balut', :'balut', false), set_config('test.penoy', :'penoy', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.lines(balut integer, penoy integer) returns jsonb language sql as $$
  select jsonb_agg(x) from (
    select jsonb_build_object('product_id', current_setting('test.balut'), 'qty', balut) as x where balut is not null
    union all
    select jsonb_build_object('product_id', current_setting('test.penoy'), 'qty', penoy) where penoy is not null
  ) l
$$;
create function pg_temp.on_hand(loc text, prd text) returns integer language sql as $$
  select coalesce((select qty from core.stock_balances where location_id = loc::uuid and product_id = prd::uuid), 0)
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- Stock for the test kiosk, allocated by the CEO from the Kalilangan store and confirmed by the attendant.
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
select (core.allocate_to_vendor(:'kal_store', :'tkiosk', jsonb_build_array(jsonb_build_object('product_id', :'balut', 'qty', 10)))).id as issued \gset
select set_config('request.jwt.claims', json_build_object('sub', :'att', 'role', 'authenticated')::text, false);
select (core.receive_delivery(:'issued', jsonb_build_array(jsonb_build_object('product_id', :'balut', 'received', 10)))).status \gset
reset role;

-- 1. Valencia manager at the store counter
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  store text := current_setting('test.val_store');
  before integer := pg_temp.on_hand(store, current_setting('test.balut'));
  cid uuid := gen_random_uuid();
  s core.sales;
  again core.sales;
begin
  if (select price from core.pos_products(store::uuid) where product_name = 'Cooked balut') <> 22 then
    raise exception 'FAIL: Valencia''s balut sells at its own ₱22 price';
  end if;
  s := core.record_sale(cid, store::uuid, pg_temp.lines(3, null), 66, 0);
  if s.ref_no !~ '^SALE-\d{4,}$' or s.total <> 66 or pg_temp.on_hand(store, current_setting('test.balut')) <> before - 3 then
    raise exception 'FAIL: 3 balut for ₱66 cash with a receipt number, stock down by 3; got %', s;
  end if;
  again := core.record_sale(cid, store::uuid, pg_temp.lines(3, null), 66, 0);
  if again.id <> s.id or pg_temp.on_hand(store, current_setting('test.balut')) <> before - 3 then
    raise exception 'FAIL: a resend returns the saved sale and takes no more stock';
  end if;
  perform core.record_sale(gen_random_uuid(), store::uuid, pg_temp.lines(2, 2), 0, 80);
  if (select (total, cash, gcash, jsonb_array_length(items)) from core.v_sales where sold_on = (core.manila_now())::date order by sold_at desc, ref_no desc limit 1)
     is distinct from (80.00::numeric, 0::numeric, 80.00::numeric, 2) then
    raise exception 'FAIL: 2 balut + 2 penoy paid ₱80 by GCash, two lines';
  end if;
  perform core.record_sale(gen_random_uuid(), store::uuid, pg_temp.lines(1, 1), 20, 20);

  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null), 20, 0)', store)) then
    raise exception 'FAIL: paying less than the total should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(0, null), 0, 0)', store)) then
    raise exception 'FAIL: a quantity of 0 should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1000, null), 22000, 0)', store)) then
    raise exception 'FAIL: selling more than on hand should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null) || pg_temp.lines(1, null), 44, 0)', store)) then
    raise exception 'FAIL: the same product twice should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null), 22, 0, now() + interval ''1 hour'')', store)) then
    raise exception 'FAIL: a sale in the future should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null), 22, 0, now() - interval ''9 days'')', store)) then
    raise exception 'FAIL: a sale older than a week should be refused';
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null), 20, 0)', current_setting('test.kal_store'))) then
    raise exception 'FAIL: the Valencia manager can''t sell at the Kalilangan store';
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null), 22, 0)', current_setting('test.mario'))) then
    raise exception 'FAIL: a vendor''s stock is not a POS location';
  end if;
end $$;
reset role;

-- 2. A price change applies to new sales only
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
select core.set_price(:'balut', 'retail', 25, (core.manila_now())::date,
  (select id from core.branches where name = 'Valencia'), 'Test: price up') is not null as priced \gset
select core.record_sale(gen_random_uuid(), :'val_store', pg_temp.lines(1, null), 25, 0) is not null as sold \gset
do $$ begin
  if (select array_agg(distinct sl.unit_price order by sl.unit_price) from core.sale_lines sl join core.sales s on s.id = sl.sale_id
      where s.location_id = current_setting('test.val_store')::uuid and sl.product_id = current_setting('test.balut')::uuid)
     is distinct from array[22.00, 25.00]::numeric[] then
    raise exception 'FAIL: earlier sales keep ₱22, the new one is ₱25';
  end if;
end $$;
reset role;

-- 3. Kiosk attendant on the phone
select set_config('request.jwt.claims', json_build_object('sub', :'att', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  tk uuid := current_setting('test.tkiosk')::uuid;
  d record;
  rep core.vendor_reports;
begin
  -- Rung up before the report: the report only counts what wasn't rung up.
  perform core.record_sale(gen_random_uuid(), tk, pg_temp.lines(2, null), 40, 0);
  select * into d from core.vendor_day(tk, (core.manila_now())::date) where product_name = 'Cooked balut';
  if (d.received, d.other_changes, d.expected_end) is distinct from (10, -2, 8) then
    raise exception 'FAIL: the day shows 10 received, 2 sold at the POS, 8 expected; got %', d;
  end if;
  rep := core.submit_vendor_report(gen_random_uuid(), tk, (core.manila_now())::date,
           jsonb_build_array(jsonb_build_object('product_id', current_setting('test.balut'), 'ending', 5)), 60, 0);
  if rep.accounted_value <> 60 then
    raise exception 'FAIL: the report counts 3 sold not rung up = ₱60, got %', rep.accounted_value;
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null), 20, 0, %L)', tk, rep.created_at - interval '1 minute')) then
    raise exception 'FAIL: a sale from before the report reached the server is already counted';
  end if;
  perform core.record_sale(gen_random_uuid(), tk, pg_temp.lines(1, null), 20, 0, clock_timestamp());  -- after the report: an extra sale

  perform core.record_sale(gen_random_uuid(), current_setting('test.kiosk')::uuid, pg_temp.lines(1, null), 0, 20);
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null), 22, 0)', current_setting('test.val_store'))) then
    raise exception 'FAIL: an attendant sells only at their own kiosk';
  end if;
  if (select count(*) from core.v_sales) <> 3 then
    raise exception 'FAIL: the attendant sees only the 3 sales they rang up';
  end if;
end $$;
reset role;

-- 4. Finance: the kiosks' expected money includes POS sales
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare v record;
begin
  select * into v from core.v_collections where location_id = current_setting('test.tkiosk')::uuid;
  if (v.expected, v.declared, v.status) is distinct from (120.00::numeric, 120.00::numeric, 'unpaid'::text) then
    raise exception 'FAIL: test kiosk expects ₱60 report + ₱60 POS = ₱120, got %', v;
  end if;
  select * into v from core.v_collections where location_id = current_setting('test.kiosk')::uuid;
  if (v.expected, v.balance) is distinct from (664.00::numeric, 84.00::numeric) then
    raise exception 'FAIL: the market kiosk now expects ₱644 + ₱20 POS, ₱84 short; got %', v;
  end if;
  if (select count(*) from core.v_sales where sold_on = (core.manila_now())::date) <> 10 then
    raise exception 'FAIL: finance sees every sale today (3 seeded + 7)';
  end if;
  select * into v from core.vendor_performance((core.manila_now())::date, (core.manila_now())::date) where location_id = current_setting('test.tkiosk')::uuid;
  if (v.sold, v.accounted) is distinct from (6, 120.00::numeric) then
    raise exception 'FAIL: performance counts POS and reported sales: 6 sold, ₱120; got %', v;
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null), 22, 0)', current_setting('test.val_store'))) then
    raise exception 'FAIL: finance sees sales but does not ring them up';
  end if;
end $$;
reset role;

-- 5. Vendor and warehouse staff: no sales
select set_config('request.jwt.claims', json_build_object('sub', :'whstaff', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_sales) or exists (select 1 from core.sale_lines) then
    raise exception 'FAIL: warehouse staff see no sales';
  end if;
  if not pg_temp.refused(format('select core.record_sale(gen_random_uuid(), %L, pg_temp.lines(1, null), 22, 0)', current_setting('test.val_store'))) then
    raise exception 'FAIL: warehouse staff can''t sell';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'vendor', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_sales) then
    raise exception 'FAIL: a vendor sees no sales';
  end if;
end $$;
reset role;

-- 6. Sales can't be edited and are audited
set role authenticated;
do $$ begin
  if not pg_temp.refused('update core.sales set total = 1') or not pg_temp.refused('delete from core.sale_lines') then
    raise exception 'FAIL: sales must not be edited or deleted';
  end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'sales' and action = 'INSERT') < 7 then
    raise exception 'FAIL: each sale should be audited';
  end if;
end $$;

\echo ALL POS SMOKE CHECKS PASSED
rollback;
