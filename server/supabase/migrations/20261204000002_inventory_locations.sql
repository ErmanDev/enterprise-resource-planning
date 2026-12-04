-- =====================================================================
-- Inventory locations (concept paper, Phase 1: "Establish ... inventory locations").
--
-- Every place stock can sit gets its own record: the warehouse, production and
-- cooking areas, each branch store, each kiosk, the wholesale stock, and each
-- vendor (stock a vendor carries is that vendor's responsibility). The stock
-- ledger (Phase 2) records movements between these; no quantities live here.
--
-- A location's kind, branch and vendor never change after creation, so its
-- history always belongs to the same place and person. Close it and add a new
-- one instead.
-- =====================================================================

create type core.location_kind as enum
  ('warehouse', 'production', 'cooking', 'branch_store', 'kiosk', 'vendor', 'wholesale');

create table core.inventory_locations (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text not null unique,
  name        text not null check (btrim(name) <> ''),
  kind        core.location_kind not null,
  branch_id   uuid references core.branches (id),   -- null = central (head office)
  employee_id uuid references hr.employees (id),    -- the vendor, for kind = 'vendor'
  is_active   boolean not null default true,
  created_by  uuid references hr.employees (id),
  updated_by  uuid references hr.employees (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint inventory_locations_vendor_has_person check ((kind = 'vendor') = (employee_id is not null)),
  constraint inventory_locations_branch_kinds check (kind not in ('branch_store', 'kiosk', 'vendor') or branch_id is not null)
);
create unique index inventory_locations_name_key       on core.inventory_locations (lower(btrim(name))) where is_active;  -- a closed name can be reused
create unique index inventory_locations_one_per_vendor on core.inventory_locations (employee_id) where is_active;
create index        inventory_locations_branch_idx     on core.inventory_locations (branch_id);
create index        inventory_locations_created_by_idx on core.inventory_locations (created_by);
create index        inventory_locations_updated_by_idx on core.inventory_locations (updated_by);

-- A vendor location must belong to an active employee who holds the vendor role.
-- Security definer: whoever adds the location may not be able to read roles.
create function core.check_inventory_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'vendor' and new.employee_id is not null and not exists (
    select 1
    from hr.employees e
    join hr.employee_roles er on er.employee_id = e.id and er.revoked_at is null
    join hr.roles r on r.id = er.role_id and r.code = 'vendor'
    where e.id = new.employee_id and e.status = 'active'
  ) then
    raise exception 'Pick an active employee who has the Vendor role';
  end if;
  if new.branch_id is not null and tg_op = 'INSERT'
     and not exists (select 1 from core.branches where id = new.branch_id and is_active) then
    raise exception 'Branch not found or no longer active';
  end if;
  return new;
end;
$$;

create trigger inventory_locations_check  before insert on core.inventory_locations for each row execute function core.check_inventory_location();
create trigger inventory_locations_ref_no before insert on core.inventory_locations for each row execute function core.assign_ref_no('LOC');
create trigger inventory_locations_stamp  before insert or update on core.inventory_locations for each row execute function core.stamp();
create trigger inventory_locations_audit  after insert or update or delete on core.inventory_locations for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('inventory.location.manage', 'Add, rename and close stock locations (company-wide, or in an assigned branch)');

insert into hr.role_permissions (role_id, permission_code)
select r.id, 'inventory.location.manage'
from hr.roles r
where r.code in ('ceo', 'coo', 'system_admin', 'branch_manager');

-- ---------------------------------------------------------------------
-- Read models (security_invoker: RLS decides)
-- ---------------------------------------------------------------------
create view core.v_inventory_locations with (security_invoker = true) as
select l.id, l.ref_no, l.name, l.kind, l.branch_id, l.employee_id, l.is_active, l.created_at,
       coalesce(b.name, 'Central') as branch_name,
       s.full_name                 as vendor_name
from core.inventory_locations l
left join core.branches b on b.id = l.branch_id
left join hr.v_staff_names s on s.id = l.employee_id;

-- Vendors who could get a location: active, vendor role, no open location yet.
-- Rows follow the viewer's own access to employees.
create view core.v_vendors_without_location with (security_invoker = true) as
select distinct on (e.id)
       e.id, e.first_name || ' ' || e.last_name as full_name, er.branch_id
from hr.employees e
join hr.employee_roles er on er.employee_id = e.id and er.revoked_at is null
join hr.roles r on r.id = er.role_id and r.code = 'vendor'
where e.status = 'active'
  and er.branch_id is not null
  and not exists (select 1 from core.inventory_locations l where l.employee_id = e.id and l.is_active)
order by e.id, er.granted_at;

-- ---------------------------------------------------------------------
-- RLS and grants. Everyone on staff can see locations (stock screens need
-- them); adding and editing needs the permission for that location's branch.
-- ---------------------------------------------------------------------
alter table core.inventory_locations enable row level security;

create policy inventory_locations_read on core.inventory_locations for select to authenticated
  using ((select hr.current_employee_id()) is not null);
create policy inventory_locations_add on core.inventory_locations for insert to authenticated
  with check (hr.has_permission('inventory.location.manage', branch_id));
create policy inventory_locations_edit on core.inventory_locations for update to authenticated
  using (hr.has_permission('inventory.location.manage', branch_id))
  with check (hr.has_permission('inventory.location.manage', branch_id));

revoke all on core.inventory_locations, core.v_inventory_locations, core.v_vendors_without_location from anon, authenticated;
grant select on core.inventory_locations, core.v_inventory_locations, core.v_vendors_without_location to authenticated;
grant insert (name, kind, branch_id, employee_id) on core.inventory_locations to authenticated;
grant update (name, is_active)                    on core.inventory_locations to authenticated;
grant all on core.inventory_locations, core.v_inventory_locations, core.v_vendors_without_location to service_role;

revoke all on function core.check_inventory_location() from public, anon, authenticated;
