-- =====================================================================
-- My account: each employee sees who viewed their restricted HR data
-- (RA 10173, right to be informed). The viewer's employee record is
-- usually not visible to the employee, so this returns just the name and
-- position, and only ever for the signed-in person's own data.
-- =====================================================================

create function hr.my_data_access(p_limit int default 50)
returns table (
  occurred_at     timestamptz,
  viewer_name     text,
  viewer_position text,
  purpose         text,
  was_me          boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select l.occurred_at,
         e.first_name || ' ' || e.last_name,
         e.position_title,
         l.purpose,
         l.viewer_employee_id = l.employee_id
  from audit.sensitive_access_log l
  join hr.employees e on e.id = l.viewer_employee_id
  where l.employee_id = hr.current_employee_id()   -- only my own data, never anyone else's
  order by l.occurred_at desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

revoke all on function hr.my_data_access(int) from public, anon;
grant execute on function hr.my_data_access(int) to authenticated, service_role;

-- =====================================================================
-- Staff name directory. Lists show WHO decided, approved, granted or
-- wrote something, but an employee's own RLS rarely lets them see that
-- person's record (a vendor can't read the CEO's employee row), so names
-- came back empty. This view runs with its owner's rights on purpose and
-- exposes only id, name and position, and only to active employees.
-- Nothing else about colleagues is visible through it.
-- =====================================================================
create view hr.v_staff_names as
select e.id,
       e.first_name || ' ' || e.last_name as full_name,
       e.position_title
from hr.employees e
where hr.current_employee_id() is not null
  and e.status not in ('pending', 'rejected');   -- staff only, never applicants

grant select on hr.v_staff_names to authenticated, service_role;

-- The read models below now take other people's names from the directory.
-- Rows are still filtered by each viewer's RLS (security_invoker).

create or replace view hr.v_requests with (security_invoker = true) as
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
       rq.full_name as requested_by_name,
       dc.full_name as decided_by_name
from hr.change_requests cr
left join hr.v_staff_names rq on rq.id = cr.requested_by
left join hr.v_staff_names dc on dc.id = cr.decided_by;

create or replace view hr.v_request_queue with (security_invoker = true) as
select cr.id,
       cr.ref_no,
       cr.request_type,
       cr.payload,
       cr.reason,
       cr.status,
       cr.requested_at,
       cr.decided_at,
       cr.decision_note,
       cr.requested_by,
       rq.full_name                           as requested_by_name,
       cr.decided_by,
       dc.full_name                           as decided_by_name,
       e.id                                   as employee_id,
       e.ref_no                               as employee_ref_no,
       e.first_name || ' ' || e.last_name     as employee_name,
       e.position_title,
       e.status                               as employee_status,
       e.branch_id,
       coalesce(b.name, 'Head office')        as branch_name
from hr.change_requests cr
join hr.employees e            on e.id = cr.employee_id
left join core.branches b      on b.id = e.branch_id
left join hr.v_staff_names rq  on rq.id = cr.requested_by
left join hr.v_staff_names dc  on dc.id = cr.decided_by;

create or replace view hr.v_role_assignments with (security_invoker = true) as
select er.id,
       er.employee_id,
       er.role_id,
       ro.name                                   as role_name,
       ro.tier                                   as role_tier,
       er.branch_id,
       rb.name                                   as branch_name,
       er.granted_at,
       g.full_name                               as granted_by_name,
       er.revoked_at,
       v.full_name                               as revoked_by_name
from hr.employee_roles er
join hr.roles ro             on ro.id = er.role_id
left join core.branches rb   on rb.id = er.branch_id
left join hr.v_staff_names g on g.id = er.granted_by
left join hr.v_staff_names v on v.id = er.revoked_by;

create or replace view core.v_decisions with (security_invoker = true) as
select d.id,
       d.ref_no,
       d.title,
       d.category,
       d.decision,
       d.reason,
       d.decided_on,
       d.decided_by,
       db.full_name                          as decided_by_name,
       d.branch_id,
       coalesce(b.name, 'Whole company')     as branch_name,
       d.owner_id,
       ow.full_name                          as owner_name,
       d.due_on,
       d.status,
       d.visibility,
       d.created_at,
       d.updated_at,
       (d.status in ('open', 'in_progress') and d.due_on < current_date) as overdue,
       (select count(*) from core.decision_notes n where n.decision_id = d.id)::int as note_count
from core.decisions d
left join hr.v_staff_names db on db.id = d.decided_by
left join hr.v_staff_names ow on ow.id = d.owner_id
left join core.branches b     on b.id = d.branch_id;

create or replace view core.v_decision_notes with (security_invoker = true) as
select n.id,
       n.decision_id,
       n.note,
       n.status_from,
       n.status_to,
       n.created_at,
       n.created_by,
       coalesce(e.full_name, 'System') as created_by_name
from core.decision_notes n
left join hr.v_staff_names e on e.id = n.created_by;
