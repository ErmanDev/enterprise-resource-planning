-- =====================================================================
-- Logistics (sprint plan M11, Sprint 19): delivery assignments and dispatch.
--
-- The warehouse assigns a delivery: what goes from where to where, and which
-- driver takes it. When the goods leave, the dispatch moves them out of the
-- source into "In transit" (one shared location), so stock on the truck is
-- nobody's shelf stock. Receiving at the destination comes with Sprint 20.
-- A delivery that hasn't left can be cancelled with a reason; nothing is
-- deleted.
-- =====================================================================

alter type core.location_kind add value 'transit';
alter type core.movement_kind add value 'dispatch';

create type core.dispatch_status as enum ('assigned', 'dispatched', 'received', 'cancelled');

create sequence core.dispatch_ref_seq;

create table core.dispatches (
  id               uuid primary key default gen_random_uuid(),
  ref_no           text not null unique,
  from_location_id uuid not null references core.inventory_locations (id),
  to_location_id   uuid not null references core.inventory_locations (id),
  driver_id        uuid not null references hr.employees (id),
  planned_on       date not null,
  status           core.dispatch_status not null default 'assigned',
  note             text,
  created_by       uuid not null references hr.employees (id),
  created_at       timestamptz not null default clock_timestamp(),
  dispatched_at    timestamptz,
  dispatched_by    uuid references hr.employees (id),
  out_movement_id  uuid references core.stock_movements (id),
  cancelled_at     timestamptz,
  cancelled_by     uuid references hr.employees (id),
  cancel_reason    text,
  constraint dispatches_two_places check (from_location_id <> to_location_id)
);
create index dispatches_day_idx       on core.dispatches (planned_on desc, ref_no desc);
create index dispatches_status_idx    on core.dispatches (status, planned_on);
create index dispatches_from_idx      on core.dispatches (from_location_id);
create index dispatches_to_idx        on core.dispatches (to_location_id);
create index dispatches_driver_idx    on core.dispatches (driver_id, planned_on);
create index dispatches_created_by_idx on core.dispatches (created_by);
create index dispatches_dispatched_by_idx on core.dispatches (dispatched_by);
create index dispatches_cancelled_by_idx on core.dispatches (cancelled_by);
create index dispatches_out_movement_idx on core.dispatches (out_movement_id);
create trigger dispatches_audit after insert or update or delete on core.dispatches for each row execute function audit.log_change();

create table core.dispatch_lines (
  dispatch_id uuid not null references core.dispatches (id),
  product_id  uuid not null references core.products (id),
  qty         integer not null check (qty > 0),
  primary key (dispatch_id, product_id)
);
create index dispatch_lines_product_idx on core.dispatch_lines (product_id);

insert into hr.permissions (code, description) values
  ('logistics.view',     'See delivery assignments and dispatches'),
  ('logistics.dispatch', 'Assign deliveries to drivers and dispatch them');

insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'logistics.view'), ('ceo', 'logistics.dispatch'),
  ('coo', 'logistics.view'), ('coo', 'logistics.dispatch'),
  ('warehouse_supervisor', 'logistics.view'), ('warehouse_supervisor', 'logistics.dispatch'),
  ('warehouse_staff', 'logistics.view'),
  ('head_of_vendors', 'logistics.view')
) as p (role_code, code) on p.role_code = r.code;

-- The shared "In transit" location, made the first time it's needed.
create function core.transit_location_id()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v uuid;
begin
  select id into v from core.inventory_locations where kind::text = 'transit' and is_active order by created_at limit 1;
  if v is null then
    insert into core.inventory_locations (name, kind) values ('In transit', 'transit') returning id into v;
  end if;
  return v;
end;
$$;

