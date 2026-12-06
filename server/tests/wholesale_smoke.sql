-- =====================================================================
-- Wholesale smoke test: customers, bulk orders, delivery, receivables.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/wholesale_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as whsup from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as fin   from auth.users where email = 'finance.staff@demo.local' \gset
select id as mgr   from auth.users where email = 'valencia.manager@demo.local' \gset
select id as main  from core.inventory_locations where name = 'Main warehouse' \gset
select id as raw   from core.products where name = 'Raw balut' \gset
select id as egg   from core.products where name = 'Fresh duck egg' \gset
select id as cooked from core.products where name = 'Cooked balut' \gset
select set_config('test.main', :'main', false), set_config('test.raw', :'raw', false), set_config('test.egg', :'egg', false),
       set_config('test.cooked', :'cooked', false);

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
create function pg_temp.lines(raw integer, egg integer default 0) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('product_id', current_setting('test.raw'), 'qty', raw))
         || case when egg > 0 then jsonb_build_array(jsonb_build_object('product_id', current_setting('test.egg'), 'qty', egg)) else '[]' end
$$;
create function pg_temp.order_for(customer text, raw integer, egg integer default 0, fee numeric default 0) returns core.wholesale_orders language sql as $$
  select core.create_wholesale_order((select id from core.wholesale_customers where name = customer), current_setting('test.main')::uuid,
                                     (core.manila_now())::date, pg_temp.lines(raw, egg), fee)
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. Customers: the warehouse supervisor adds them
select set_config('request.jwt.claims', json_build_object('sub', :'whsup', 'role', 'authenticated')::text, false);
set role authenticated;
insert into core.wholesale_customers (name, terms_days, credit_limit, min_order_qty) values ('Test Traders', 15, 2000, 50);
insert into core.wholesale_customers (name) values ('Cash Buyer');
do $$
declare
  o core.wholesale_orders;
  raw0 integer := pg_temp.qty(current_setting('test.main')::uuid, current_setting('test.raw')::uuid);
begin
  if not pg_temp.refused('insert into core.wholesale_customers (name) values ('' test traders '')') then
    raise exception 'FAIL: customer names are unique';
  end if;
  -- 2. Orders: minimum, price, credit limit
  if not pg_temp.refused('select pg_temp.order_for(''Test Traders'', 40)') then
    raise exception 'FAIL: Test Traders orders at least 50 units';
  end if;
  if not pg_temp.refused(format('select core.create_wholesale_order((select id from core.wholesale_customers where name = ''Cash Buyer''), %L, (core.manila_now())::date, %L)',
                                current_setting('test.main'), jsonb_build_array(jsonb_build_object('product_id', current_setting('test.cooked'), 'qty', 5)))) then
    raise exception 'FAIL: cooked balut has no wholesale price';
  end if;
  o := pg_temp.order_for('Test Traders', 100, 20, 50);  -- 100 × 13 + 20 × 8.50 + 50
  if (o.subtotal, o.delivery_fee, o.total, o.status) is distinct from (1470.00, 50.00, 1520.00, 'ordered'::core.wholesale_status) then
    raise exception 'FAIL: 100 raw balut at ₱13 and 20 eggs at ₱8.50 plus ₱50 delivery = ₱1,520; got %', o;
  end if;
  if not pg_temp.refused('select pg_temp.order_for(''Test Traders'', 50)') then
    raise exception 'FAIL: another ₱650 would pass the ₱2,000 credit limit (₱1,520 already open)';
  end if;
  if pg_temp.qty(current_setting('test.main')::uuid, current_setting('test.raw')::uuid) <> raw0 then
    raise exception 'FAIL: taking an order doesn''t move stock';
  end if;
  -- 3. Deliver: stock out, receivable due in 15 days
  o := core.deliver_wholesale_order(o.id);
  if o.status <> 'delivered' or o.due_on <> (core.manila_now())::date + 15
     or pg_temp.qty(current_setting('test.main')::uuid, current_setting('test.raw')::uuid) <> raw0 - 100 then
    raise exception 'FAIL: delivered, due in 15 days, 100 raw balut out of the warehouse; got %', o;
  end if;
  if not pg_temp.refused(format('select core.deliver_wholesale_order(%L)', o.id)) then
    raise exception 'FAIL: an order is delivered once';
  end if;
  if not pg_temp.refused(format('select core.cancel_wholesale_order(%L, ''x'')', o.id)) then
    raise exception 'FAIL: a delivered order can''t be cancelled';
  end if;
  if not pg_temp.refused(format('select core.record_wholesale_payment(%L, 100, ''cash'')', o.id)) then
    raise exception 'FAIL: the warehouse doesn''t record payments';
  end if;
  -- Cash Buyer has no credit limit: a huge order is taken, but can't be delivered without the stock
  o := pg_temp.order_for('Cash Buyer', 100000);
  if not pg_temp.refused(format('select core.deliver_wholesale_order(%L)', o.id)) then
    raise exception 'FAIL: not enough stock to deliver 100,000';
  end if;
  if not pg_temp.refused(format('select core.cancel_wholesale_order(%L, '' '')', o.id)) then
    raise exception 'FAIL: cancelling needs a reason';
  end if;
  o := core.cancel_wholesale_order(o.id, 'Typo: meant 100');
  if o.status <> 'cancelled' then
    raise exception 'FAIL: the order is cancelled';
  end if;
