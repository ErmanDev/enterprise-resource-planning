-- =====================================================================
-- Logistics (sprint plan M11, Sprint 20): receiving confirmation, driver
-- collections, vehicles.
--
-- Receiving: at the destination someone other than the driver counts what
-- arrived. In transit gives up everything that was sent; the destination
-- gets what was counted. Anything short is kept on the delivery with a
-- reason.
--
-- Driver collections: a driver picks up money from a vendor or kiosk for a
-- daily report and records it on the phone. When the driver hands it to
-- finance, finance confirms what was handed over; that becomes the normal
-- collection on the report (at what the outlet paid). If the driver hands
-- over less, the difference is the driver's.
--
-- Vehicles: plate number and description; a delivery may name its vehicle.
-- =====================================================================

alter type core.movement_kind add value 'delivery';

-- ---------------------------------------------------------------------
-- Vehicles
-- ---------------------------------------------------------------------
create table core.vehicles (
  id          uuid primary key default gen_random_uuid(),
  plate_no    text not null check (btrim(plate_no) <> ''),
  description text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default clock_timestamp()
);
create unique index vehicles_plate_key on core.vehicles (upper(btrim(plate_no)));
create trigger vehicles_audit after insert or update or delete on core.vehicles for each row execute function audit.log_change();

alter table core.dispatches
  add column vehicle_id     uuid references core.vehicles (id),
  add column received_at    timestamptz,
  add column received_by    uuid references hr.employees (id),
  add column receive_note   text,
  add column in_movement_id uuid references core.stock_movements (id);
create index dispatches_vehicle_idx      on core.dispatches (vehicle_id);
create index dispatches_received_by_idx  on core.dispatches (received_by);
create index dispatches_in_movement_idx  on core.dispatches (in_movement_id);

alter table core.dispatch_lines add column received integer;
alter table core.dispatch_lines add constraint dispatch_lines_received_range check (received is null or received between 0 and qty);

