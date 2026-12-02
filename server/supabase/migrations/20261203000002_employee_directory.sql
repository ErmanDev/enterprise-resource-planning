-- =====================================================================
-- Read models for the Employees screens (list, profile, roles, requests).
-- security_invoker => each viewer only sees rows their RLS allows.
-- =====================================================================

-- Directory: one row per employee with names resolved and active roles.
create view hr.v_employee_directory with (security_invoker = true) as
select e.id,
       e.ref_no,
       e.first_name,
       e.middle_name,
       e.last_name,
       e.suffix,
       e.nickname,
       e.first_name || ' ' || e.last_name                as full_name,
       e.mobile,
       e.email,
       e.photo_path,
       e.position_title,
       e.employment_type,
       e.status,
       e.date_hired,
       e.date_separated,
       e.separation_reason,
       e.business_unit_id,
       e.branch_id,
       coalesce(b.name, 'Head office')                   as branch_name,
       e.department_id,
       d.name                                            as department_name,
       e.supervisor_id,
       s.first_name || ' ' || s.last_name                as supervisor_name,
       (e.auth_user_id is not null)                      as has_login,
       e.privacy_consent_version,
       e.privacy_consent_at,
       e.approved_at,
       e.created_at,
       coalesce(r.roles, '{}')                           as roles
from hr.employees e
left join core.branches b    on b.id = e.branch_id
left join core.departments d on d.id = e.department_id
left join hr.employees s     on s.id = e.supervisor_id
left join lateral (
  select array_agg(ro.name || coalesce(' @ ' || rb.name, '') order by ro.name) as roles
  from hr.employee_roles er
  join hr.roles ro          on ro.id = er.role_id
  left join core.branches rb on rb.id = er.branch_id
  where er.employee_id = e.id
    and er.revoked_at is null
) r on true;

-- Role assignments with names (active and past), for the Roles tab.
create view hr.v_role_assignments with (security_invoker = true) as
select er.id,
       er.employee_id,
       er.role_id,
       ro.name                                   as role_name,
       ro.tier                                   as role_tier,
       er.branch_id,
       rb.name                                   as branch_name,
       er.granted_at,
       g.first_name || ' ' || g.last_name        as granted_by_name,
       er.revoked_at,
       v.first_name || ' ' || v.last_name        as revoked_by_name
from hr.employee_roles er
join hr.roles ro           on ro.id = er.role_id
left join core.branches rb on rb.id = er.branch_id
left join hr.employees g   on g.id = er.granted_by
left join hr.employees v   on v.id = er.revoked_by;

-- All requests (any status) with requester / decider names.
create view hr.v_requests with (security_invoker = true) as
select cr.id,
       cr.ref_no,
       cr.employee_id,
       cr.request_type,
       cr.payload,
       cr.reason,
       cr.status,
       cr.requested_at,
       cr.decided_at,
       cr.decision_note,
       cr.requested_by,
       rq.first_name || ' ' || rq.last_name      as requested_by_name,
       dc.first_name || ' ' || dc.last_name      as decided_by_name
from hr.change_requests cr
left join hr.employees rq on rq.id = cr.requested_by
left join hr.employees dc on dc.id = cr.decided_by;

grant select on hr.v_employee_directory, hr.v_role_assignments, hr.v_requests to authenticated;
grant all    on hr.v_employee_directory, hr.v_role_assignments, hr.v_requests to service_role;
