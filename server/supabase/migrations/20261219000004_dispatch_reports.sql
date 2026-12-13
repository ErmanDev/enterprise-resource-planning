-- =====================================================================
-- Dispatch report, fresh egg wholesale and branch remittances
-- (management's pilot feedback, sections 3 and 4).
--
-- Every dispatch has a category: wholesale (wholesale orders), vendor
-- (vendors and kiosks), branch (branch stores) or other. Deliveries get it
-- from where they go. "Other" may also go to a named person outside the
-- company, and the goods then leave stock for good.
--
-- Stock still leaves only when the dispatch is confirmed (dispatch_out,
-- deliver_wholesale_order). At that moment each line keeps how many were
-- left where it came from, so the report shows the remaining stock after
-- every dispatch.
--
-- A branch's remittance is checked against its closing report:
--   expected = counter cash + GCash after refunds; actual = money received.
-- =====================================================================

create or replace function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare
  v_src text := replace(pg_get_functiondef(p_fn), E'\r', '');
  v_old text := replace(p_old, E'\r', '');
begin
  if strpos(v_src, v_old) = 0 then
    raise exception 'Nothing to patch in %', p_fn;
  end if;
  execute replace(v_src, v_old, replace(p_new, E'\r', ''));
end $$;

-- ---------------------------------------------------------------------
-- Deliveries: pick-ups without a driver, and recipients outside the company
-- ---------------------------------------------------------------------
alter table core.dispatches alter column driver_id drop not null;       -- null: picked up by the receiver
alter table core.dispatches alter column to_location_id drop not null;  -- null: handed to p_recipient
alter table core.dispatches add column recipient text;
alter table core.dispatches add column driver_done_at timestamptz;             -- the driver says the goods were handed over
alter table core.dispatches add column driver_note text;                       -- what the driver says was wrong, if anything
alter table core.dispatches add constraint dispatches_has_receiver check (to_location_id is not null or btrim(recipient) <> '');
alter table core.dispatch_lines add column left_after integer;          -- left at the source after this dispatch
create index dispatches_dispatched_at_idx on core.dispatches (dispatched_at desc) where dispatched_at is not null;

alter table core.wholesale_order_lines add column left_after integer;
alter table core.wholesale_orders add column recipient text;            -- who took the goods
alter table core.wholesale_orders add column delivered_at timestamptz;
update core.wholesale_orders o set delivered_at = m.created_at from core.stock_movements m where m.id = o.movement_id;
create index wholesale_orders_delivered_at_idx on core.wholesale_orders (delivered_at desc) where delivered_at is not null;

create function core.dispatch_category(p_kind core.location_kind)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_kind::text when 'branch_store' then 'branch' when 'vendor' then 'vendor' when 'kiosk' then 'vendor' when 'wholesale' then 'wholesale' else 'other' end
$$;

drop function core.assign_delivery(uuid, uuid, uuid, date, jsonb, text, uuid);
create function core.assign_delivery(
  p_from_location_id uuid,
  p_to_location_id   uuid,               -- null: to p_recipient, outside the company
  p_driver_id        uuid,               -- null: picked up by the receiver
  p_planned_on       date,
  p_lines            jsonb,
  p_note             text default null,
  p_vehicle_id       uuid default null,
  p_recipient        text default null
)
returns core.dispatches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me        uuid := hr.current_employee_id();
  v_from      core.inventory_locations;
  v_to        core.inventory_locations;
  v_recipient text := nullif(btrim(p_recipient), '');
  v_row       core.dispatches;
begin
  select * into v_from from core.inventory_locations where id = p_from_location_id;
  if not found or not v_from.is_active or v_from.kind not in ('warehouse', 'cooking', 'production') then
    raise exception 'Deliveries leave from an open warehouse, cooking area or production area';
  end if;
  if v_me is null or not hr.has_permission('logistics.dispatch', v_from.branch_id) then
    raise exception 'You are not allowed to assign deliveries from %', v_from.name using errcode = '42501';
  end if;
  if p_to_location_id is null then
    if v_recipient is null or nullif(btrim(p_note), '') is null then
      raise exception 'Goods leaving the company need the name of who receives them and the reason';
    end if;
  else
    select * into v_to from core.inventory_locations where id = p_to_location_id;
    if not found or not v_to.is_active or v_to.kind::text = 'transit' or v_to.id = v_from.id then
      raise exception 'Choose an open destination other than where the goods leave from';
    end if;
  end if;
  if p_driver_id is not null and not exists (
    select 1 from hr.employees e
    join hr.employee_roles er on er.employee_id = e.id and er.revoked_at is null
    join hr.roles r on r.id = er.role_id and r.code = 'delivery_driver'
    where e.id = p_driver_id and e.status = 'active'
  ) then
    raise exception 'Choose an active delivery driver';
  end if;
  if p_vehicle_id is not null and not exists (select 1 from core.vehicles where id = p_vehicle_id and is_active) then
    raise exception 'Vehicle not found or not in use';
  end if;
  if p_planned_on is null or p_planned_on < (core.manila_now())::date then
    raise exception 'A delivery is planned for today or later';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0
     or exists (select 1 from jsonb_array_elements(p_lines) x where coalesce((x ->> 'qty')::integer, 0) <= 0) then
    raise exception 'Enter at least one product with a quantity of 1 or more';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x group by x ->> 'product_id' having count(*) > 1) then
    raise exception 'The same product is listed twice';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x left join core.products p on p.id = (x ->> 'product_id')::uuid
             where p.id is null or not p.is_active) then
    raise exception 'Product not found or inactive';
  end if;

  insert into core.dispatches (ref_no, from_location_id, to_location_id, recipient, driver_id, vehicle_id, planned_on, note, created_by)
  values (core.format_ref('DSP', nextval('core.dispatch_ref_seq')), p_from_location_id, p_to_location_id, v_recipient, p_driver_id,
          case when p_driver_id is not null then p_vehicle_id end, p_planned_on, nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  insert into core.dispatch_lines (dispatch_id, product_id, qty)
  select v_row.id, (x ->> 'product_id')::uuid, (x ->> 'qty')::integer from jsonb_array_elements(p_lines) x order by 1, 2;
  return v_row;
end;
$$;

-- Confirming a dispatch: keep what is left; goods handed outside the company don't wait in transit.
select pg_temp.patch('core.dispatch_out(uuid)', $q$    select v_transit, dl.product_id, dl.qty from core.dispatch_lines dl where dl.dispatch_id = p_dispatch_id$q$,
  $q$    select v_transit, dl.product_id, dl.qty from core.dispatch_lines dl where dl.dispatch_id = p_dispatch_id and v_d.to_location_id is not null$q$);
select pg_temp.patch('core.dispatch_out(uuid)', $q$  update core.dispatches set status = 'dispatched', dispatched_at = clock_timestamp(), dispatched_by = v_me, out_movement_id = v_mov.id$q$,
$q$  update core.dispatch_lines dl set left_after = b.qty
  from core.stock_balances b
  where dl.dispatch_id = p_dispatch_id and b.location_id = v_d.from_location_id and b.product_id = dl.product_id;
  if v_d.to_location_id is null then
    update core.dispatch_lines set received = qty where dispatch_id = p_dispatch_id;
  end if;

  update core.dispatches set status = case when v_d.to_location_id is null then 'received'::core.dispatch_status else 'dispatched'::core.dispatch_status end,
                             received_at = case when v_d.to_location_id is null then clock_timestamp() end,
                             dispatched_at = clock_timestamp(), dispatched_by = v_me, out_movement_id = v_mov.id$q$);

select pg_temp.patch('core.driver_day()', $q$'to_name', t.name$q$, $q$'to_name', coalesce(t.name, d.recipient), 'done_at', d.driver_done_at, 'driver_note', d.driver_note$q$);
select pg_temp.patch('core.driver_day()', $q$join core.inventory_locations t on t.id = d.to_location_id$q$, $q$left join core.inventory_locations t on t.id = d.to_location_id$q$);

-- The driver's own confirmation. It never moves stock: the receiver still counts
-- the goods in, so the two can be compared.
create function core.confirm_dropoff(p_dispatch_id uuid, p_problem text default null)
returns core.dispatches
language plpgsql
security definer
set search_path = ''
as $$
declare v_d core.dispatches;
begin
  select * into v_d from core.dispatches where id = p_dispatch_id for update;
  if not found or v_d.driver_id is distinct from hr.current_employee_id() then
    raise exception 'Only the driver of a delivery can confirm it' using errcode = '42501';
  end if;
  if v_d.status not in ('dispatched', 'received') then
    raise exception '% is %, not on the road', v_d.ref_no, v_d.status;
  end if;
  if v_d.driver_done_at is not null then
    raise exception 'You already confirmed %', v_d.ref_no;
  end if;
  update core.dispatches set driver_done_at = clock_timestamp(), driver_note = nullif(btrim(p_problem), '')
  where id = p_dispatch_id returning * into v_d;
  return v_d;
end;
$$;

create or replace view core.v_dispatches with (security_invoker = true) as
select d.id, d.ref_no, d.planned_on, d.status, d.note, d.created_at, d.dispatched_at, d.cancel_reason,
       d.from_location_id, f.name as from_name, d.to_location_id, coalesce(t.name, d.recipient) as to_name, t.kind as to_kind,
       d.driver_id, dr.full_name as driver_name,
       (select jsonb_agg(jsonb_build_object('product_id', dl.product_id, 'product_name', p.name, 'qty', dl.qty, 'received', dl.received,
                                            'left_after', dl.left_after) order by p.name)
        from core.dispatch_lines dl join core.products p on p.id = dl.product_id where dl.dispatch_id = d.id) as lines,
       (select sum(dl.qty) from core.dispatch_lines dl where dl.dispatch_id = d.id)::integer as units,
       n.full_name as assigned_by, d.vehicle_id, v.plate_no, d.received_at, rb.full_name as received_by, d.receive_note,
       (select sum(dl.qty - dl.received) from core.dispatch_lines dl where dl.dispatch_id = d.id and dl.received is not null)::integer as short,
       core.can_receive_at(d.to_location_id) and d.driver_id is distinct from hr.current_employee_id() as can_receive,
       core.dispatch_category(t.kind) as category, d.recipient, rl.full_name as released_by,
       d.driver_done_at, d.driver_note
from core.dispatches d
join core.inventory_locations f on f.id = d.from_location_id
left join core.inventory_locations t on t.id = d.to_location_id
left join core.vehicles v on v.id = d.vehicle_id
left join hr.v_staff_names dr on dr.id = d.driver_id
left join hr.v_staff_names n on n.id = d.created_by
left join hr.v_staff_names rb on rb.id = d.received_by
left join hr.v_staff_names rl on rl.id = d.dispatched_by;

-- Wholesale orders: who took the goods, when, and what was left.
do $$
declare v_src text; v_new text;
begin
  v_src := replace(pg_get_functiondef('core.deliver_wholesale_order(uuid)'::regprocedure), E'\r', '');
  v_new := replace(v_src, 'deliver_wholesale_order(p_order_id uuid)', 'deliver_wholesale_order(p_order_id uuid, p_recipient text default null)');
  v_new := replace(v_new, $q$  select terms_days into v_terms$q$, $q$  update core.wholesale_order_lines l set left_after = b.qty
  from core.stock_balances b
  where l.order_id = v_row.id and b.location_id = v_row.location_id and b.product_id = l.product_id;

  select terms_days into v_terms$q$);
  v_new := replace(v_new, $q$delivered_on = v_today, delivered_by = v_me,$q$,
    $q$delivered_on = v_today, delivered_at = clock_timestamp(), recipient = nullif(btrim(p_recipient), ''), delivered_by = v_me,$q$);
  if v_new not like '%p_recipient text default null%' or v_new not like '%left_after%' or v_new not like '%delivered_at = clock%' then
    raise exception 'deliver_wholesale_order patch failed';
  end if;
  drop function core.deliver_wholesale_order(uuid);
  execute v_new;
end $$;

-- ---------------------------------------------------------------------
-- The dispatch report (each part follows the reader's own access)
-- ---------------------------------------------------------------------
-- Stock sent out with a plain transfer (no driver, no delivery record) is a dispatch too.
create view core.v_direct_transfers with (security_invoker = true) as
select m.id, m.ref_no, m.created_at, core.dispatch_category(t.kind) as category, m.from_location_id, f.name as from_name, t.name as to_name, m.created_by
from core.stock_movements m
join core.inventory_locations f on f.id = m.from_location_id and f.kind in ('warehouse', 'production', 'cooking')
join core.inventory_locations t on t.id = m.to_location_id and t.kind in ('branch_store', 'vendor', 'kiosk')
where m.kind = 'transfer';
create index stock_movements_transfer_idx on core.stock_movements (created_at) where kind = 'transfer';

create view core.v_dispatch_log with (security_invoker = true) as
select d.id, d.ref_no, d.dispatched_at as at, core.dispatch_category(t.kind) as category, d.from_location_id, f.name as from_name,
       coalesce(t.name, d.recipient) as receiver, coalesce(rb.full_name, d.recipient) as received_by, rl.full_name as released_by,
       case d.status when 'received' then 'received' else 'on_the_road' end as status,
       (select jsonb_agg(jsonb_build_object('product_id', dl.product_id, 'product_name', p.name, 'qty', dl.qty, 'left_after', dl.left_after) order by p.name)
        from core.dispatch_lines dl join core.products p on p.id = dl.product_id where dl.dispatch_id = d.id) as lines
from core.dispatches d
join core.inventory_locations f on f.id = d.from_location_id
left join core.inventory_locations t on t.id = d.to_location_id
left join hr.v_staff_names rl on rl.id = d.dispatched_by
left join hr.v_staff_names rb on rb.id = d.received_by
where d.dispatched_at is not null
union all
select o.id, o.ref_no, o.delivered_at, 'wholesale', o.location_id, f.name, c.name, coalesce(o.recipient, c.contact_name), rl.full_name, 'received',
       (select jsonb_agg(jsonb_build_object('product_id', ol.product_id, 'product_name', p.name, 'qty', ol.qty, 'left_after', ol.left_after) order by p.name)
        from core.wholesale_order_lines ol join core.products p on p.id = ol.product_id where ol.order_id = o.id)
from core.wholesale_orders o
join core.inventory_locations f on f.id = o.location_id
join core.wholesale_customers c on c.id = o.customer_id
left join hr.v_staff_names rl on rl.id = o.delivered_by
where o.delivered_at is not null
union all
select x.id, x.ref_no, x.created_at, x.category, x.from_location_id, x.from_name, x.to_name, null, rl.full_name, 'received',
       (select jsonb_agg(jsonb_build_object('product_id', sl.product_id, 'product_name', p.name, 'qty', -sl.qty, 'left_after', null) order by p.name)
        from core.stock_movement_lines sl join core.products p on p.id = sl.product_id where sl.movement_id = x.id and sl.qty < 0)
from core.v_direct_transfers x
left join hr.v_staff_names rl on rl.id = x.created_by;

-- Per product: what left by category, and what is in the warehouse, production and cooking areas now.
create function core.dispatch_totals(p_from date, p_to date)
returns table (product_id uuid, product_name text, wholesale integer, vendor integer, branch integer, other integer, total integer, on_hand integer)
language sql
stable
set search_path = ''
as $$
  with bounds as (
    select p_from::timestamp at time zone 'Asia/Manila' as t0, (p_to + 1)::timestamp at time zone 'Asia/Manila' as t1
  ),
  out_lines as (
    select dl.product_id, core.dispatch_category(t.kind) as category, dl.qty
    from bounds, core.dispatches d
    join core.dispatch_lines dl on dl.dispatch_id = d.id
    left join core.inventory_locations t on t.id = d.to_location_id
    where d.dispatched_at >= bounds.t0 and d.dispatched_at < bounds.t1
    union all
    select ol.product_id, 'wholesale', ol.qty
    from bounds, core.wholesale_orders o
    join core.wholesale_order_lines ol on ol.order_id = o.id
    where o.delivered_at >= bounds.t0 and o.delivered_at < bounds.t1
    union all
    select sl.product_id, x.category, -sl.qty
    from bounds, core.v_direct_transfers x
    join core.stock_movement_lines sl on sl.movement_id = x.id and sl.qty < 0
    where x.created_at >= bounds.t0 and x.created_at < bounds.t1
  ),
  totals as (
    select x.product_id,
           sum(x.qty) filter (where x.category = 'wholesale') as wholesale, sum(x.qty) filter (where x.category = 'vendor') as vendor,
           sum(x.qty) filter (where x.category = 'branch') as branch, sum(x.qty) filter (where x.category = 'other') as other, sum(x.qty) as total
    from out_lines x group by x.product_id
  ),
  stock as (
    select b.product_id, sum(b.qty) as qty
    from core.stock_balances b
    join core.inventory_locations l on l.id = b.location_id and l.kind in ('warehouse', 'production', 'cooking', 'wholesale')
    group by b.product_id
  )
  select p.id, p.name, coalesce(t.wholesale, 0)::integer, coalesce(t.vendor, 0)::integer, coalesce(t.branch, 0)::integer, coalesce(t.other, 0)::integer,
         coalesce(t.total, 0)::integer, coalesce(s.qty, 0)::integer
  from core.products p
  left join totals t on t.product_id = p.id
  left join stock s on s.product_id = p.id
  where t.total > 0 or s.qty > 0
  order by p.name
$$;

-- ---------------------------------------------------------------------
-- Fresh eggs: sold as eggs, apart from those that went into incubators
-- ---------------------------------------------------------------------
create view core.v_fresh_egg_sales with (security_invoker = true) as
select o.id as order_id, o.ref_no, o.delivered_on, o.customer_id, c.name as customer_name, p.name as product_name,
       ol.qty, ol.unit_price, ol.qty * ol.unit_price as amount
from core.wholesale_orders o
join core.wholesale_order_lines ol on ol.order_id = o.id
join core.products p on p.id = ol.product_id and p.category = 'fresh_egg'
join core.wholesale_customers c on c.id = o.customer_id
where o.status = 'delivered';

create function core.fresh_egg_summary(p_from date, p_to date)
returns table (
  received       integer,   -- good eggs delivered by suppliers
  incubated      integer,   -- loaded into incubators
  sold           integer,   -- sold wholesale as fresh eggs
  sales          numeric,
  on_hand        integer,   -- now, everywhere
  unit_cost      numeric,   -- average acquisition cost per egg; only for those who may see costs
  sold_cost      numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with eggs as (select id from core.products where category = 'fresh_egg'),
  sold as (
    select sum(ol.qty) as qty, sum(ol.qty * ol.unit_price) as amount,
           case when hr.has_permission('costing.view') then sum(ol.qty * core.egg_cost_on(null, ol.product_id, o.delivered_on)) end as cost
    from core.wholesale_orders o join core.wholesale_order_lines ol on ol.order_id = o.id
    where o.status = 'delivered' and o.delivered_on between p_from and p_to and ol.product_id in (select id from eggs)
  )
  select (select coalesce(sum(dl.accepted), 0) from core.deliveries d join core.delivery_lines dl on dl.delivery_id = d.id
          where d.received_on between p_from and p_to and dl.product_id in (select id from eggs))::integer,
         (select coalesce(sum(b.eggs), 0) from core.incubation_batches b where b.loaded_on between p_from and p_to)::integer,
         coalesce(sold.qty, 0)::integer, coalesce(sold.amount, 0),
         (select coalesce(sum(b.qty), 0) from core.stock_balances b where b.product_id in (select id from eggs))::integer,
         case when hr.has_permission('costing.view') then round(core.egg_cost_on(null, (select id from eggs order by id limit 1), p_to), 4) end,
         round(sold.cost, 2)
  from sold
  where hr.has_permission('wholesale.view')
$$;

create function core.fresh_egg_customers(p_from date, p_to date)
returns table (customer_id uuid, customer_name text, orders integer, eggs integer, sales numeric, last_on date)
language sql
stable
set search_path = ''
as $$
  select s.customer_id, s.customer_name, count(distinct s.order_id)::integer, sum(s.qty)::integer, sum(s.amount), max(s.delivered_on)
  from core.v_fresh_egg_sales s
  where s.delivered_on between p_from and p_to
  group by s.customer_id, s.customer_name
  order by sum(s.amount) desc, s.customer_name
$$;

-- ---------------------------------------------------------------------
-- Branch remittances
-- ---------------------------------------------------------------------
create sequence core.branch_remittance_ref_seq;
create table core.branch_remittances (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text not null unique default core.format_ref('BRM', nextval('core.branch_remittance_ref_seq')),
  report_id   uuid not null references core.branch_reports (id),
  location_id uuid not null references core.inventory_locations (id),
  received_on date not null,
  cash        numeric(12, 2) not null default 0 check (cash >= 0),
  gcash       numeric(12, 2) not null default 0 check (gcash >= 0),
  note        text,
  received_by uuid not null references hr.employees (id),
  created_at  timestamptz not null default clock_timestamp(),
  check (cash + gcash > 0)
);
create index branch_remittances_report_idx      on core.branch_remittances (report_id);
create index branch_remittances_location_idx    on core.branch_remittances (location_id, received_on);
create index branch_remittances_received_by_idx on core.branch_remittances (received_by);
create trigger branch_remittances_audit after insert or update or delete on core.branch_remittances for each row execute function audit.log_change();

create function core.record_branch_remittance(p_report_id uuid, p_cash numeric, p_gcash numeric, p_received_on date default null, p_note text default null)
returns core.branch_remittances
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_rep core.branch_reports;
  v_day date := coalesce(p_received_on, (core.manila_now())::date);
  v_row core.branch_remittances;
begin
  -- Company-wide only: a branch doesn't confirm its own remittance.
  if v_me is null or not hr.has_permission('remittance.record') then
    raise exception 'Finance records what branches remit' using errcode = '42501';
  end if;
  select * into v_rep from core.branch_reports where id = p_report_id;
  if not found then
    raise exception 'Report not found';
  end if;
  if v_rep.created_by = v_me then
    raise exception 'Someone else must receive the remittance of a day you closed' using errcode = '42501';
  end if;
  if v_day > (core.manila_now())::date or v_day < v_rep.report_date then
    raise exception 'The date is between the report day and today';
  end if;
  if coalesce(p_cash, 0) < 0 or coalesce(p_gcash, 0) < 0 or coalesce(p_cash, 0) + coalesce(p_gcash, 0) <= 0 then
    raise exception 'Enter the cash or GCash received';
  end if;
  insert into core.branch_remittances (report_id, location_id, received_on, cash, gcash, note, received_by)
  values (v_rep.id, v_rep.location_id, v_day, round(coalesce(p_cash, 0), 2), round(coalesce(p_gcash, 0), 2), nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

alter table core.branch_remittances enable row level security;
create policy branch_remittances_read on core.branch_remittances for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]));

-- Finance sees the closing reports it checks the money against.
drop policy branch_reports_read on core.branch_reports;
create policy branch_reports_read on core.branch_reports for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('sales.view'))::uuid[])
         or location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]));

