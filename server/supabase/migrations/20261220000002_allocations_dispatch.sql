-- =====================================================================
-- Vendor allocation, dispatch types, rejecting and cancelling, and stock
-- accountability (management's additional requirements, sections 2.2 to 2.4).
--
-- Everything that changes hands between two people goes one way:
--   sent (dispatch_out)  source -> In transit
--   confirmed            In transit -> receiver, by what was counted
--   rejected, cancelled  In transit -> back to the source
-- Stock handed straight to another branch, a vendor or a kiosk (record_stock
-- 'transfer') skipped the receiver's confirmation, so that is refused now.
--
-- The Head of Vendors allocates with vendor.allocate: a dispatch to one
-- vendor, released at once, that the vendor confirms on the phone.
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
-- Permissions
-- ---------------------------------------------------------------------
insert into hr.permissions (code, description) values
  ('vendor.allocate', 'Allocate stock to vendors and kiosks (from any stock location)');
update hr.permissions set description = 'Prepare, release and cancel dispatches (company-wide, or from an assigned branch''s store)' where code = 'logistics.dispatch';

insert into hr.role_permissions (role_id, permission_code)
select r.id, x.code
from (values
  ('ceo', 'vendor.allocate'), ('coo', 'vendor.allocate'), ('head_of_vendors', 'vendor.allocate'),
  ('production_supervisor', 'logistics.view'), ('production_supervisor', 'logistics.dispatch'),
  ('branch_manager', 'logistics.dispatch')
) as x (role, code)
join hr.roles r on r.code = x.role
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Dispatches: the type, and the role each step was done in
-- ---------------------------------------------------------------------
alter table core.dispatches add column category text;
alter table core.dispatches disable trigger user;   -- filling in the type isn't a change anyone made
update core.dispatches d
set category = coalesce((select core.dispatch_category(l.kind) from core.inventory_locations l where l.id = d.to_location_id), 'other');
alter table core.dispatches enable trigger user;
alter table core.dispatches alter column category set not null;
alter table core.dispatches add constraint dispatches_category_check check (category in ('wholesale', 'retail', 'branch', 'vendor', 'other'));
create index dispatches_category_idx on core.dispatches (category, planned_on desc);

alter table core.dispatches add column created_role text default hr.active_role_name();
alter table core.dispatches add column dispatched_role text;
alter table core.dispatches add column received_role text;
alter table core.dispatches add column cancelled_role text;
comment on column core.dispatches.cancelled_by is 'Who cancelled it (sender''s side) or rejected it (receiver''s side); see status.';

-- Every stock change keeps the role it was made in.
alter table core.stock_movements add column created_role text default hr.active_role_name();

-- May I send goods from here to there?
create function core.can_send(p_from_location_id uuid, p_to_location_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select hr.current_employee_id() is not null and (
    exists (select 1 from core.inventory_locations f
            where f.id = p_from_location_id and hr.has_permission('logistics.dispatch', f.branch_id))
    or exists (select 1 from core.inventory_locations t
               where t.id = p_to_location_id and t.kind in ('vendor', 'kiosk') and hr.has_permission('vendor.allocate', t.branch_id)))
$$;

do $$
declare v text := replace(pg_get_functiondef('core.assign_delivery(uuid,uuid,uuid,date,jsonb,text,uuid,text)'::regprocedure), E'\r', '');
begin
  v := replace(v, 'p_recipient text DEFAULT NULL::text)', 'p_recipient text DEFAULT NULL::text, p_category text DEFAULT NULL::text)');
  v := replace(v, 'not in (''warehouse'', ''cooking'', ''production'') then
    raise exception ''Deliveries leave from an open warehouse, cooking area or production area'';',
    'not in (''warehouse'', ''cooking'', ''production'', ''branch_store'') then
    raise exception ''Deliveries leave from an open warehouse, cooking area, production area or branch store'';');
  v := replace(v, 'if v_me is null or not hr.has_permission(''logistics.dispatch'', v_from.branch_id) then',
                  'if not core.can_send(p_from_location_id, p_to_location_id) then');
  v := replace(v, '  if p_driver_id is not null and not exists (',
'  v_category := coalesce(p_category, core.dispatch_category(v_to.kind));
  if v_category is distinct from core.dispatch_category(v_to.kind)
     and not (v_category = ''retail'' and (p_to_location_id is null or v_to.kind = ''kiosk'')) then
    raise exception ''% is not a % dispatch'', coalesce(''A dispatch to '' || v_to.name, ''This''), v_category;
  end if;
  if p_driver_id is not null and not exists (');
  v := replace(v, 'planned_on, note, created_by)', 'planned_on, note, created_by, category)');
  v := replace(v, 'nullif(btrim(p_note), ''''), v_me)', 'nullif(btrim(p_note), ''''), v_me, v_category)');
  v := replace(v, '  v_row       core.dispatches;', '  v_row       core.dispatches;
  v_category  text;');
  if v not like '%p_category text DEFAULT%' or v not like '%core.can_send(%' or v not like '%''branch_store'') then%'
     or v not like '%v_me, v_category)%' or v not like '%v_category  text;%' or v not like '%v_category := %' then
    raise exception 'assign_delivery not patched';
  end if;
  execute v;
end $$;
drop function core.assign_delivery(uuid, uuid, uuid, date, jsonb, text, uuid, text);

select pg_temp.patch('core.dispatch_out(uuid)',
  'if v_me is null or not hr.has_permission(''logistics.dispatch'', v_from.branch_id) then',
  'if not core.can_send(v_d.from_location_id, v_d.to_location_id) then');
select pg_temp.patch('core.dispatch_out(uuid)', 'dispatched_by = v_me,', 'dispatched_by = v_me, dispatched_role = hr.active_role_name(),');

-- The person who released the goods can't also confirm they arrived.
select pg_temp.patch('core.receive_delivery(uuid,jsonb,text)',
  '  if v_d.status <> ''dispatched'' then',
  '  if v_me = v_d.dispatched_by then
    raise exception ''You released %, so someone else at % confirms it'', v_d.ref_no, v_to.name using errcode = ''42501'';
  end if;
  if v_d.status <> ''dispatched'' then');
select pg_temp.patch('core.receive_delivery(uuid,jsonb,text)', 'received_by = v_me,', 'received_by = v_me, received_role = hr.active_role_name(),');

-- Goods that left but weren't kept go back to where they came from, as their own stock movement.
create function core.return_to_source(p_d core.dispatches, p_why text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mov     core.stock_movements;
  v_transit uuid := core.transit_location_id();
  v_today   date := (core.manila_now())::date;
begin
  insert into core.stock_movements (kind, occurred_on, note, created_by)
  values ('dispatch', v_today, 'Delivery ' || p_d.ref_no || ' ' || p_why || ', goods back at the source', hr.current_employee_id())
  returning * into v_mov;
  insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
  select v_mov.id, x.location_id, x.product_id, x.qty, v_today
  from (
    select v_transit as location_id, dl.product_id, -dl.qty as qty
    from core.dispatch_lines dl where dl.dispatch_id = p_d.id and p_d.to_location_id is not null   -- outside goods were never in transit
    union all
    select p_d.from_location_id, dl.product_id, dl.qty from core.dispatch_lines dl where dl.dispatch_id = p_d.id
  ) x
  order by x.product_id, x.qty;
  return v_mov.id;
end $$;
revoke all on function core.return_to_source(core.dispatches, text) from public, anon, authenticated;

create or replace function core.cancel_delivery(p_dispatch_id uuid, p_reason text)
returns core.dispatches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d   core.dispatches;
  v_mov uuid;
begin
  select * into v_d from core.dispatches where id = p_dispatch_id for update;
  if not found then
    raise exception 'Delivery not found';
  end if;
  if not core.can_send(v_d.from_location_id, v_d.to_location_id) then
    raise exception 'You are not allowed to cancel this delivery' using errcode = '42501';
  end if;
  if v_d.status in ('cancelled', 'rejected') or (v_d.status = 'received' and v_d.to_location_id is not null) then
    raise exception '% is already %', v_d.ref_no, v_d.status;
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Say why the delivery is cancelled';
  end if;
  if v_d.status <> 'assigned' then
    v_mov := core.return_to_source(v_d, 'cancelled');
  end if;
  update core.dispatches
  set status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = hr.current_employee_id(), cancelled_role = hr.active_role_name(),
      cancel_reason = btrim(p_reason), in_movement_id = v_mov
  where id = p_dispatch_id returning * into v_d;
  return v_d;
end;
$$;

-- The receiver sends everything back.
create function core.reject_delivery(p_dispatch_id uuid, p_reason text)
returns core.dispatches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_d   core.dispatches;
  v_mov uuid;
begin
  select * into v_d from core.dispatches where id = p_dispatch_id for update;
  if not found then
    raise exception 'Delivery not found';
  end if;
  if v_me is null or not core.can_receive_at(v_d.to_location_id) or v_me is not distinct from v_d.driver_id then
    raise exception 'Only someone at the destination can reject %', v_d.ref_no using errcode = '42501';
  end if;
  if v_me = v_d.dispatched_by then
    raise exception 'You released %: cancel it instead', v_d.ref_no using errcode = '42501';
  end if;
  if v_d.status <> 'dispatched' then
    raise exception '% is %, not on the road', v_d.ref_no, v_d.status;
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Say why the goods are rejected';
  end if;
  v_mov := core.return_to_source(v_d, 'rejected');
  update core.dispatches
  set status = 'rejected', cancelled_at = clock_timestamp(), cancelled_by = v_me, cancelled_role = hr.active_role_name(),
      cancel_reason = btrim(p_reason), in_movement_id = v_mov
  where id = p_dispatch_id returning * into v_d;
  return v_d;
end;
$$;

-- Head of Vendors: goods for one vendor (or kiosk), released at once. They
-- leave the source now and join the vendor's stock when the vendor confirms.
create function core.allocate_to_vendor(p_from_location_id uuid, p_to_location_id uuid, p_lines jsonb, p_note text default null)
returns core.dispatches
language plpgsql
security definer
set search_path = ''
as $$
declare v_d core.dispatches;
begin
  if not exists (select 1 from core.inventory_locations where id = p_to_location_id and kind in ('vendor', 'kiosk')) then
    raise exception 'Choose the vendor or kiosk that gets the stock';
  end if;
  v_d := core.assign_delivery(p_from_location_id, p_to_location_id, null, (core.manila_now())::date, p_lines, p_note, null, null, 'vendor');
  return core.dispatch_out(v_d.id);
end;
$$;

-- A branch manager picks a driver for their own branch's transfers.
select pg_temp.patch('core.drivers()', 'hr.has_permission(''logistics.view'')',
  '(hr.has_permission(''logistics.view'') or core.holds_anywhere(''logistics.dispatch''))');
alter policy vehicles_read on core.vehicles
  using ((select hr.has_permission('logistics.view')) or (select core.holds_anywhere('logistics.collect')) or (select core.holds_anywhere('logistics.dispatch')));

-- ---------------------------------------------------------------------
-- No stock changes hands without the receiver's confirmation
-- ---------------------------------------------------------------------
select pg_temp.patch('core.record_stock(core.movement_kind,uuid,date,jsonb,text,uuid)',
  '      raise exception ''Send the stock to a different location'';
    end if;',
  '      raise exception ''Send the stock to a different location'';
    end if;
    if p_kind = ''transfer'' and (v_to.kind in (''vendor'', ''kiosk'') or v_to.branch_id is distinct from v_loc.branch_id)
       or p_kind = ''return'' and v_to.kind = ''branch_store'' and v_to.branch_id is distinct from v_loc.branch_id then
      raise exception ''Stock for % has to be confirmed there: send it as a delivery (Logistics) or a vendor allocation'', v_to.name;
    end if;');

-- ---------------------------------------------------------------------
-- Releasing wholesale orders from the dispatch desk: quantities only, no prices or credit
-- ---------------------------------------------------------------------
create function core.orders_to_dispatch()
returns table (id uuid, ref_no text, customer_name text, from_name text, deliver_on date, lines jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.ref_no, c.name, l.name, o.deliver_on,
         (select jsonb_agg(jsonb_build_object('product_id', ol.product_id, 'product_name', p.name, 'qty', ol.qty,
                                              'on_hand', coalesce((select b.qty from core.stock_balances b where b.location_id = o.location_id and b.product_id = ol.product_id), 0))
                           order by p.name)
          from core.wholesale_order_lines ol join core.products p on p.id = ol.product_id where ol.order_id = o.id)
  from core.wholesale_orders o
  join core.wholesale_customers c on c.id = o.customer_id
  join core.inventory_locations l on l.id = o.location_id
  where o.status = 'ordered' and hr.has_permission('logistics.dispatch', l.branch_id)
  order by o.deliver_on, o.ref_no
$$;

select pg_temp.patch('core.deliver_wholesale_order(uuid,text)',
  'if v_me is null or not hr.has_permission(''wholesale.manage'') then',
  'if v_me is null or not (hr.has_permission(''wholesale.manage'') or exists (
       select 1 from core.wholesale_orders o join core.inventory_locations l on l.id = o.location_id
       where o.id = p_order_id and hr.has_permission(''logistics.dispatch'', l.branch_id))) then');

-- ---------------------------------------------------------------------
-- Lists and totals
-- ---------------------------------------------------------------------
create or replace view core.v_dispatches with (security_invoker = true) as
select d.id, d.ref_no, d.planned_on, d.status, d.note, d.created_at, d.dispatched_at, d.cancel_reason,
       d.from_location_id, f.name as from_name, d.to_location_id, coalesce(t.name, d.recipient) as to_name, t.kind as to_kind,
       d.driver_id, dr.full_name as driver_name,
       (select jsonb_agg(jsonb_build_object('product_id', dl.product_id, 'product_name', p.name, 'qty', dl.qty, 'received', dl.received, 'left_after', dl.left_after) order by p.name)
        from core.dispatch_lines dl join core.products p on p.id = dl.product_id where dl.dispatch_id = d.id) as lines,
       (select sum(dl.qty) from core.dispatch_lines dl where dl.dispatch_id = d.id)::integer as units,
       n.full_name as assigned_by,
       d.vehicle_id, v.plate_no, d.received_at, rb.full_name as received_by, d.receive_note,
       (select sum(dl.qty - dl.received) from core.dispatch_lines dl where dl.dispatch_id = d.id and dl.received is not null)::integer as short,
       core.can_receive_at(d.to_location_id) and d.driver_id is distinct from hr.current_employee_id()
         and d.dispatched_by is distinct from hr.current_employee_id() as can_receive,
       d.category, d.recipient, rl.full_name as released_by, d.driver_done_at, d.driver_note,
       d.created_role, d.dispatched_role, d.received_role, d.cancelled_at, cb.full_name as cancelled_by, d.cancelled_role,
       core.can_send(d.from_location_id, d.to_location_id) as can_send
from core.dispatches d
join core.inventory_locations f on f.id = d.from_location_id
left join core.inventory_locations t on t.id = d.to_location_id
left join core.vehicles v on v.id = d.vehicle_id
left join hr.v_staff_names dr on dr.id = d.driver_id
left join hr.v_staff_names n on n.id = d.created_by
left join hr.v_staff_names rb on rb.id = d.received_by
left join hr.v_staff_names rl on rl.id = d.dispatched_by
left join hr.v_staff_names cb on cb.id = d.cancelled_by;

-- Delivered wholesale orders as dispatches: who, where, how many. The orders
-- themselves carry amounts and need wholesale.view, so this view reads them
-- as its owner, checks the permission itself and shows no money.
create view core.v_wholesale_dispatches with (security_barrier = true) as
select o.id, o.ref_no, o.delivered_at, o.location_id, c.name as receiver, coalesce(o.recipient, c.contact_name) as received_by, o.delivered_by, o.movement_id,
       ol.product_id, ol.qty, ol.left_after
from core.wholesale_orders o
join core.wholesale_customers c on c.id = o.customer_id
join core.wholesale_order_lines ol on ol.order_id = o.id
where o.delivered_at is not null and ((select hr.has_permission('logistics.view')) or (select hr.has_permission('wholesale.view')));
revoke all on core.v_wholesale_dispatches from public, anon, authenticated;
grant select on core.v_wholesale_dispatches to authenticated, service_role;

-- What left the warehouse, production and cooking areas. Cancelled and
-- rejected dispatches stay in the history, marked; the totals leave them
-- out. Stores sending stock on is not counted a second time.
create or replace view core.v_dispatch_log with (security_invoker = true) as
select d.id, d.ref_no, d.dispatched_at as at, d.category, d.from_location_id, f.name as from_name,
       coalesce(t.name, d.recipient) as receiver, coalesce(rb.full_name, d.recipient) as received_by, rl.full_name as released_by,
       case d.status::text when 'dispatched' then 'on_the_road' else d.status::text end as status,
       (select jsonb_agg(jsonb_build_object('product_id', dl.product_id, 'product_name', p.name, 'qty', dl.qty, 'left_after', dl.left_after) order by p.name)
        from core.dispatch_lines dl join core.products p on p.id = dl.product_id where dl.dispatch_id = d.id) as lines,
       d.dispatched_role as released_role, d.cancel_reason as reason
from core.dispatches d
join core.inventory_locations f on f.id = d.from_location_id and f.kind <> 'branch_store'
left join core.inventory_locations t on t.id = d.to_location_id
left join hr.v_staff_names rl on rl.id = d.dispatched_by
left join hr.v_staff_names rb on rb.id = d.received_by
where d.dispatched_at is not null
union all
select o.id, o.ref_no, o.delivered_at, 'wholesale', o.location_id, f.name, o.receiver, o.received_by, rl.full_name, 'received',
       jsonb_agg(jsonb_build_object('product_id', o.product_id, 'product_name', p.name, 'qty', o.qty, 'left_after', o.left_after) order by p.name),
       m.created_role, null
from core.v_wholesale_dispatches o
join core.inventory_locations f on f.id = o.location_id
join core.products p on p.id = o.product_id
left join core.stock_movements m on m.id = o.movement_id
left join hr.v_staff_names rl on rl.id = o.delivered_by
group by o.id, o.ref_no, o.delivered_at, o.location_id, f.name, o.receiver, o.received_by, rl.full_name, m.created_role
union all
select x.id, x.ref_no, x.created_at, x.category, x.from_location_id, x.from_name, x.to_name, null, rl.full_name, 'received',
       (select jsonb_agg(jsonb_build_object('product_id', sl.product_id, 'product_name', p.name, 'qty', -sl.qty, 'left_after', null) order by p.name)
        from core.stock_movement_lines sl join core.products p on p.id = sl.product_id where sl.movement_id = x.id and sl.qty < 0),
       null, null
from core.v_direct_transfers x
left join hr.v_staff_names rl on rl.id = x.created_by;

drop function core.dispatch_totals(date, date);
create function core.dispatch_totals(p_from date, p_to date)
returns table (product_id uuid, product_name text, wholesale integer, retail integer, vendor integer, branch integer, other integer, total integer, on_hand integer)
language sql
stable
set search_path = ''
as $$
  with bounds as (
    select p_from::timestamp at time zone 'Asia/Manila' as t0, (p_to + 1)::timestamp at time zone 'Asia/Manila' as t1
  ),
  out_lines as (
    select dl.product_id, d.category, dl.qty
    from bounds, core.dispatches d
    join core.dispatch_lines dl on dl.dispatch_id = d.id
    join core.inventory_locations f on f.id = d.from_location_id and f.kind <> 'branch_store'
    where d.dispatched_at >= bounds.t0 and d.dispatched_at < bounds.t1 and d.status not in ('cancelled', 'rejected')
    union all
    select o.product_id, 'wholesale', o.qty
    from bounds, core.v_wholesale_dispatches o
    where o.delivered_at >= bounds.t0 and o.delivered_at < bounds.t1
    union all
    select sl.product_id, x.category, -sl.qty
    from bounds, core.v_direct_transfers x
    join core.stock_movement_lines sl on sl.movement_id = x.id and sl.qty < 0
    where x.created_at >= bounds.t0 and x.created_at < bounds.t1
  ),
  totals as (
    select x.product_id,
           sum(x.qty) filter (where x.category = 'wholesale') as wholesale, sum(x.qty) filter (where x.category = 'retail') as retail,
           sum(x.qty) filter (where x.category = 'vendor') as vendor, sum(x.qty) filter (where x.category = 'branch') as branch,
           sum(x.qty) filter (where x.category = 'other') as other, sum(x.qty) as total
    from out_lines x group by x.product_id
  ),
  stock as (
    select b.product_id, sum(b.qty) as qty
    from core.stock_balances b
    join core.inventory_locations l on l.id = b.location_id and l.kind in ('warehouse', 'production', 'cooking', 'wholesale')
    group by b.product_id
  )
  select p.id, p.name, coalesce(t.wholesale, 0)::integer, coalesce(t.retail, 0)::integer, coalesce(t.vendor, 0)::integer, coalesce(t.branch, 0)::integer,
         coalesce(t.other, 0)::integer, coalesce(t.total, 0)::integer, coalesce(s.qty, 0)::integer
  from core.products p
  left join totals t on t.product_id = p.id
  left join stock s on s.product_id = p.id
  where t.total > 0 or s.qty > 0
  order by p.name
$$;

select pg_temp.patch('core.ceo_dashboard(date,date)',
  'select core.dispatch_category(t.kind) as category, dl.qty
    from bounds, core.dispatches d join core.dispatch_lines dl on dl.dispatch_id = d.id left join core.inventory_locations t on t.id = d.to_location_id
    where d.dispatched_at >= bounds.t0 and d.dispatched_at < bounds.t1',
  'select d.category, dl.qty
    from bounds, core.dispatches d join core.dispatch_lines dl on dl.dispatch_id = d.id
    join core.inventory_locations f on f.id = d.from_location_id and f.kind <> ''branch_store''
    where d.dispatched_at >= bounds.t0 and d.dispatched_at < bounds.t1 and d.status not in (''cancelled'', ''rejected'')');
select pg_temp.patch('core.ceo_dashboard(date,date)',
  '''branch'', coalesce(sum(qty) filter (where category = ''branch''), 0),',
  '''retail'', coalesce(sum(qty) filter (where category = ''retail''), 0), ''branch'', coalesce(sum(qty) filter (where category = ''branch''), 0),');

-- ---------------------------------------------------------------------
-- Accountability: beginning + everything in - everything out = ending, per
-- vendor, kiosk or store and per product. Worked out from the ledger, so it
-- always adds up; what needs attention is a count that differed (shortage or
-- excess) and goods sent but not confirmed yet. Callers see the locations
-- they have stock.view for.
-- ---------------------------------------------------------------------
create function core.stock_accountability(p_from date, p_to date, p_kinds text[], p_location_id uuid default null, p_only_issues boolean default false)
returns table (
  location_id uuid, location_name text, branch_name text, product_id uuid, product_name text,
  beginning integer, received integer, returned_in integer, sold integer, damaged integer, returned_out integer, sent_out integer,
  count_difference integer, ending integer, unconfirmed integer
)
language sql
stable
set search_path = ''
as $$
  with places as materialized (
    select l.id, coalesce(n.full_name, l.name) as name, b.name as branch_name
    from core.inventory_locations l
    left join core.branches b on b.id = l.branch_id
    left join hr.v_staff_names n on n.id = l.employee_id
    where l.kind::text = any (p_kinds) and (p_location_id is null or l.id = p_location_id)
      and l.id = any ((select core.permitted_location_ids('stock.view'))::uuid[])
  ),
  moved as (
    select sl.location_id, sl.product_id,
           sum(sl.qty) as since,
           sum(sl.qty) filter (where x.now) as net,
           sum(sl.qty) filter (where x.now and (m.kind::text in ('opening', 'receipt', 'harvest') or m.kind::text in ('transfer', 'delivery', 'incubation', 'cooking') and sl.qty > 0)) as received,
           sum(sl.qty) filter (where x.now and m.kind::text = 'return' and sl.qty > 0) as returned_in,
           -sum(sl.qty) filter (where x.now and m.kind::text in ('sale', 'wholesale')) as sold,
           -sum(sl.qty) filter (where x.now and m.kind::text = 'damage') as damaged,
           -sum(sl.qty) filter (where x.now and m.kind::text = 'return' and sl.qty < 0) as returned_out,
           -- a cancelled or rejected dispatch comes back with the same kind, so it nets to nothing
           -sum(sl.qty) filter (where x.now and (m.kind::text = 'dispatch' or m.kind::text in ('transfer', 'delivery', 'incubation', 'cooking') and sl.qty < 0)) as sent_out,
           sum(sl.qty) filter (where x.now and m.kind::text in ('count', 'adjustment')) as count_difference
    from places p
    join core.stock_movement_lines sl on sl.location_id = p.id and sl.occurred_on >= p_from
    join core.stock_movements m on m.id = sl.movement_id
    cross join lateral (select sl.occurred_on <= p_to as now) x
    group by sl.location_id, sl.product_id
  ),
  coming as (
    select d.to_location_id as location_id, dl.product_id, sum(dl.qty) as qty
    from places p
    join core.dispatches d on d.to_location_id = p.id and d.status = 'dispatched'
    join core.dispatch_lines dl on dl.dispatch_id = d.id
    group by d.to_location_id, dl.product_id
  ),
  keys as (
    select b.location_id, b.product_id, b.qty from core.stock_balances b join places p on p.id = b.location_id
    union all
    select c.location_id, c.product_id, 0 from coming c
    where not exists (select 1 from core.stock_balances b where b.location_id = c.location_id and b.product_id = c.product_id)
  ),
  per_product as (
    select p.id, p.name, p.branch_name, k.product_id, pr.name as product_name,
           k.qty - coalesce(m.since, 0) as beginning,
           coalesce(m.received, 0) as received, coalesce(m.returned_in, 0) as returned_in, coalesce(m.sold, 0) as sold, coalesce(m.damaged, 0) as damaged,
           coalesce(m.returned_out, 0) as returned_out, coalesce(m.sent_out, 0) as sent_out, coalesce(m.count_difference, 0) as count_difference,
           k.qty - coalesce(m.since, 0) + coalesce(m.net, 0) as ending, coalesce(c.qty, 0) as unconfirmed, m.net
    from keys k
    join places p on p.id = k.location_id
    join core.products pr on pr.id = k.product_id
    left join moved m on m.location_id = k.location_id and m.product_id = k.product_id
    left join coming c on c.location_id = k.location_id and c.product_id = k.product_id
  )
  select r.id, r.name, r.branch_name, r.product_id, r.product_name, r.beginning::integer, r.received::integer, r.returned_in::integer, r.sold::integer,
         r.damaged::integer, r.returned_out::integer, r.sent_out::integer, r.count_difference::integer, r.ending::integer, r.unconfirmed::integer
  from per_product r
  where (r.beginning <> 0 or r.ending <> 0 or r.net is not null or r.unconfirmed <> 0)
    and (not p_only_issues or r.count_difference <> 0 or r.unconfirmed <> 0)
  order by r.name, r.id, r.product_name
$$;

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
revoke all on function core.can_send(uuid, uuid), core.assign_delivery(uuid, uuid, uuid, date, jsonb, text, uuid, text, text),
                       core.reject_delivery(uuid, text), core.allocate_to_vendor(uuid, uuid, jsonb, text), core.orders_to_dispatch(),
                       core.dispatch_totals(date, date), core.stock_accountability(date, date, text[], uuid, boolean) from public, anon;
grant execute on function core.can_send(uuid, uuid), core.assign_delivery(uuid, uuid, uuid, date, jsonb, text, uuid, text, text),
                          core.reject_delivery(uuid, text), core.allocate_to_vendor(uuid, uuid, jsonb, text), core.orders_to_dispatch(),
                          core.dispatch_totals(date, date), core.stock_accountability(date, date, text[], uuid, boolean) to authenticated, service_role;