-- Holds a permission company-wide or at any branch (drivers are assigned to a branch but drive anywhere).
create function core.holds_anywhere(p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select hr.has_permission(p_permission) or cardinality(hr.permitted_branch_ids(p_permission)) > 0 $$;
grant execute on function core.holds_anywhere(text) to authenticated, service_role;

insert into hr.permissions (code, description) values
  ('logistics.collect', 'Record money a driver picks up from a vendor or kiosk');
insert into hr.role_permissions (role_id, permission_code)
select r.id, 'logistics.collect' from hr.roles r where r.code = 'delivery_driver';

alter table core.vehicles enable row level security;
create policy vehicles_read on core.vehicles for select to authenticated
  using ((select hr.has_permission('logistics.view')) or (select core.holds_anywhere('logistics.collect')));
create policy vehicles_add on core.vehicles for insert to authenticated with check ((select hr.has_permission('logistics.dispatch')));
create policy vehicles_edit on core.vehicles for update to authenticated
  using ((select hr.has_permission('logistics.dispatch'))) with check ((select hr.has_permission('logistics.dispatch')));
revoke all on core.vehicles from anon, authenticated;
grant select on core.vehicles to authenticated;
grant insert (plate_no, description) on core.vehicles to authenticated;
grant update (plate_no, description, is_active) on core.vehicles to authenticated;
grant all on core.vehicles to service_role;

-- assign_delivery gains an optional vehicle (new last parameter).
drop function core.assign_delivery(uuid, uuid, uuid, date, jsonb, text);
create function core.assign_delivery(
  p_from_location_id uuid,
  p_to_location_id   uuid,
  p_driver_id        uuid,
  p_planned_on       date,
  p_lines            jsonb,
  p_note             text default null,
  p_vehicle_id       uuid default null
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

  insert into core.dispatches (ref_no, from_location_id, to_location_id, driver_id, vehicle_id, planned_on, note, created_by)
  values (core.format_ref('DSP', nextval('core.dispatch_ref_seq')), p_from_location_id, p_to_location_id, p_driver_id, p_vehicle_id,
          p_planned_on, nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  insert into core.dispatch_lines (dispatch_id, product_id, qty)
  select v_row.id, (x ->> 'product_id')::uuid, (x ->> 'qty')::integer from jsonb_array_elements(p_lines) x order by 1, 2;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Receiving. p_lines: [{"product_id", "received"}] for every product sent.
-- ---------------------------------------------------------------------
create function core.can_receive_at(p_location_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from core.inventory_locations l
    where l.id = p_location_id
      and (hr.has_permission('stock.record', l.branch_id)
           or l.attendant_id = hr.current_employee_id()
           or (l.kind = 'vendor' and l.employee_id = hr.current_employee_id()))
  )
$$;

create function core.receive_delivery(p_dispatch_id uuid, p_lines jsonb, p_note text default null)
returns core.dispatches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := hr.current_employee_id();
  v_d       core.dispatches;
  v_to      core.inventory_locations;
  v_short   integer;
  v_mov     core.stock_movements;
  v_transit uuid;
begin
  select * into v_d from core.dispatches where id = p_dispatch_id for update;
  if not found then
    raise exception 'Delivery not found';
  end if;
  select * into v_to from core.inventory_locations where id = v_d.to_location_id;
  if v_me is null or not core.can_receive_at(v_d.to_location_id) then
    raise exception 'You are not allowed to receive deliveries at %', v_to.name using errcode = '42501';
  end if;
  if v_me = v_d.driver_id then
    raise exception 'The driver can''t confirm their own delivery; someone at % counts it', v_to.name using errcode = '42501';
  end if;
  if v_d.status <> 'dispatched' then
    raise exception '% is %, not on the road', v_d.ref_no, v_d.status;
  end if;

  drop table if exists pg_temp.rcv;
  create temp table pg_temp.rcv on commit drop as
  select dl.product_id, dl.qty, (x ->> 'received')::integer as received
  from core.dispatch_lines dl
  left join jsonb_array_elements(coalesce(p_lines, '[]')) x on (x ->> 'product_id')::uuid = dl.product_id
  where dl.dispatch_id = p_dispatch_id;
  if exists (select 1 from pg_temp.rcv where received is null or received < 0 or received > qty) then
    raise exception 'Enter what arrived for every product: between 0 and what was sent';
  end if;
  select sum(qty - received) into v_short from pg_temp.rcv;
  if v_short > 0 and nullif(btrim(p_note), '') is null then
    raise exception '% short: say what happened', v_short;
  end if;

  v_transit := core.transit_location_id();
  insert into core.stock_movements (kind, occurred_on, note, created_by)
  values ('delivery', (core.manila_now())::date,
          'Delivery ' || v_d.ref_no || ' received at ' || v_to.name || case when v_short > 0 then ' (' || v_short || ' short)' else '' end, v_me)
  returning * into v_mov;
  insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
  select v_mov.id, x.location_id, x.product_id, x.qty, (core.manila_now())::date
  from (
    select v_transit as location_id, product_id, -qty as qty from pg_temp.rcv
    union all
    select v_d.to_location_id, product_id, received from pg_temp.rcv where received > 0
  ) x
  order by x.product_id, x.qty;

  update core.dispatch_lines dl set received = r.received from pg_temp.rcv r where dl.dispatch_id = p_dispatch_id and dl.product_id = r.product_id;
  update core.dispatches set status = 'received', received_at = clock_timestamp(), received_by = v_me,
                             receive_note = nullif(btrim(p_note), ''), in_movement_id = v_mov.id
  where id = p_dispatch_id returning * into v_d;
  return v_d;
end;
$$;

-- ---------------------------------------------------------------------
-- Driver collections
-- ---------------------------------------------------------------------
create sequence core.driver_collection_ref_seq;

create table core.driver_collections (
  id             uuid primary key default gen_random_uuid(),
  ref_no         text not null unique default core.format_ref('DRC', nextval('core.driver_collection_ref_seq')),
  driver_id      uuid not null references hr.employees (id),
  report_id      uuid not null references core.vendor_reports (id),
  location_id    uuid not null references core.inventory_locations (id),
  collected_on   date not null,
  cash           numeric(12, 2) not null default 0 check (cash >= 0),
  gcash          numeric(12, 2) not null default 0 check (gcash >= 0),
  note           text,
  created_at     timestamptz not null default clock_timestamp(),
  turned_over_at timestamptz,
  turned_over_by uuid references hr.employees (id),
  turned_cash    numeric(12, 2) check (turned_cash >= 0),
  turned_gcash   numeric(12, 2) check (turned_gcash >= 0),
  turnover_note  text,
  collection_id  uuid references core.collections (id),
  constraint driver_collections_some_money check (cash + gcash > 0)
);
create index driver_collections_driver_idx     on core.driver_collections (driver_id, collected_on desc);
create index driver_collections_report_idx     on core.driver_collections (report_id);
create index driver_collections_location_idx   on core.driver_collections (location_id);
create index driver_collections_pending_idx    on core.driver_collections (collected_on desc, ref_no desc) where turned_over_at is null;
create index driver_collections_turned_by_idx  on core.driver_collections (turned_over_by);
create index driver_collections_collection_idx on core.driver_collections (collection_id);
create trigger driver_collections_audit after insert or update or delete on core.driver_collections for each row execute function audit.log_change();

-- What an outlet still owes on a report, less money already with a driver.
create function core.report_open_balance(p_report_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select r.accounted_value + core.pos_total(r.location_id, r.report_date)
       - coalesce((select sum(c.cash + c.gcash) from core.collections c where c.report_id = r.id), 0)
       - coalesce((select sum(core.settlement_effect(s.kind, s.amount)) from core.settlements s where s.report_id = r.id), 0)
       - coalesce((select sum(d.cash + d.gcash) from core.driver_collections d where d.report_id = r.id and d.turned_over_at is null), 0)
  from core.vendor_reports r where r.id = p_report_id
$$;

create function core.record_driver_collection(p_report_id uuid, p_cash numeric, p_gcash numeric, p_note text default null)
returns core.driver_collections
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me   uuid := hr.current_employee_id();
  v_rep  core.vendor_reports;
  v_open numeric;
  v_row  core.driver_collections;
begin
  if v_me is null or not core.holds_anywhere('logistics.collect') then
    raise exception 'Only delivery drivers record collections here' using errcode = '42501';
  end if;
  select * into v_rep from core.vendor_reports where id = p_report_id;
  if not found then
    raise exception 'Report not found';
  end if;
  if coalesce(p_cash, 0) < 0 or coalesce(p_gcash, 0) < 0 or coalesce(p_cash, 0) + coalesce(p_gcash, 0) <= 0 then
    raise exception 'Enter the cash or GCash collected';
  end if;
  v_open := core.report_open_balance(p_report_id);
  if coalesce(p_cash, 0) + coalesce(p_gcash, 0) > v_open then
    raise exception 'Only % is still owed on %', to_char(greatest(v_open, 0), 'FM₱999,999,990.00'), v_rep.ref_no;
  end if;
  insert into core.driver_collections (driver_id, report_id, location_id, collected_on, cash, gcash, note)
  values (v_me, p_report_id, v_rep.location_id, (core.manila_now())::date, round(coalesce(p_cash, 0), 2), round(coalesce(p_gcash, 0), 2),
          nullif(btrim(p_note), ''))
  returning * into v_row;
  return v_row;
end;
$$;

create function core.turn_over_collection(p_id uuid, p_cash numeric, p_gcash numeric, p_note text default null)
returns core.driver_collections
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_dc  core.driver_collections;
  v_loc core.inventory_locations;
  v_col core.collections;
  v_driver text;
begin
  select * into v_dc from core.driver_collections where id = p_id for update;
  if not found then
    raise exception 'Collection not found';
  end if;
  select * into v_loc from core.inventory_locations where id = v_dc.location_id;
  if v_me is null or not hr.has_permission('remittance.record', v_loc.branch_id) then
    raise exception 'You are not allowed to take money in for %', v_loc.name using errcode = '42501';
  end if;
  if v_me = v_dc.driver_id then
    raise exception 'A driver can''t confirm their own hand-over' using errcode = '42501';
  end if;
  if v_dc.turned_over_at is not null then
    raise exception '% was already handed over', v_dc.ref_no;
  end if;
  if coalesce(p_cash, -1) < 0 or coalesce(p_gcash, -1) < 0 then
    raise exception 'Enter the cash and GCash handed over (0 if none)';
  end if;
  if p_cash > v_dc.cash or p_gcash > v_dc.gcash then
    raise exception 'More than the driver collected: record the extra separately';
  end if;
  if (p_cash < v_dc.cash or p_gcash < v_dc.gcash) and nullif(btrim(p_note), '') is null then
    raise exception 'The driver handed over less than collected: say what happened';
  end if;

  select full_name into v_driver from hr.v_staff_names where id = v_dc.driver_id;
  -- The outlet paid what the driver collected; that settles the report.
  insert into core.collections (report_id, location_id, received_on, cash, gcash, note, received_by)
  values (v_dc.report_id, v_dc.location_id, v_dc.collected_on, v_dc.cash, v_dc.gcash,
          'Collected by ' || coalesce(v_driver, 'the driver') || ' (' || v_dc.ref_no || ')', v_me)
  returning * into v_col;
  update core.driver_collections
  set turned_over_at = clock_timestamp(), turned_over_by = v_me, turned_cash = round(p_cash, 2), turned_gcash = round(p_gcash, 2),
      turnover_note = nullif(btrim(p_note), ''), collection_id = v_col.id
  where id = p_id returning * into v_dc;
  return v_dc;
end;
$$;

create view core.v_driver_collections with (security_invoker = true) as
select d.id, d.ref_no, d.collected_on, d.created_at, d.driver_id, dn.full_name as driver_name,
       d.report_id, r.ref_no as report_ref, r.report_date, d.location_id, l.name as location_name, l.branch_id,
       d.cash, d.gcash, d.cash + d.gcash as collected, d.note,
       d.turned_over_at, tn.full_name as turned_over_by, d.turned_cash, d.turned_gcash,
       case when d.turned_over_at is null then null else d.cash + d.gcash - d.turned_cash - d.turned_gcash end as driver_short,
       d.turnover_note
from core.driver_collections d
left join core.vendor_reports r on r.id = d.report_id   -- left: a driver can't read reports, but sees their own pickups
join core.inventory_locations l on l.id = d.location_id
left join hr.v_staff_names dn on dn.id = d.driver_id
left join hr.v_staff_names tn on tn.id = d.turned_over_by;

alter table core.driver_collections enable row level security;
create policy driver_collections_read on core.driver_collections for select to authenticated
  using (driver_id = (select hr.current_employee_id())
         or location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]));
revoke all on core.driver_collections, core.v_driver_collections from anon, authenticated;
grant select on core.driver_collections, core.v_driver_collections to authenticated;
grant all on core.driver_collections, core.v_driver_collections to service_role;
grant usage on sequence core.driver_collection_ref_seq to service_role;

-- The driver's phone: today's and upcoming deliveries, outlets that still owe, and today's pickups.
create function core.driver_day()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when not core.holds_anywhere('logistics.collect') then jsonb_build_object('is_driver', false) else jsonb_build_object(
    'is_driver', true,
    'deliveries', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'ref_no', d.ref_no, 'planned_on', d.planned_on, 'status', d.status,
                                          'from_name', f.name, 'to_name', t.name, 'plate_no', v.plate_no,
                                          'lines', (select jsonb_agg(jsonb_build_object('product_name', p.name, 'qty', dl.qty) order by p.name)
                                                    from core.dispatch_lines dl join core.products p on p.id = dl.product_id where dl.dispatch_id = d.id))
                       order by d.planned_on, d.ref_no)
      from core.dispatches d
      join core.inventory_locations f on f.id = d.from_location_id
      join core.inventory_locations t on t.id = d.to_location_id
      left join core.vehicles v on v.id = d.vehicle_id
      where d.driver_id = hr.current_employee_id()
        and (d.status in ('assigned', 'dispatched') or (d.status = 'received' and d.received_at >= core.manila_now()::date))
    ), '[]'),
    'open_reports', coalesce((
      select jsonb_agg(jsonb_build_object('report_id', x.id, 'ref_no', x.ref_no, 'report_date', x.report_date,
                                          'location_name', x.location_name, 'open', x.open) order by x.report_date desc, x.location_name)
      from (
        select r.id, r.ref_no, r.report_date, l.name as location_name, core.report_open_balance(r.id) as open
        from core.vendor_reports r join core.inventory_locations l on l.id = r.location_id
        where r.report_date >= (core.manila_now())::date - 14
      ) x where x.open > 0
    ), '[]'),
    'collections', coalesce((
      select jsonb_agg(jsonb_build_object('ref_no', d.ref_no, 'location_name', l.name, 'cash', d.cash, 'gcash', d.gcash,
                                          'turned_over', d.turned_over_at is not null) order by d.created_at desc)
      from core.driver_collections d join core.inventory_locations l on l.id = d.location_id
      where d.driver_id = hr.current_employee_id() and (d.turned_over_at is null or d.collected_on = (core.manila_now())::date)
    ), '[]')
  ) end