create view core.v_branch_remittances with (security_invoker = true) as
select r.id as report_id, r.ref_no as report_ref, r.report_date, r.location_id, l.name as location_name, l.branch_id, b.name as branch_name,
       n.full_name as closed_by, r.cash_expected, r.gcash as gcash_expected, r.cash_expected + r.gcash as expected, r.cash_counted,
       coalesce(m.paid, 0) as received, coalesce(m.paid, 0) - r.cash_expected - r.gcash as difference,
       core.remittance_status(r.cash_expected + r.gcash, coalesce(m.paid, 0), null) as status,
       coalesce(m.payments, '[]'::jsonb) as payments, r.stock, r.concerns
from core.branch_reports r
join core.inventory_locations l on l.id = r.location_id
left join core.branches b on b.id = l.branch_id
left join hr.v_staff_names n on n.id = r.created_by
left join lateral (
  select sum(x.cash + x.gcash) as paid,
         jsonb_agg(jsonb_build_object('ref_no', x.ref_no, 'received_on', x.received_on, 'cash', x.cash, 'gcash', x.gcash, 'note', x.note,
                                      'received_by', rn.full_name) order by x.created_at) as payments
  from core.branch_remittances x left join hr.v_staff_names rn on rn.id = x.received_by
  where x.report_id = r.id
) m on true
where r.location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]);

