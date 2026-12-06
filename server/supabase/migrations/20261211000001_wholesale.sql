-- =====================================================================
-- Raw balut & wholesale (sprint plan M13, Sprint 21): wholesale customers,
-- bulk orders and receivables.
--
-- Customers: payment terms (days after delivery; 0 = pay on delivery),
-- an optional credit limit and a minimum order in units.
--
-- Orders: priced from the wholesale price list on the day the order is
-- taken (prices are kept on the lines). Marking an order delivered takes the
-- goods out of stock and starts the receivable, due after the customer's
-- terms. Only an order not yet delivered can be cancelled.
--
-- Payments: cash, GCash or bank, against a delivered order, never more than
-- what is still owed.
-- =====================================================================

alter type core.movement_kind add value 'wholesale';
create type core.wholesale_status as enum ('ordered', 'delivered', 'cancelled');

create sequence core.wholesale_order_ref_seq;
create sequence core.wholesale_payment_ref_seq;

-- ---------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------
create table core.wholesale_customers (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (btrim(name) <> ''),
  contact_name   text,
  phone          text,
  address        text,
  terms_days     integer not null default 0 check (terms_days between 0 and 120),
  credit_limit   numeric(12, 2) check (credit_limit is null or credit_limit >= 0),
  min_order_qty  integer not null default 0 check (min_order_qty >= 0),
  note           text,
  is_active      boolean not null default true,
  created_at     timestamptz not null default clock_timestamp()
);
create unique index wholesale_customers_name_key on core.wholesale_customers (lower(btrim(name)));
create trigger wholesale_customers_audit after insert or update or delete on core.wholesale_customers for each row execute function audit.log_change();

-- ---------------------------------------------------------------------
-- Orders and their lines
-- ---------------------------------------------------------------------
create table core.wholesale_orders (
  id            uuid primary key default gen_random_uuid(),
  ref_no        text not null unique,
  customer_id   uuid not null references core.wholesale_customers (id),
  location_id   uuid not null references core.inventory_locations (id),
  ordered_on    date not null,
  deliver_on    date not null,
  status        core.wholesale_status not null default 'ordered',
  subtotal      numeric(12, 2) not null check (subtotal > 0),
  delivery_fee  numeric(12, 2) not null default 0 check (delivery_fee >= 0),
  total         numeric(12, 2) not null,
  note          text,
  created_by    uuid not null references hr.employees (id),
  created_at    timestamptz not null default clock_timestamp(),
  delivered_on  date,
  delivered_by  uuid references hr.employees (id),
  due_on        date,
  movement_id   uuid references core.stock_movements (id),
  cancelled_at  timestamptz,
  cancelled_by  uuid references hr.employees (id),
  cancel_reason text,
  constraint wholesale_orders_total check (total = subtotal + delivery_fee)
);
create index wholesale_orders_customer_idx on core.wholesale_orders (customer_id, ordered_on desc);
create index wholesale_orders_status_idx   on core.wholesale_orders (status, deliver_on);
create index wholesale_orders_due_idx      on core.wholesale_orders (due_on) where status = 'delivered';
create index wholesale_orders_location_idx on core.wholesale_orders (location_id);
create index wholesale_orders_created_by_idx   on core.wholesale_orders (created_by);
create index wholesale_orders_delivered_by_idx on core.wholesale_orders (delivered_by);
create index wholesale_orders_cancelled_by_idx on core.wholesale_orders (cancelled_by);
create index wholesale_orders_movement_idx on core.wholesale_orders (movement_id);
create trigger wholesale_orders_audit after insert or update or delete on core.wholesale_orders for each row execute function audit.log_change();

