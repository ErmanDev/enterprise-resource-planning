-- =====================================================================
-- Dashboard read models for CEO / HR / System Admin.
-- All views use security_invoker, so each user only sees rows their
-- RLS policies allow (a branch manager's counts cover their branch).
-- =====================================================================

-- "Latest activity" lists sort by time; BRIN alone can't serve ORDER BY ... LIMIT.
create index activity_log_occurred_desc_idx on audit.activity_log (occurred_at desc);

-- Headline numbers for the dashboard cards (one row).
create view hr.v_dashboard_counts with (security_invoker = true) as
select
  (select count(*) from hr.employees where status = 'active')::int                         as employees_active,
  (select count(*) from hr.employees where status = 'pending')::int                        as employees_pending,
  (select count(*) from hr.employees where status = 'suspended')::int                      as employees_suspended,
  (select count(*) from hr.change_requests where status = 'pending')::int                  as requests_pending,
  (select count(*) from hr.v_expiring_documents)::int                                      as documents_expiring,
  (select count(*) from hr.employees where status = 'active' and auth_user_id is null)::int as accounts_without_login;

-- Recent changes with the actor's name (audit.view permission required by RLS).
create view hr.v_recent_activity with (security_invoker = true) as
select a.id,
       a.occurred_at,
       a.table_name,
       a.action,
       a.record_id,
       a.changed_columns,
       a.actor_employee_id,
       coalesce(e.first_name || ' ' || e.last_name, 'System') as actor_name
from audit.activity_log a
left join hr.employees e on e.id = a.actor_employee_id;

-- Active employees who were approved but have no login yet (for admin / HR follow-up).
create view hr.v_accounts_without_login with (security_invoker = true) as
select e.id,
       e.ref_no,
       e.first_name || ' ' || e.last_name as employee_name,
       e.position_title,
       e.mobile,
       e.email,
       e.approved_at,
       coalesce(b.name, 'Head office') as branch_name
from hr.employees e
left join core.branches b on b.id = e.branch_id
where e.status = 'active'
  and e.auth_user_id is null;

-- Signed-in user's own profile (any status), so the app can explain
-- "pending approval" instead of showing an empty screen.
create function hr.my_profile()
returns table (
  employee_id    uuid,
  ref_no         text,
  first_name     text,
  last_name      text,
  position_title text,
  status         hr.employee_status,
  branch_id      uuid,
  branch_name    text
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.ref_no, e.first_name, e.last_name, e.position_title, e.status,
         e.branch_id, b.name
  from hr.employees e
  left join core.branches b on b.id = e.branch_id
  where e.auth_user_id = auth.uid()
$$;

revoke all on function hr.my_profile() from public, anon;

grant select on hr.v_dashboard_counts, hr.v_recent_activity, hr.v_accounts_without_login to authenticated;
grant execute on function hr.my_profile() to authenticated;
grant all on hr.v_dashboard_counts, hr.v_recent_activity, hr.v_accounts_without_login to service_role;
grant execute on function hr.my_profile() to service_role;
