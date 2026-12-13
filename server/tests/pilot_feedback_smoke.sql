-- =====================================================================
-- Pilot feedback smoke test: vendor deductions, damage checks, the final
-- expected remittance, dispatch report, fresh egg wholesale, branch
-- remittances, pricing inputs, performance and the CEO dashboard.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/pilot_feedback_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo     from auth.users where email = 'ceo@demo.local' \gset
select id as coo     from auth.users where email = 'coo@demo.local' \gset
select id as finsup  from auth.users where email = 'finance.supervisor@demo.local' \gset
select id as fin     from auth.users where email = 'finance.staff@demo.local' \gset
select id as mgr     from auth.users where email = 'valencia.manager@demo.local' \gset
select id as vendor  from auth.users where email = 'vendor@demo.local' \gset
select id as kiosk   from auth.users where email = 'kiosk.attendant@demo.local' \gset
select id as whsup   from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select set_config('test.mario', (select id::text from core.inventory_locations where name = 'Mario Castro (vendor)'), false),
       set_config('test.kiosk', (select id::text from core.inventory_locations where name = 'Kalilangan public market kiosk'), false),
       set_config('test.store', (select id::text from core.inventory_locations where name = 'Valencia store'), false),
       set_config('test.cookarea', (select id::text from core.inventory_locations where name = 'Cooking area'), false),
       set_config('test.mainwh', (select id::text from core.inventory_locations where name = 'Main warehouse'), false),
       set_config('test.cooked', (select id::text from core.products where name = 'Cooked balut'), false),
       set_config('test.penoy', (select id::text from core.products where name = 'Penoy'), false),
       set_config('test.egg', (select id::text from core.products where name = 'Fresh duck egg'), false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.today() returns date language sql as $$ select (core.manila_now())::date $$;
create function pg_temp.id(k text) returns uuid language sql as $$ select current_setting('test.' || k)::uuid $$;
create function pg_temp.qty(loc text, product text) returns integer language sql security definer as $$
  select coalesce((select qty from core.stock_balances where location_id = pg_temp.id(loc) and product_id = pg_temp.id(product)), 0)
$$;
create function pg_temp.ded(txt text) returns uuid language sql security definer as $$ select id from core.vendor_deductions where description = txt $$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---------------------------------------------------------------------
-- 1. Mario reports his day: 50 balut + 10 penoy; 5 balut left, 3 damaged, 2 returned; 1 penoy left
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :'vendor', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare r record; v jsonb;
begin
  perform core.submit_vendor_report(gen_random_uuid(), pg_temp.id('mario'), pg_temp.today(),
    jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'ending', 5, 'damaged', 3, 'returned', 2),
                      jsonb_build_object('product_id', pg_temp.id('penoy'), 'ending', 1, 'damaged', 0, 'returned', 0)), 1000, 0);
  -- Deductions, entered on the phone (and once only, even when sent twice)
  perform core.run_once('00000000-0000-4000-8000-00000000d001', 'core.submit_deduction',
    jsonb_build_object('p_location_id', pg_temp.id('mario'), 'p_day', pg_temp.today(), 'p_category', 'salary', 'p_amount', 300, 'p_description', 'Helper, one day'));
  v := core.run_once('00000000-0000-4000-8000-00000000d001', 'core.submit_deduction',
    jsonb_build_object('p_location_id', pg_temp.id('mario'), 'p_day', pg_temp.today(), 'p_category', 'salary', 'p_amount', 300, 'p_description', 'Helper, one day'));
  if not (v ->> 'duplicate')::boolean or (select count(*) from core.v_deductions) <> 1 then
    raise exception 'FAIL: a deduction sent twice is saved once, and a vendor sees only their own';
  end if;
  perform core.submit_deduction(pg_temp.id('mario'), pg_temp.today(), 'other', 45.50, 'Salt and vinegar');
  perform core.submit_deduction(pg_temp.id('mario'), pg_temp.today(), 'other', 500, 'Cellphone load');
  if not pg_temp.refused(format('select core.submit_deduction(%L, %L, ''other'', 10, ''x'')', pg_temp.id('kiosk'), pg_temp.today())) then
    raise exception 'FAIL: a vendor enters deductions for their own stock only';
  end if;
  if not pg_temp.refused(format('select core.submit_deduction(%L, %L, ''bonus'', 10, ''x'')', pg_temp.id('mario'), pg_temp.today()))
     or not pg_temp.refused(format('select core.submit_deduction(%L, %L, ''other'', 0, ''x'')', pg_temp.id('mario'), pg_temp.today()))
     or not pg_temp.refused(format('select core.submit_deduction(%L, %L, ''other'', 10, '' '')', pg_temp.id('mario'), pg_temp.today())) then
    raise exception 'FAIL: a deduction needs a category, an amount and a reason';
  end if;
  if not pg_temp.refused(format('select core.decide_deduction(%L, true)', pg_temp.ded('Helper, one day'))) then
    raise exception 'FAIL: a vendor can''t approve a deduction';
  end if;

  -- 40 balut and 9 penoy accounted; nothing comes off before approval
  select * into r from core.my_remittance(pg_temp.today(), pg_temp.today());
  if (r.pending_deductions, r.salary_deductions, r.other_deductions, r.review_pending) is distinct from (845.50, 0::numeric, 0::numeric, true)
     or r.expected <> r.total_sales or r.total_sales <> r.balut_sales + r.penoy_sales + r.other_sales then
    raise exception 'FAIL: deductions wait for approval; got %', r;
  end if;
  perform set_config('test.sales', r.total_sales::text, false), set_config('test.price', (r.balut_sales / 40)::text, false), set_config('test.report', r.report_id::text, false);