create table core.wholesale_order_lines (
  order_id   uuid not null references core.wholesale_orders (id),
  product_id uuid not null references core.products (id),
  qty        integer not null check (qty > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  primary key (order_id, product_id)
);
create index wholesale_order_lines_product_idx on core.wholesale_order_lines (product_id);

-- ---------------------------------------------------------------------
-- Payments
-- ---------------------------------------------------------------------
create table core.wholesale_payments (
  id         uuid primary key default gen_random_uuid(),
  ref_no     text not null unique,
  order_id   uuid not null references core.wholesale_orders (id),
  paid_on    date not null,
  amount     numeric(12, 2) not null check (amount > 0),
  method     text not null check (method in ('cash', 'gcash', 'bank')),
  reference  text,   -- GCash or bank reference number
  note       text,
  created_by uuid not null references hr.employees (id),
  created_at timestamptz not null default clock_timestamp()
);
create index wholesale_payments_order_idx on core.wholesale_payments (order_id);
create index wholesale_payments_day_idx   on core.wholesale_payments (paid_on desc);
create index wholesale_payments_created_by_idx on core.wholesale_payments (created_by);
create trigger wholesale_payments_audit after insert or update or delete on core.wholesale_payments for each row execute function audit.log_change();

-- ---------------------------------------------------------------------
-- Permissions. Payments use remittance.record held company-wide (finance).
-- ---------------------------------------------------------------------
insert into hr.permissions (code, description) values
  ('wholesale.view', 'See wholesale customers, orders and what they owe'),
  ('wholesale.manage', 'Add wholesale customers, take and deliver bulk orders');
insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'wholesale.view'), ('ceo', 'wholesale.manage'),
  ('coo', 'wholesale.view'), ('coo', 'wholesale.manage'),
  ('warehouse_supervisor', 'wholesale.view'), ('warehouse_supervisor', 'wholesale.manage'),
  ('finance_supervisor', 'wholesale.view'),
  ('finance_staff', 'wholesale.view')
) as p (role_code, code) on p.role_code = r.code;

alter table core.wholesale_customers enable row level security;
create policy wholesale_customers_read on core.wholesale_customers for select to authenticated
  using ((select hr.has_permission('wholesale.view')));
create policy wholesale_customers_add on core.wholesale_customers for insert to authenticated
  with check ((select hr.has_permission('wholesale.manage')));
create policy wholesale_customers_edit on core.wholesale_customers for update to authenticated
  using ((select hr.has_permission('wholesale.manage'))) with check ((select hr.has_permission('wholesale.manage')));
revoke all on core.wholesale_customers from anon, authenticated;
grant select on core.wholesale_customers to authenticated;
grant insert (name, contact_name, phone, address, terms_days, credit_limit, min_order_qty, note) on core.wholesale_customers to authenticated;
grant update (name, contact_name, phone, address, terms_days, credit_limit, min_order_qty, note, is_active) on core.wholesale_customers to authenticated;
grant all on core.wholesale_customers to service_role;

alter table core.wholesale_orders enable row level security;
alter table core.wholesale_order_lines enable row level security;
alter table core.wholesale_payments enable row level security;
create policy wholesale_orders_read on core.wholesale_orders for select to authenticated using ((select hr.has_permission('wholesale.view')));
create policy wholesale_lines_read on core.wholesale_order_lines for select to authenticated using ((select hr.has_permission('wholesale.view')));
create policy wholesale_payments_read on core.wholesale_payments for select to authenticated using ((select hr.has_permission('wholesale.view')));
revoke all on core.wholesale_orders, core.wholesale_order_lines, core.wholesale_payments from anon, authenticated;
grant select on core.wholesale_orders, core.wholesale_order_lines, core.wholesale_payments to authenticated;
grant all on core.wholesale_orders, core.wholesale_order_lines, core.wholesale_payments to service_role;
grant usage on sequence core.wholesale_order_ref_seq, core.wholesale_payment_ref_seq to service_role;

-- ---------------------------------------------------------------------
-- What a customer still owes: delivered orders not yet paid, plus orders
-- taken but not delivered (they count against the credit limit).
-- ---------------------------------------------------------------------
create function core.wholesale_order_paid(p_order_id uuid)
returns numeric
language sql
stable
set search_path = ''
as $$ select coalesce(sum(amount), 0) from core.wholesale_payments where order_id = p_order_id $$;

create function core.wholesale_exposure(p_customer_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(o.total - core.wholesale_order_paid(o.id)), 0)
  from core.wholesale_orders o
  where o.customer_id = p_customer_id and o.status in ('ordered', 'delivered')
$$;

-- ---------------------------------------------------------------------
-- Take an order
-- ---------------------------------------------------------------------
create function core.create_wholesale_order(
  p_customer_id  uuid,
  p_location_id  uuid,
  p_deliver_on   date,
  p_lines        jsonb,
  p_delivery_fee numeric default 0,
  p_note         text default null
)
returns core.wholesale_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_today date := (core.manila_now())::date;
  v_cust  core.wholesale_customers;
  v_loc   core.inventory_locations;
  v_row   core.wholesale_orders;
  v_sub   numeric;
  v_units integer;
  v_fee   numeric := round(coalesce(p_delivery_fee, 0), 2);
  v_bad   text;