-- Active employees who hold the delivery driver role (pick list; names only).
create function core.drivers()
returns table (id uuid, full_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct e.id, e.first_name || ' ' || e.last_name
  from hr.employees e
  join hr.employee_roles er on er.employee_id = e.id and er.revoked_at is null
  join hr.roles r on r.id = er.role_id and r.code = 'delivery_driver'
  where e.status = 'active' and hr.has_permission('logistics.view')
  order by 2
$$;

-- ---------------------------------------------------------------------
-- Assign a delivery. p_lines: [{"product_id", "qty"}]
-- ---------------------------------------------------------------------
create function core.assign_delivery(
  p_from_location_id uuid,
  p_to_location_id   uuid,
  p_driver_id        uuid,
  p_planned_on       date,
  p_lines            jsonb,
  p_note             text default null
)
returns core.dispatches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me   uuid := hr.current_employee_id();
  v_from core.inventory_locations;
  v_to   core.inventory_locations;
  v_row  core.dispatches;
begin
  select * into v_from from core.inventory_locations where id = p_from_location_id;
  if not found or not v_from.is_active or v_from.kind not in ('warehouse', 'cooking', 'production') then
    raise exception 'Deliveries leave from an open warehouse, cooking area or production area';
  end if;
  if v_me is null or not hr.has_permission('logistics.dispatch', v_from.branch_id) then
    raise exception 'You are not allowed to assign deliveries from %', v_from.name using errcode = '42501';
  end if;
  select * into v_to from core.inventory_locations where id = p_to_location_id;
  if not found or not v_to.is_active or v_to.kind::text = 'transit' or v_to.id = v_from.id then
    raise exception 'Choose an open destination other than where the goods leave from';
  end if;
  if not exists (
    select 1 from hr.employees e
    join hr.employee_roles er on er.employee_id = e.id and er.revoked_at is null
    join hr.roles r on r.id = er.role_id and r.code = 'delivery_driver'
    where e.id = p_driver_id and e.status = 'active'
  ) then
    raise exception 'Choose an active delivery driver';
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

  insert into core.dispatches (ref_no, from_location_id, to_location_id, driver_id, planned_on, note, created_by)
  values (core.format_ref('DSP', nextval('core.dispatch_ref_seq')), p_from_location_id, p_to_location_id, p_driver_id, p_planned_on,
          nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  insert into core.dispatch_lines (dispatch_id, product_id, qty)
  select v_row.id, (x ->> 'product_id')::uuid, (x ->> 'qty')::integer from jsonb_array_elements(p_lines) x order by 1, 2;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- The goods leave: source → In transit.
-- ---------------------------------------------------------------------
create function core.dispatch_out(p_dispatch_id uuid)
returns core.dispatches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_d     core.dispatches;
  v_from  core.inventory_locations;
  v_short text;
  v_mov   core.stock_movements;
  v_transit uuid;
begin
  select * into v_d from core.dispatches where id = p_dispatch_id for update;
  if not found then
    raise exception 'Delivery not found';
  end if;
  select * into v_from from core.inventory_locations where id = v_d.from_location_id;
  if v_me is null or not hr.has_permission('logistics.dispatch', v_from.branch_id) then
    raise exception 'You are not allowed to dispatch from %', v_from.name using errcode = '42501';
  end if;
  if v_d.status <> 'assigned' then
    raise exception '% is already %', v_d.ref_no, v_d.status;
  end if;
  if v_d.planned_on > (core.manila_now())::date then
    raise exception '% is planned for %: dispatch it on the day', v_d.ref_no, to_char(v_d.planned_on, 'Mon DD');
  end if;

  select string_agg(p.name || ' (' || coalesce(b.qty, 0) || ' on hand)', ', ' order by p.name) into v_short
  from core.dispatch_lines dl
  join core.products p on p.id = dl.product_id
  left join core.stock_balances b on b.location_id = v_d.from_location_id and b.product_id = dl.product_id
  where dl.dispatch_id = p_dispatch_id and coalesce(b.qty, 0) < dl.qty;
  if v_short is not null then
    raise exception 'Not enough at %: %', v_from.name, v_short;
  end if;

  v_transit := core.transit_location_id();
  insert into core.stock_movements (kind, occurred_on, note, created_by)
  values ('dispatch', (core.manila_now())::date, 'Delivery ' || v_d.ref_no || ' out of ' || v_from.name, v_me) returning * into v_mov;
  insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
  select v_mov.id, x.location_id, x.product_id, x.qty, (core.manila_now())::date
  from (
    select v_d.from_location_id as location_id, dl.product_id, -dl.qty as qty from core.dispatch_lines dl where dl.dispatch_id = p_dispatch_id
    union all
    select v_transit, dl.product_id, dl.qty from core.dispatch_lines dl where dl.dispatch_id = p_dispatch_id
  ) x
  order by x.product_id, x.qty;   -- minus lines first, in product order

  update core.dispatches set status = 'dispatched', dispatched_at = clock_timestamp(), dispatched_by = v_me, out_movement_id = v_mov.id
  where id = p_dispatch_id returning * into v_d;
  return v_d;
end;
$$;

create function core.cancel_delivery(p_dispatch_id uuid, p_reason text)
returns core.dispatches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := hr.current_employee_id();
  v_d  core.dispatches;
begin
  select * into v_d from core.dispatches where id = p_dispatch_id for update;
  if not found then
    raise exception 'Delivery not found';
  end if;
  if v_me is null or not hr.has_permission('logistics.dispatch', (select branch_id from core.inventory_locations where id = v_d.from_location_id)) then
    raise exception 'You are not allowed to cancel this delivery' using errcode = '42501';
  end if;
  if v_d.status <> 'assigned' then
    raise exception 'Only a delivery that hasn''t left can be cancelled; % is %', v_d.ref_no, v_d.status;
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Say why the delivery is cancelled';
  end if;
  update core.dispatches set status = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = v_me, cancel_reason = btrim(p_reason)
  where id = p_dispatch_id returning * into v_d;
  return v_d;
end;
$$;

-- ---------------------------------------------------------------------
-- Reading: logistics staff see all; a driver sees theirs; a branch sees
-- what comes to (or leaves) its locations.
-- ---------------------------------------------------------------------
create view core.v_dispatches with (security_invoker = true) as
select d.id, d.ref_no, d.planned_on, d.status, d.note, d.created_at, d.dispatched_at, d.cancel_reason,
       d.from_location_id, f.name as from_name, d.to_location_id, t.name as to_name, t.kind as to_kind,
       d.driver_id, dr.full_name as driver_name,
       (select jsonb_agg(jsonb_build_object('product_id', dl.product_id, 'product_name', p.name, 'qty', dl.qty) order by p.name)
        from core.dispatch_lines dl join core.products p on p.id = dl.product_id where dl.dispatch_id = d.id) as lines,
       (select sum(dl.qty) from core.dispatch_lines dl where dl.dispatch_id = d.id)::integer as units,
       n.full_name as assigned_by
from core.dispatches d
join core.inventory_locations f on f.id = d.from_location_id
join core.inventory_locations t on t.id = d.to_location_id
left join hr.v_staff_names dr on dr.id = d.driver_id
left join hr.v_staff_names n on n.id = d.created_by;

alter table core.dispatches enable row level security;
alter table core.dispatch_lines enable row level security;
create policy dispatches_read on core.dispatches for select to authenticated
  using ((select hr.has_permission('logistics.view'))
         or driver_id = (select hr.current_employee_id())
         or to_location_id = any ((select core.permitted_location_ids('stock.view'))::uuid[])
         or from_location_id = any ((select core.permitted_location_ids('stock.view'))::uuid[]));
create policy dispatch_lines_read on core.dispatch_lines for select to authenticated
  using (exists (select 1 from core.dispatches d where d.id = dispatch_id));

revoke all on core.dispatches, core.dispatch_lines, core.v_dispatches from anon, authenticated;
grant select on core.dispatches, core.dispatch_lines, core.v_dispatches to authenticated;
grant all on core.dispatches, core.dispatch_lines, core.v_dispatches to service_role;
grant usage on sequence core.dispatch_ref_seq to service_role;

-- record_stock must not post dispatches by hand, nor touch the In transit location.
do $$
declare v_src text;
begin
  select pg_get_functiondef('core.record_stock(core.movement_kind, uuid, date, jsonb, text, uuid)'::regprocedure) into v_src;
  v_src := replace(v_src, $q$p_kind::text in ('count', 'sale', 'incubation', 'harvest', 'cooking')$q$,
                          $q$p_kind::text in ('count', 'sale', 'incubation', 'harvest', 'cooking', 'dispatch')
     or exists (select 1 from core.inventory_locations tl where tl.id in (p_location_id, p_to_location_id) and tl.kind::text = 'transit')$q$);
  if v_src not like '%''dispatch'')%' then
    raise exception 'record_stock guard not found';
  end if;
  execute v_src;
end $$;

revoke all on function core.transit_location_id(), core.drivers(), core.assign_delivery(uuid, uuid, uuid, date, jsonb, text),
                       core.dispatch_out(uuid), core.cancel_delivery(uuid, text) from public, anon;
grant execute on function core.drivers(), core.assign_delivery(uuid, uuid, uuid, date, jsonb, text),
                          core.dispatch_out(uuid), core.cancel_delivery(uuid, text) to authenticated, service_role;
grant execute on function core.transit_location_id() to service_role;