end $$;
reset role;

-- The kiosk attendant sees only the kiosk
select set_config('request.jwt.claims', json_build_object('sub', :'kiosk', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select array_agg(distinct location_id) from core.my_remittance(pg_temp.today() - 30, pg_temp.today())) is distinct from array[pg_temp.id('kiosk')]
     or exists (select 1 from core.v_deductions where location_id <> pg_temp.id('kiosk')) or exists (select 1 from core.v_collections)
     or exists (select 1 from core.outlet_day_money(pg_temp.id('mario'), pg_temp.today()))
     or not pg_temp.refused(format('select core.pos_total(%L, %L)', pg_temp.id('mario'), pg_temp.today()))
     or not pg_temp.refused(format('select core.deduction_total(%L, %L)', pg_temp.id('mario'), pg_temp.today())) then
    raise exception 'FAIL: one vendor must never see another''s money';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------
-- 2. Management decides. Final expected = sales − approved salary − approved other
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare store0 integer := pg_temp.qty('store', 'cooked');
begin
  if not pg_temp.refused(format('select core.decide_deduction(%L, true)', pg_temp.ded('Helper, one day'))) then
    raise exception 'FAIL: a branch manager doesn''t approve deductions';
  end if;
  -- Damage: 1 of the 3 isn't accepted; of the 2 returned only 1 reached the store
  if not pg_temp.refused(format('select core.review_vendor_report(%L, %L::jsonb)', pg_temp.id('report'),
       jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'damaged_ok', 4)))) then
    raise exception 'FAIL: more damage than reported can''t be accepted';
  end if;
  if not pg_temp.refused(format('select core.review_vendor_report(%L, %L::jsonb)', pg_temp.id('report'),
       jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'damaged_ok', 2)))) then
    raise exception 'FAIL: refusing damage needs a reason';
  end if;
  perform core.review_vendor_report(pg_temp.id('report'), jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'damaged_ok', 2, 'returned_ok', 1)),
                                    'One was only dirty; one return never arrived');
  if pg_temp.qty('store', 'cooked') <> store0 - 1 then
    raise exception 'FAIL: the return that never arrived comes off the store''s stock';
  end if;
  if not pg_temp.refused(format('select core.review_vendor_report(%L)', pg_temp.id('report'))) then
    raise exception 'FAIL: a report is checked once';
  end if;
end $$;
reset role;