begin
  if v_me is null or not hr.has_permission('wholesale.manage') then
    raise exception 'You are not allowed to take wholesale orders' using errcode = '42501';
  end if;
  select * into v_cust from core.wholesale_customers where id = p_customer_id;
  if not found or not v_cust.is_active then
    raise exception 'Choose an active wholesale customer';
  end if;
  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active or v_loc.kind not in ('wholesale', 'warehouse', 'production', 'cooking') then
    raise exception 'Wholesale orders go out from wholesale stock, a warehouse, the production area or the cooking area';
  end if;
  if p_deliver_on is null or p_deliver_on < v_today then
    raise exception 'The delivery date is today or later';
  end if;
  if v_fee < 0 then
    raise exception 'The delivery fee can''t be negative';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0
     or exists (select 1 from jsonb_array_elements(p_lines) x where coalesce((x ->> 'qty')::integer, 0) <= 0) then
    raise exception 'Enter at least one product with a quantity of 1 or more';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x group by x ->> 'product_id' having count(*) > 1) then
    raise exception 'The same product is listed twice';
  end if;

  drop table if exists pg_temp.wso;
  create temp table pg_temp.wso on commit drop as
  select (x ->> 'product_id')::uuid as product_id, (x ->> 'qty')::integer as qty, p.name, p.is_active,
         round(core.price_on(p.id, 'wholesale', v_loc.branch_id, v_today), 2) as price
  from jsonb_array_elements(p_lines) x
  left join core.products p on p.id = (x ->> 'product_id')::uuid;

  if exists (select 1 from pg_temp.wso where name is null or not is_active) then
    raise exception 'Product not found or inactive';
  end if;
  select string_agg(name, ', ' order by name) into v_bad from pg_temp.wso where price is null;
  if v_bad is not null then
    raise exception 'No wholesale price set for %', v_bad;
  end if;

  select sum(qty * price), sum(qty) into v_sub, v_units from pg_temp.wso;
  if v_units < v_cust.min_order_qty then
    raise exception '% orders at least % units; this order has %', v_cust.name, v_cust.min_order_qty, v_units;
  end if;
  if v_sub <= 0 then
    raise exception 'The order total must be more than zero';
  end if;
  if v_cust.credit_limit is not null and core.wholesale_exposure(v_cust.id) + v_sub + v_fee > v_cust.credit_limit then
    raise exception '% would owe ₱% against a credit limit of ₱%. Collect first or raise the limit.',
      v_cust.name, to_char(core.wholesale_exposure(v_cust.id) + v_sub + v_fee, 'FM999,999,990.00'), to_char(v_cust.credit_limit, 'FM999,999,990.00');
  end if;

  insert into core.wholesale_orders (ref_no, customer_id, location_id, ordered_on, deliver_on, subtotal, delivery_fee, total, note, created_by)
  values (core.format_ref('WSO', nextval('core.wholesale_order_ref_seq')), v_cust.id, v_loc.id, v_today, p_deliver_on,
          v_sub, v_fee, v_sub + v_fee, nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  insert into core.wholesale_order_lines (order_id, product_id, qty, unit_price)
  select v_row.id, product_id, qty, price from pg_temp.wso order by product_id;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Deliver: stock goes out, the receivable starts.
-- ---------------------------------------------------------------------
create function core.deliver_wholesale_order(p_order_id uuid)
returns core.wholesale_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_today date := (core.manila_now())::date;
  v_row   core.wholesale_orders;
  v_terms integer;
  v_mov   core.stock_movements;
  v_bad   text;
begin
  if v_me is null or not hr.has_permission('wholesale.manage') then
    raise exception 'You are not allowed to deliver wholesale orders' using errcode = '42501';
  end if;
  select * into v_row from core.wholesale_orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_row.status <> 'ordered' then
    raise exception '% is already %', v_row.ref_no, v_row.status;
  end if;

  perform 1 from core.stock_balances b
  where b.location_id = v_row.location_id and b.product_id in (select product_id from core.wholesale_order_lines where order_id = v_row.id)
  order by b.product_id
  for update;
  select string_agg(format('%s (%s on hand, %s ordered)', p.name, coalesce(b.qty, 0), l.qty), ', ' order by p.name) into v_bad
  from core.wholesale_order_lines l
  join core.products p on p.id = l.product_id
  left join core.stock_balances b on b.location_id = v_row.location_id and b.product_id = l.product_id
  where l.order_id = v_row.id and coalesce(b.qty, 0) < l.qty;
  if v_bad is not null then
    raise exception 'Not enough stock: %', v_bad;
  end if;

  insert into core.stock_movements (kind, occurred_on, note, created_by)
  values ('wholesale', v_today, 'Wholesale order ' || v_row.ref_no, v_me) returning * into v_mov;
  insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
  select v_mov.id, v_row.location_id, l.product_id, -l.qty, v_today
  from core.wholesale_order_lines l where l.order_id = v_row.id order by l.product_id;

  select terms_days into v_terms from core.wholesale_customers where id = v_row.customer_id;
  update core.wholesale_orders
  set status = 'delivered', delivered_on = v_today, delivered_by = v_me, due_on = v_today + v_terms, movement_id = v_mov.id
  where id = v_row.id
  returning * into v_row;
  return v_row;
end;
$$;

create function core.cancel_wholesale_order(p_order_id uuid, p_reason text)
returns core.wholesale_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.wholesale_orders;
begin
  if v_me is null or not hr.has_permission('wholesale.manage') then
    raise exception 'You are not allowed to cancel wholesale orders' using errcode = '42501';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Give a reason for cancelling';
  end if;
  update core.wholesale_orders
  set status = 'cancelled', cancelled_at = now(), cancelled_by = v_me, cancel_reason = btrim(p_reason)
  where id = p_order_id and status = 'ordered'
  returning * into v_row;
  if not found then
    raise exception 'Only an order that hasn''t been delivered can be cancelled';
  end if;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Payment against a delivered order
-- ---------------------------------------------------------------------
create function core.record_wholesale_payment(
  p_order_id  uuid,
  p_amount    numeric,
  p_method    text,
  p_reference text default null,
  p_note      text default null
)
returns core.wholesale_payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := hr.current_employee_id();
  v_order  core.wholesale_orders;
  v_owed   numeric;
  v_amount numeric := round(coalesce(p_amount, 0), 2);
  v_row    core.wholesale_payments;
begin
  if v_me is null or not hr.has_permission('remittance.record') then
    raise exception 'Only finance records wholesale payments' using errcode = '42501';
  end if;
  select * into v_order from core.wholesale_orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if v_order.status <> 'delivered' then
    raise exception 'Payments are recorded once the order is delivered';
  end if;
  if p_method is null or p_method not in ('cash', 'gcash', 'bank') then
    raise exception 'Choose cash, GCash or bank';
  end if;
  if p_method in ('gcash', 'bank') and nullif(btrim(p_reference), '') is null then
    raise exception 'Enter the GCash or bank reference number';
  end if;
  v_owed := v_order.total - core.wholesale_order_paid(v_order.id);
  if v_amount <= 0 then
    raise exception 'Enter an amount more than zero';
  end if;
  if v_amount > v_owed then
    raise exception 'Only ₱% is still owed on %', to_char(v_owed, 'FM999,999,990.00'), v_order.ref_no;
  end if;

  insert into core.wholesale_payments (ref_no, order_id, paid_on, amount, method, reference, note, created_by)
  values (core.format_ref('WSP', nextval('core.wholesale_payment_ref_seq')), v_order.id, (core.manila_now())::date, v_amount,
          p_method, nullif(btrim(p_reference), ''), nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------
create view core.v_wholesale_orders with (security_invoker = true) as
select o.id, o.ref_no, o.status, o.ordered_on, o.deliver_on, o.delivered_on, o.due_on,
       o.customer_id, c.name as customer_name, o.location_id, l.name as location_name,
       o.subtotal, o.delivery_fee, o.total, o.note,
       pay.paid,
       case when o.status = 'delivered' then o.total - pay.paid else 0 end as balance,
       case when o.status = 'delivered' and o.total - pay.paid > 0 and o.due_on < (core.manila_now())::date
            then (core.manila_now())::date - o.due_on else 0 end as days_overdue,
       (select jsonb_agg(jsonb_build_object('product_id', ol.product_id, 'product_name', p.name, 'qty', ol.qty, 'unit_price', ol.unit_price) order by p.name)
        from core.wholesale_order_lines ol join core.products p on p.id = ol.product_id where ol.order_id = o.id) as lines,
       (select sum(ol.qty) from core.wholesale_order_lines ol where ol.order_id = o.id)::integer as units,
       (select jsonb_agg(jsonb_build_object('ref_no', wp.ref_no, 'paid_on', wp.paid_on, 'amount', wp.amount, 'method', wp.method,
                                            'reference', wp.reference, 'note', wp.note, 'by', n.full_name) order by wp.created_at)
        from core.wholesale_payments wp left join hr.v_staff_names n on n.id = wp.created_by where wp.order_id = o.id) as payments,
       cb.full_name as taken_by, db.full_name as delivered_by, o.cancel_reason, o.created_at
from core.wholesale_orders o
join core.wholesale_customers c on c.id = o.customer_id
join core.inventory_locations l on l.id = o.location_id
cross join lateral (select coalesce(sum(wp.amount), 0) as paid from core.wholesale_payments wp where wp.order_id = o.id) pay
left join hr.v_staff_names cb on cb.id = o.created_by
left join hr.v_staff_names db on db.id = o.delivered_by;

create view core.v_wholesale_customers with (security_invoker = true) as
select c.id, c.name, c.contact_name, c.phone, c.address, c.terms_days, c.credit_limit, c.min_order_qty, c.note, c.is_active,
       coalesce(sum(o.balance), 0) as owed,
       coalesce(sum(o.balance) filter (where o.days_overdue > 0), 0) as overdue,
       max(o.days_overdue) as most_days_overdue,
       count(o.id) filter (where o.status = 'ordered') as open_orders,
       max(o.ordered_on) as last_ordered_on
from core.wholesale_customers c
left join core.v_wholesale_orders o on o.customer_id = c.id and o.status <> 'cancelled'
group by c.id;

revoke all on core.v_wholesale_orders, core.v_wholesale_customers from anon, authenticated;
grant select on core.v_wholesale_orders, core.v_wholesale_customers to authenticated;
grant all on core.v_wholesale_orders, core.v_wholesale_customers to service_role;

-- ---------------------------------------------------------------------
-- record_stock must not post wholesale by hand; the day summary counts
-- wholesale as sold and deliveries (out to the road, in from it) as moves.
-- ---------------------------------------------------------------------
do $$
declare v_src text;
begin
  select pg_get_functiondef('core.record_stock(core.movement_kind, uuid, date, jsonb, text, uuid)'::regprocedure) into v_src;
  v_src := replace(v_src, $q$'dispatch', 'delivery')$q$, $q$'dispatch', 'delivery', 'wholesale')$q$);
  if v_src not like '%''delivery'', ''wholesale'')%' then
    raise exception 'record_stock guard not found';
  end if;
  execute v_src;

  select pg_get_functiondef('core.stock_day_summary(uuid, date)'::regprocedure) into v_src;
  v_src := replace(v_src, $q$('transfer', 'return', 'incubation', 'cooking')$q$, $q$('transfer', 'return', 'incubation', 'cooking', 'dispatch', 'delivery')$q$);
  v_src := replace(v_src, $q$m.kind::text = 'sale'$q$, $q$m.kind::text in ('sale', 'wholesale')$q$);
  if v_src not like '%''dispatch'', ''delivery'') and sl.qty < 0%' or v_src not like '%(''sale'', ''wholesale'')%' then
    raise exception 'stock_day_summary pattern not found';
  end if;
  execute v_src;
end $$;

revoke all on function core.wholesale_order_paid(uuid), core.wholesale_exposure(uuid),
                       core.create_wholesale_order(uuid, uuid, date, jsonb, numeric, text), core.deliver_wholesale_order(uuid),
                       core.cancel_wholesale_order(uuid, text), core.record_wholesale_payment(uuid, numeric, text, text, text) from public, anon;
grant execute on function core.wholesale_order_paid(uuid), core.create_wholesale_order(uuid, uuid, date, jsonb, numeric, text),
                          core.deliver_wholesale_order(uuid), core.cancel_wholesale_order(uuid, text),
                          core.record_wholesale_payment(uuid, numeric, text, text, text) to authenticated, service_role;
grant execute on function core.wholesale_exposure(uuid) to service_role;