select pg_temp.patch('core.run_once(uuid, text, jsonb)', $q$'core.record_collection',$q$, $q$'core.record_collection', 'core.record_branch_remittance', 'core.confirm_dropoff',$q$);

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
revoke all on core.branch_remittances, core.v_branch_remittances, core.v_direct_transfers, core.v_dispatch_log, core.v_fresh_egg_sales from anon, authenticated;
grant select on core.branch_remittances, core.v_branch_remittances, core.v_direct_transfers, core.v_dispatch_log, core.v_fresh_egg_sales to authenticated;
grant all on core.branch_remittances, core.v_branch_remittances, core.v_direct_transfers, core.v_dispatch_log, core.v_fresh_egg_sales to service_role;
grant usage on sequence core.branch_remittance_ref_seq to service_role;

revoke all on function core.dispatch_category(core.location_kind), core.assign_delivery(uuid, uuid, uuid, date, jsonb, text, uuid, text),
                       core.deliver_wholesale_order(uuid, text), core.dispatch_totals(date, date), core.fresh_egg_summary(date, date),
                       core.fresh_egg_customers(date, date), core.record_branch_remittance(uuid, numeric, numeric, date, text),
                       core.confirm_dropoff(uuid, text) from public, anon;
grant execute on function core.dispatch_category(core.location_kind), core.assign_delivery(uuid, uuid, uuid, date, jsonb, text, uuid, text),
                          core.deliver_wholesale_order(uuid, text), core.dispatch_totals(date, date), core.fresh_egg_summary(date, date),
                          core.fresh_egg_customers(date, date), core.record_branch_remittance(uuid, numeric, numeric, date, text),
                          core.confirm_dropoff(uuid, text) to authenticated, service_role;