select set_config('request.jwt.claims', json_build_object('sub', :'finsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  c record;
  sales numeric := current_setting('test.sales')::numeric + 2 * current_setting('test.price')::numeric;
  st record;
begin
  perform core.decide_deduction(pg_temp.ded('Helper, one day'), true);
  perform core.decide_deduction(pg_temp.ded('Salt and vinegar'), true);
  if not pg_temp.refused(format('select core.decide_deduction(%L, false)', pg_temp.ded('Cellphone load'))) then
    raise exception 'FAIL: rejecting needs a reason';
  end if;
  perform core.decide_deduction(pg_temp.ded('Cellphone load'), false, 'Not a business expense');
  if not pg_temp.refused(format('select core.decide_deduction(%L, true)', pg_temp.ded('Helper, one day'))) then
    raise exception 'FAIL: a deduction is decided once';
  end if;

  select * into c from core.v_collections where report_id = pg_temp.id('report');
  if (c.sales, c.salary_deductions, c.other_deductions, c.pending_deductions, c.expected, c.status)
     is distinct from (sales, 300.00, 45.50, 0::numeric, (sales - 345.50)::numeric(12, 2), 'unpaid') then
    raise exception 'FAIL: final expected = % − ₱300 − ₱45.50; got %', sales, c;
  end if;
  if (c.sales_split ->> 'balut')::numeric + (c.sales_split ->> 'penoy')::numeric <> c.sales then
    raise exception 'FAIL: balut and penoy add up to the day''s sales; got %', c.sales_split;
  end if;
  -- ₱100 short, then settled
  perform core.record_collection(pg_temp.id('report'), c.expected - 100, 0);
  select * into c from core.v_collections where report_id = pg_temp.id('report');
  if (c.balance, c.status) is distinct from (100::numeric, 'short') then
    raise exception 'FAIL: ₱100 short; got % %', c.balance, c.status;
  end if;
  if not pg_temp.refused(format('select core.settle_collection(%L, ''write_off'', 100.01, ''x'')', pg_temp.id('report'))) then
    raise exception 'FAIL: the settlement counts the deductions too';
  end if;
  perform core.record_collection(pg_temp.id('report'), 100, 0);
  if (select status from core.v_collections where report_id = pg_temp.id('report')) <> 'settled' then
    raise exception 'FAIL: paid in full';
  end if;
  -- The statement lists each deduction and ends at zero
  if (select count(*) from core.outlet_statement(pg_temp.id('mario'), pg_temp.today(), pg_temp.today()) where entry_kind in ('salary_deduction', 'other_deduction')) <> 2
     or (select balance from core.outlet_statement(pg_temp.id('mario'), pg_temp.today(), pg_temp.today()) offset 5 limit 1) <> 0 then
    raise exception 'FAIL: the statement shows both deductions and ends at zero';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------
-- 3. Dispatch: the document's example. 2,000 ready; 500 wholesale, 1,000 vendor, 300 branch: 200 left
-- ---------------------------------------------------------------------
insert into core.stock_movements (kind, occurred_on, note, created_by)
select 'adjustment', pg_temp.today(), 'Test: 2,000 cooked', id from hr.employees limit 1 returning id as mov \gset
insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
values (:'mov', pg_temp.id('cookarea'), pg_temp.id('cooked'), 2000 - pg_temp.qty('cookarea', 'cooked'), pg_temp.today()),
       (:'mov', pg_temp.id('mainwh'), pg_temp.id('egg'), 500, pg_temp.today());
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
select core.set_price(pg_temp.id('cooked'), 'wholesale', 18, pg_temp.today()) is not null, core.set_price(pg_temp.id('egg'), 'wholesale', 11, pg_temp.today()) is not null;
reset role;

select set_config('request.jwt.claims', json_build_object('sub', :'whsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  t0 record;
  t record;
  o core.wholesale_orders;
  d core.dispatches;
  cust uuid := (select id from core.wholesale_customers where name = 'Malaybalay Balut Traders');
  v_lines jsonb;
  drv uuid := (select id from core.drivers() limit 1);
begin
  update core.wholesale_customers set credit_limit = null where id = cust;
  select * into t0 from core.dispatch_totals(pg_temp.today(), pg_temp.today()) where product_name = 'Cooked balut';

  o := core.create_wholesale_order(cust, pg_temp.id('cookarea'), pg_temp.today(), jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'qty', 500)));
  if pg_temp.qty('cookarea', 'cooked') <> 2000 then
    raise exception 'FAIL: an order not yet delivered takes nothing out of stock';
  end if;
  o := core.deliver_wholesale_order(o.id, 'Rosa Gomez');
  d := core.assign_delivery(pg_temp.id('cookarea'), pg_temp.id('mario'), drv, pg_temp.today(), jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'qty', 1000)));
  perform core.dispatch_out(d.id);
  -- Picked up by the branch: no driver
  d := core.assign_delivery(pg_temp.id('cookarea'), pg_temp.id('store'), null, pg_temp.today(), jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'qty', 300)));
  perform core.dispatch_out(d.id);
  if pg_temp.qty('cookarea', 'cooked') <> 200 then
    raise exception 'FAIL: 2,000 − 500 − 1,000 − 300 = 200; got %', pg_temp.qty('cookarea', 'cooked');
  end if;
  -- Cancelled: no change
  d := core.assign_delivery(pg_temp.id('cookarea'), pg_temp.id('store'), drv, pg_temp.today(), jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'qty', 50)));
  perform core.cancel_delivery(d.id, 'Not needed');
  if pg_temp.qty('cookarea', 'cooked') <> 200 then
    raise exception 'FAIL: a cancelled dispatch takes nothing out of stock';
  end if;
  select jsonb_agg((l ->> 'left_after')::integer order by at) into v_lines
  from core.v_dispatch_log x, jsonb_array_elements(x.lines) l where receiver in ('Malaybalay Balut Traders', 'Mario Castro (vendor)', 'Valencia store') and l ->> 'product_name' = 'Cooked balut'
    and x.ref_no not like 'MOV%';
  if v_lines is distinct from '[1500, 500, 200]' then
    raise exception 'FAIL: left after each dispatch: 1,500, 500, 200; got %', v_lines;
  end if;
  if (select (received_by, released_by is not null, category) from core.v_dispatch_log where ref_no = o.ref_no) is distinct from ('Rosa Gomez'::text, true, 'wholesale'::text) then
    raise exception 'FAIL: the log names who took the goods and who released them';
  end if;

  -- Outside the company: needs a name and a reason, and leaves stock for good
  if not pg_temp.refused(format('select core.assign_delivery(%L, null, null, %L, %L::jsonb, null, null, ''Barangay hall'')', pg_temp.id('cookarea'), pg_temp.today(),
       jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'qty', 10)))) then
    raise exception 'FAIL: goods leaving the company need a reason';
  end if;
  d := core.assign_delivery(pg_temp.id('cookarea'), null, null, pg_temp.today(), jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'qty', 10)),
                            'Fiesta donation', null, 'Barangay hall');
  d := core.dispatch_out(d.id);
  if d.status <> 'received' or pg_temp.qty('cookarea', 'cooked') <> 190 then
    raise exception 'FAIL: 10 given away: 190 left, nothing waiting in transit; got %', d;
  end if;
  select * into t from core.dispatch_totals(pg_temp.today(), pg_temp.today()) where product_name = 'Cooked balut';
  if (t.wholesale - t0.wholesale, t.vendor - t0.vendor, t.branch - t0.branch, t.other - t0.other) is distinct from (500, 1000, 300, 10) then
    raise exception 'FAIL: by category 500 / 1,000 / 300 / 10; got % (before %)', t, t0;
  end if;
  -- A plain stock transfer out of the cooking area is a dispatch as well (undone afterwards)
  begin
  perform core.record_stock('transfer', pg_temp.id('cookarea'), pg_temp.today(), jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('cooked'), 'qty', 20)), null, pg_temp.id('mario'));
  if (select vendor from core.dispatch_totals(pg_temp.today(), pg_temp.today()) where product_name = 'Cooked balut') <> t.vendor + 20
     or not exists (select 1 from core.v_dispatch_log where receiver = 'Mario Castro (vendor)' and category = 'vendor' and ref_no like 'MOV%') then
    raise exception 'FAIL: a direct transfer to a vendor counts as dispatched';
  end if;
  raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;

  -- Fresh eggs, apart from those in the incubators
  o := core.create_wholesale_order(cust, pg_temp.id('mainwh'), pg_temp.today(), jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('egg'), 'qty', 200)));
  perform core.deliver_wholesale_order(o.id);
  select * into t from core.fresh_egg_summary(pg_temp.today(), pg_temp.today());
  if (t.sold, t.sales, t.unit_cost, t.sold_cost) is distinct from (200, 2200.00, null::numeric, null::numeric) then
    raise exception 'FAIL: 200 fresh eggs at ₱11, and the warehouse sees no cost; got %', t;
  end if;
  if (select eggs from core.fresh_egg_customers(pg_temp.today(), pg_temp.today()) where customer_name = 'Malaybalay Balut Traders') <> 200 then
    raise exception 'FAIL: fresh eggs per customer';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------
