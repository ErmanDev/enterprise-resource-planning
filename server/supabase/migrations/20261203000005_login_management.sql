-- =====================================================================
-- Staff logins: HR creates a login (login ID = EMP number) and resets
-- passwords. The privileged part runs in the `staff-login` Edge Function
-- with the service role; these functions decide who may ask for it and
-- record what was done.
-- =====================================================================

insert into hr.permissions (code, description) values
  ('hr.login.manage', 'Create staff logins and reset their passwords');

insert into hr.role_permissions (role_id, permission_code)
select r.id, 'hr.login.manage'
from hr.roles r
where r.code in ('ceo', 'hr_officer', 'system_admin');

-- Called by the Edge Function AS THE SIGNED-IN USER: returns the employee
-- only if that user may manage this employee's login.
create function hr.login_target(p_employee_id uuid)
returns table (
  employee_id       uuid,
  ref_no            text,
  full_name         text,
  auth_user_id      uuid,
  actor_employee_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_emp hr.employees;
begin
  if v_me is null then
    raise exception 'Only active employees can manage logins' using errcode = '42501';
  end if;
  select * into v_emp from hr.employees where id = p_employee_id;
  if not found then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  if not hr.has_permission('hr.login.manage', v_emp.branch_id) then
    raise exception 'You are not allowed to manage logins for this employee' using errcode = '42501';
  end if;
  if v_emp.status <> 'active' then
    raise exception 'Only active employees can have a login (this one is %)', v_emp.status;
  end if;
  if v_emp.id = v_me then
    raise exception 'Use "Change password" to change your own password';
  end if;
  return query select v_emp.id, v_emp.ref_no, v_emp.first_name || ' ' || v_emp.last_name, v_emp.auth_user_id, v_me;
end;
$$;

-- Called by the Edge Function with the service role after it acted.
create function hr.record_login_event(p_employee_id uuid, p_actor uuid, p_event text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into audit.activity_log
    (actor_employee_id, table_schema, table_name, record_id, action, changed_columns)
  values
    (p_actor, 'auth', 'logins', p_employee_id::text,
     case when p_event = 'created' then 'INSERT' else 'UPDATE' end,
     array[p_event]);
$$;

revoke all on function hr.login_target(uuid) from public, anon;
revoke all on function hr.record_login_event(uuid, uuid, text) from public, anon, authenticated;
grant execute on function hr.login_target(uuid) to authenticated, service_role;
grant execute on function hr.record_login_event(uuid, uuid, text) to service_role;

-- The dashboard's "waiting for a login" list needs the branch, so the
-- Create login button can apply branch-scoped permissions.
create or replace view hr.v_accounts_without_login with (security_invoker = true) as
select e.id,
       e.ref_no,
       e.first_name || ' ' || e.last_name as employee_name,
       e.position_title,
       e.mobile,
       e.email,
       e.approved_at,
       coalesce(b.name, 'Head office') as branch_name,
       e.branch_id,
       e.first_name
from hr.employees e
left join core.branches b on b.id = e.branch_id
where e.status = 'active'
  and e.auth_user_id is null;