end $$;
reset role;

-- 4. Payments: finance
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  o record;
  p core.wholesale_payments;
begin
  select * into o from core.v_wholesale_orders where customer_name = 'Test Traders';
  if o.balance <> 1520 or o.days_overdue <> 0 then
    raise exception 'FAIL: ₱1,520 owed, not yet overdue; got %', o;
  end if;
  if not pg_temp.refused(format('select core.record_wholesale_payment(%L, 500, ''bank'')', o.id)) then
    raise exception 'FAIL: a bank payment needs its reference number';
  end if;
  if not pg_temp.refused(format('select core.record_wholesale_payment(%L, 2000, ''cash'')', o.id)) then
    raise exception 'FAIL: more than is owed should be refused';
  end if;
  p := core.record_wholesale_payment(o.id, 500, 'bank', 'BDO 7781');
  if p.ref_no !~ '^WSP-\d{4,}$' then
    raise exception 'FAIL: a payment gets a WSP number';
  end if;
  if (select balance from core.v_wholesale_orders where id = o.id) <> 1020 then
    raise exception 'FAIL: ₱1,020 left after ₱500';
  end if;
  if not pg_temp.refused('insert into core.wholesale_customers (name) values (''Finance Co'')') then
    raise exception 'FAIL: finance doesn''t add customers';
  end if;
end $$;
reset role;

-- 5. Overdue: pretend the due date passed
update core.wholesale_orders set due_on = (core.manila_now())::date - 3 where customer_id = (select id from core.wholesale_customers where name = 'Test Traders');
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare c record;
begin
  select * into c from core.v_wholesale_customers where name = 'Test Traders';
  if (c.owed, c.overdue, c.most_days_overdue) is distinct from (1020.00, 1020.00, 3) then
    raise exception 'FAIL: Test Traders owes ₱1,020, all of it 3 days overdue; got %', c;
  end if;
end $$;
reset role;

-- 6. A branch manager sees no wholesale
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_wholesale_orders) or exists (select 1 from core.wholesale_customers) then
    raise exception 'FAIL: the Valencia manager doesn''t see wholesale';
  end if;
  if not pg_temp.refused('select pg_temp.order_for(''Cash Buyer'', 100)') then
    raise exception 'FAIL: the Valencia manager doesn''t take wholesale orders';
  end if;
end $$;
reset role;

do $$ begin
  if not pg_temp.refused('select core.record_stock(''wholesale'', current_setting(''test.main'')::uuid, (core.manila_now())::date, pg_temp.lines(1))') then
    raise exception 'FAIL: wholesale stock moves only through orders';
  end if;
  if (select sold from core.stock_day_summary(current_setting('test.main')::uuid, (core.manila_now())::date) where product_name = 'Raw balut') < 100 then
    raise exception 'FAIL: the day summary counts wholesale as sold';
  end if;
  if (select count(*) from audit.activity_log where table_name in ('wholesale_orders', 'wholesale_payments', 'wholesale_customers')) < 5 then
    raise exception 'FAIL: wholesale changes are audited';
  end if;
end $$;

\echo ALL WHOLESALE SMOKE CHECKS PASSED
rollback;