-- 4. Branch remittance against the closing report
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
select id as bdr from core.submit_branch_report(pg_temp.id('store'), pg_temp.today(), 84) \gset
select set_config('test.bdr', :'bdr', false);
do $$ begin
  if not pg_temp.refused(format('select core.record_branch_remittance(%L, 10, 0)', pg_temp.id('bdr'))) then
    raise exception 'FAIL: a branch doesn''t confirm its own remittance';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare v record;
begin
  select * into v from core.v_branch_remittances where report_id = pg_temp.id('bdr');
  if v.status <> 'unpaid' or v.expected <= 10 then
    raise exception 'FAIL: today''s takings are expected from the Valencia store; got %', v;
  end if;
  perform core.record_branch_remittance(pg_temp.id('bdr'), v.expected - 10, 0);
  if (select (difference, status) from core.v_branch_remittances where report_id = pg_temp.id('bdr')) is distinct from (-10::numeric, 'short'::text) then
    raise exception 'FAIL: ₱10 short';
  end if;
  if exists (select 1 from core.performance_report(pg_temp.today(), pg_temp.today())) or core.ceo_dashboard(pg_temp.today(), pg_temp.today()) is not null
     or core.pricing_inputs(pg_temp.today()) is not null then
    raise exception 'FAIL: finance staff don''t see performance, the CEO dashboard or pricing';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------
