-- =====================================================================
-- Vendor and kiosk records (sprint plan M5, Sprint 10).
--
-- A vendor or kiosk is an inventory location (kind 'vendor' or 'kiosk').
-- This adds what the head of vendors keeps about them: where they sell,
-- and who staffs each kiosk. Stock is issued to them with a transfer, and
-- each vendor and kiosk attendant can now see the stock they carry.
-- =====================================================================

alter table core.inventory_locations
  add column area         text,                                  -- where they sell: route, market, stall
  add column attendant_id uuid references hr.employees (id),     -- the kiosk attendant on duty
  add constraint inventory_locations_attendant_kiosk check (attendant_id is null or kind = 'kiosk');
create index inventory_locations_attendant_idx on core.inventory_locations (attendant_id);

-- Vendor rules on insert (unchanged); the kiosk attendant on insert or change
-- must be active, hold the kiosk attendant role, and work in the kiosk's branch.
create or replace function core.check_inventory_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.kind = 'vendor' and new.employee_id is not null and not exists (
    select 1
    from hr.employees e
    join hr.employee_roles er on er.employee_id = e.id and er.revoked_at is null
    join hr.roles r on r.id = er.role_id and r.code = 'vendor'
    where e.id = new.employee_id and e.status = 'active'
  ) then
    raise exception 'Pick an active employee who has the Vendor role';
  end if;
  if new.attendant_id is not null and (tg_op = 'INSERT' or new.attendant_id is distinct from old.attendant_id) and not exists (
    select 1
    from hr.employees e
    join hr.employee_roles er on er.employee_id = e.id and er.revoked_at is null
    join hr.roles r on r.id = er.role_id and r.code = 'kiosk_attendant'
    where e.id = new.attendant_id and e.status = 'active' and er.branch_id = new.branch_id
  ) then
    raise exception 'Pick an active kiosk attendant from this kiosk''s branch';
  end if;
  if new.branch_id is not null and tg_op = 'INSERT'
     and not exists (select 1 from core.branches where id = new.branch_id and is_active) then
    raise exception 'Branch not found or no longer active';
  end if;
  return new;
end;
$$;
create trigger inventory_locations_check_attendant before update of attendant_id on core.inventory_locations
  for each row execute function core.check_inventory_location();

insert into hr.permissions (code, description) values
  ('vendor.manage', 'Keep vendor and kiosk records: selling area and kiosk attendant (company-wide, or in an assigned branch)');

insert into hr.role_permissions (role_id, permission_code)
select r.id, 'vendor.manage'
from hr.roles r
where r.code in ('ceo', 'coo', 'head_of_vendors', 'branch_manager');

-- ---------------------------------------------------------------------
-- Update a vendor's or kiosk's record. Separate from location editing so
-- the head of vendors doesn't need to manage every stock location.
-- ---------------------------------------------------------------------
create function core.update_outlet(p_location_id uuid, p_area text, p_attendant_id uuid default null)
returns core.inventory_locations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loc core.inventory_locations;
begin
  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active or v_loc.kind not in ('vendor', 'kiosk') then
    raise exception 'Vendor or kiosk not found or closed' using errcode = 'P0002';
  end if;
  if not hr.has_permission('vendor.manage', v_loc.branch_id) then
    raise exception 'You are not allowed to change %', v_loc.name using errcode = '42501';
  end if;
  if p_attendant_id is not null and v_loc.kind <> 'kiosk' then
    raise exception 'Only kiosks have an attendant';
  end if;

  update core.inventory_locations
  set area = nullif(btrim(p_area), ''), attendant_id = p_attendant_id
  where id = p_location_id
  returning * into v_loc;
  return v_loc;
end;
$$;

-- Vendors and kiosk attendants see the stock they carry, without any other stock access.
create or replace function core.permitted_location_ids(p_permission text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(l.id), '{}')
  from core.inventory_locations l
  where hr.has_permission(p_permission)
     or l.branch_id = any (hr.permitted_branch_ids(p_permission))
     or (p_permission = 'stock.view'
         and (l.employee_id = hr.current_employee_id() or l.attendant_id = hr.current_employee_id()))
$$;

-- Locations, now with the selling area and kiosk attendant (new columns last).
create or replace view core.v_inventory_locations with (security_invoker = true) as
select l.id, l.ref_no, l.name, l.kind, l.branch_id, l.employee_id, l.is_active, l.created_at,
       coalesce(b.name, 'Central') as branch_name,
       s.full_name                 as vendor_name,
       l.area, l.attendant_id,
       a.full_name                 as attendant_name
from core.inventory_locations l
left join core.branches b on b.id = l.branch_id
left join hr.v_staff_names s on s.id = l.employee_id
left join hr.v_staff_names a on a.id = l.attendant_id;

-- Who can be put on a kiosk. Rows follow the viewer's own access to employees.
create view core.v_kiosk_attendants with (security_invoker = true) as
select distinct e.id, e.first_name || ' ' || e.last_name as full_name, er.branch_id
from hr.employees e
join hr.employee_roles er on er.employee_id = e.id and er.revoked_at is null
join hr.roles r on r.id = er.role_id and r.code = 'kiosk_attendant'
where e.status = 'active' and er.branch_id is not null;

revoke all on core.v_kiosk_attendants from anon, authenticated;
grant select on core.v_kiosk_attendants to authenticated;
grant all on core.v_kiosk_attendants to service_role;

revoke all on function core.update_outlet(uuid, text, uuid) from public, anon;
grant execute on function core.update_outlet(uuid, text, uuid) to authenticated, service_role;