$$;

-- v_dispatches gains the vehicle and receiving (new columns at the end).
create or replace view core.v_dispatches with (security_invoker = true) as
select d.id, d.ref_no, d.planned_on, d.status, d.note, d.created_at, d.dispatched_at, d.cancel_reason,
       d.from_location_id, f.name as from_name, d.to_location_id, t.name as to_name, t.kind as to_kind,
       d.driver_id, dr.full_name as driver_name,
       (select jsonb_agg(jsonb_build_object('product_id', dl.product_id, 'product_name', p.name, 'qty', dl.qty, 'received', dl.received) order by p.name)
        from core.dispatch_lines dl join core.products p on p.id = dl.product_id where dl.dispatch_id = d.id) as lines,
       (select sum(dl.qty) from core.dispatch_lines dl where dl.dispatch_id = d.id)::integer as units,
       n.full_name as assigned_by,
       d.vehicle_id, v.plate_no, d.received_at, rb.full_name as received_by, d.receive_note,
       (select sum(dl.qty - dl.received) from core.dispatch_lines dl where dl.dispatch_id = d.id and dl.received is not null)::integer as short,
       core.can_receive_at(d.to_location_id) and d.driver_id is distinct from hr.current_employee_id() as can_receive
from core.dispatches d
join core.inventory_locations f on f.id = d.from_location_id
join core.inventory_locations t on t.id = d.to_location_id
left join core.vehicles v on v.id = d.vehicle_id
left join hr.v_staff_names dr on dr.id = d.driver_id
left join hr.v_staff_names n on n.id = d.created_by
left join hr.v_staff_names rb on rb.id = d.received_by;