-- 5. Performance, pricing and the dashboard
-- ---------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :'coo', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not exists (select 1 from core.performance_report(pg_temp.today(), pg_temp.today())) or exists (select 1 from core.performance_report(pg_temp.today(), pg_temp.today()) where margin is not null)
     or exists (select 1 from core.branch_profit(pg_temp.today(), pg_temp.today())) or exists (select 1 from core.v_supplier_prices) or core.ceo_dashboard(pg_temp.today(), pg_temp.today()) is not null then
    raise exception 'FAIL: the COO compares performance without costs, margins or profit';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  p record;
  c record;
  j jsonb;
  today date := pg_temp.today();
begin
  select * into p from core.performance_report(today, today) where name = 'Mario Castro';
  select * into c from core.v_collections where report_id = pg_temp.id('report');
  if (p.kind, p.balut_in, p.penoy_in, p.balut_sold, p.penoy_sold, p.damaged, p.returned) is distinct from ('vendor', 50, 10, 40, 9, 3, 2)
     or (p.revenue, p.salary_deductions, p.other_deductions, p.expected, p.actual, p.difference) is distinct from (c.sales, 300.00, 45.50, c.expected, c.expected, 0::numeric) or p.margin is null then
    raise exception 'FAIL: Mario''s day, matching the collections screen; got %', p;
  end if;
  select * into p from core.performance_report(today, today) where name = 'Malaybalay Balut Traders';
  if (p.kind, p.sold, p.actual, p.days) is distinct from ('wholesale', 820, 600.00, 3) then
    raise exception 'FAIL: 120 raw + 500 cooked + 200 eggs, ₱600 paid; got %', p;
  end if;
  -- Nothing happened in a month long ago: no money, and only where stock was then
  if exists (select 1 from core.performance_report(today - 400, today - 370) where revenue <> 0 or sold <> 0 or ending <> 0) then
    raise exception 'FAIL: a quiet month is empty';
  end if;

  j := core.pricing_inputs(today);
  if (j ->> 'raw_addition')::numeric <> 4 or (j ->> 'cooked_addition')::numeric <> 7 or (j ->> 'egg_cost')::numeric is null
     or (j ->> 'produced')::integer <> 470 or (j ->> 'expenses')::numeric <> 3250 + 345.50 or jsonb_array_length(j -> 'products') <> 2 then
    raise exception 'FAIL: ₱4 and ₱7 to start with, 470 produced, ₱3,595.50 of expenses; got %', j;
  end if;
  perform core.set_cost_rate('raw_addition', 5, today);
  if (core.pricing_inputs(today) ->> 'raw_addition')::numeric <> 5 then
    raise exception 'FAIL: the CEO changes the addition';
  end if;
  if (select retail_price from core.v_products where name = 'Cooked balut') is distinct from (select core.price_on(pg_temp.id('cooked'), 'retail', null, today)) then
    raise exception 'FAIL: selling prices don''t move by themselves';
  end if;

  j := core.ceo_dashboard(today - 30, today);
  if (j -> 'production' ->> 'first_balut')::integer <> 903 + 450 or (j -> 'production' ->> 'first_eggs')::integer <> 1500 or (j -> 'production' ->> 'balut')::integer <> 430
     or (j -> 'dispatched' ->> 'other')::integer <> 10 or (j -> 'groups' -> 'vendor' ->> 'salary_deductions')::numeric <> 300
     or (j -> 'waiting' ->> 'deductions')::integer <> 1 or j -> 'profit' is null then
    raise exception 'FAIL: dashboard; got %', j;
  end if;
  if not exists (select 1 from hr.v_recent_activity where table_name = 'vendor_deductions' and actor_roles like '%Finance%') then
    raise exception 'FAIL: the audit trail names the role';
  end if;
end $$;
reset role;

\echo ALL PILOT FEEDBACK SMOKE CHECKS PASSED
rollback;
