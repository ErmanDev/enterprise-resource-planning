-- =====================================================================
-- Branches & setup screen: overviews with staff counts, and a guard so
-- the CEO role can never lose its permissions by accident.
-- =====================================================================

-- Branches with how many people work there (counts follow the viewer's RLS).
create view core.v_branch_overview with (security_invoker = true) as
select b.id,
       b.ref_no,
       b.business_unit_id,
       b.name,
       b.town,
       b.province,
       b.address,
       b.is_active,
       b.created_at,
       (select count(*) from hr.employees e where e.branch_id = b.id and e.status = 'active')::int  as active_staff,
       (select count(*) from hr.employees e where e.branch_id = b.id and e.status = 'pending')::int as pending_staff
from core.branches b;

create view core.v_department_overview with (security_invoker = true) as
select d.id,
       d.business_unit_id,
       d.code,
       d.name,
       d.is_active,
       (select count(*) from hr.employees e where e.department_id = d.id and e.status = 'active')::int as active_staff
from core.departments d;

-- Roles with how many people currently hold each one.
create view hr.v_role_overview with (security_invoker = true) as
select r.id,
       r.code,
       r.name,
       r.tier,
       r.description,
       r.is_active,
       (select count(distinct er.employee_id)
          from hr.employee_roles er
          join hr.employees e on e.id = er.employee_id and e.status = 'active'
         where er.role_id = r.id and er.revoked_at is null)::int as holders,
       (select count(*) from hr.role_permissions rp where rp.role_id = r.id)::int as permission_count
from hr.roles r;

-- Supports the holders count: active assignments by role.
create index employee_roles_active_role_idx on hr.employee_roles (role_id) where revoked_at is null;

-- The CEO role is the root of all approvals: its permissions and active
-- flag can only change through a migration, never from the app.
-- SECURITY INVOKER on purpose: current_user must be the caller's role
-- ('authenticated' for app users). Under SECURITY DEFINER it would be the
-- owner, and the guard would let everyone through.
create function hr.protect_ceo_role()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_role_id uuid;
begin
  -- Migrations and the service role (not app users) may still change it.
  if current_user not in ('authenticated', 'anon') then
    return coalesce(new, old);
  end if;

  if tg_table_name = 'roles' then
    -- Renaming or describing the CEO role is fine; switching it off is not.
    if old.code = 'ceo' and new.is_active is distinct from old.is_active then
      raise exception 'The CEO role is protected and cannot be switched off from the app';
    end if;
    return new;
  end if;

  -- role_permissions
  if tg_op = 'DELETE' then
    v_role_id := old.role_id;
  else
    v_role_id := new.role_id;
  end if;
  if exists (select 1 from hr.roles where id = v_role_id and code = 'ceo') then
    raise exception 'The CEO role''s permissions are protected and cannot be changed from the app';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger role_permissions_protect_ceo
  before insert or delete on hr.role_permissions
  for each row execute function hr.protect_ceo_role();

create trigger roles_protect_ceo
  before update on hr.roles
  for each row execute function hr.protect_ceo_role();

grant select on core.v_branch_overview, core.v_department_overview, hr.v_role_overview to authenticated;
grant all    on core.v_branch_overview, core.v_department_overview, hr.v_role_overview to service_role;