-- record_stock must not post deliveries by hand.
do $$
declare v_src text;
begin
  select pg_get_functiondef('core.record_stock(core.movement_kind, uuid, date, jsonb, text, uuid)'::regprocedure) into v_src;
  v_src := replace(v_src, $q$'cooking', 'dispatch')$q$, $q$'cooking', 'dispatch', 'delivery')$q$);
  if v_src not like '%''dispatch'', ''delivery'')%' then
    raise exception 'record_stock guard not found';
  end if;
  execute v_src;
end $$;

revoke all on function core.assign_delivery(uuid, uuid, uuid, date, jsonb, text, uuid), core.can_receive_at(uuid),
                       core.receive_delivery(uuid, jsonb, text), core.report_open_balance(uuid),
                       core.record_driver_collection(uuid, numeric, numeric, text), core.turn_over_collection(uuid, numeric, numeric, text),
                       core.driver_day() from public, anon;
grant execute on function core.assign_delivery(uuid, uuid, uuid, date, jsonb, text, uuid), core.can_receive_at(uuid),
                          core.receive_delivery(uuid, jsonb, text), core.record_driver_collection(uuid, numeric, numeric, text),
                          core.turn_over_collection(uuid, numeric, numeric, text), core.driver_day() to authenticated, service_role;
grant execute on function core.report_open_balance(uuid) to service_role;
