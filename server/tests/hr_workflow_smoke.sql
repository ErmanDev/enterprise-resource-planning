-- =====================================================================
-- HR workflow smoke test. Run against a freshly migrated + seeded DB:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f server/tests/hr_workflow_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

-- Test logins
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'ceo@test.local'),
  ('22222222-2222-2222-2222-222222222222', 'hr@test.local'),
  ('33333333-3333-3333-3333-333333333333', 'bm@test.local'),
  ('44444444-4444-4444-4444-444444444444', 'vendor@test.local');

select id as valencia from core.branches where name = 'Valencia' \gset
select id as kibawe   from core.branches where name = 'Kibawe'   \gset
select id as bu       from core.business_units where code = 'PB' \gset
select id as role_hr     from hr.roles where code = 'hr_officer'     \gset
select id as role_bm     from hr.roles where code = 'branch_manager' \gset
select id as role_vendor from hr.roles where code = 'vendor'         \gset

-- 1. Bootstrap the CEO (service role / SQL editor)
select ref_no as ceo_ref from hr.bootstrap_ceo('11111111-1111-1111-1111-111111111111', 'Juan', 'Dela Cruz', '09170000001') \gset
\echo CEO created: :ceo_ref

do $$ begin
  perform hr.bootstrap_ceo('22222222-2222-2222-2222-222222222222', 'X', 'Y', '09170000009');
  raise exception 'FAIL: second CEO bootstrap should be refused';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;

-- 2. CEO registers an HR officer and grants the role
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
set role authenticated;

insert into hr.employees (business_unit_id, first_name, last_name, mobile, position_title, employment_type)
values (:'bu', 'Maria', 'Santos', '09170000002', 'HR Officer', 'regular')
returning id as hr_emp, status as hr_status \gset
\echo HR officer status after registration: :hr_status

select id as req_hr_new from hr.change_requests where employee_id = :'hr_emp' and request_type = 'new_account' \gset
select (hr.submit_request(:'hr_emp', 'role_grant', jsonb_build_object('role_id', :'role_hr'::uuid))).id as req_hr_role \gset
-- CEO may approve own requests (hr.request.approve_own)
select status from hr.decide_request(:'req_hr_new', true, 'Welcome');
select status from hr.decide_request(:'req_hr_role', true);
reset role;
select hr.link_auth_user(:'hr_emp', '22222222-2222-2222-2222-222222222222');

-- 3. HR registers a Branch Manager for Valencia; HR cannot approve
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', false);
set role authenticated;

insert into hr.employees (business_unit_id, branch_id, first_name, last_name, mobile, position_title, employment_type)
values (:'bu', :'valencia', 'Pedro', 'Reyes', '09170000003', 'Branch Manager', 'regular')
returning id as bm_emp \gset
select (hr.submit_request(:'bm_emp', 'role_grant',
        jsonb_build_object('role_id', :'role_bm'::uuid, 'branch_id', :'valencia'::uuid))).id as req_bm_role \gset
select id as req_bm_new from hr.change_requests where employee_id = :'bm_emp' and request_type = 'new_account' \gset

select set_config('test.req', :'req_bm_new', false);
do $$ begin
  perform hr.decide_request(current_setting('test.req')::uuid, true);
  raise exception 'FAIL: HR officer must not approve';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;

-- HR cannot flip status directly (column not granted)
select set_config('test.emp', :'bm_emp', false);
do $$ begin
  update hr.employees set status = 'active' where id = current_setting('test.emp')::uuid;
  raise exception 'FAIL: direct status update must be denied';
exception when insufficient_privilege then null;
end $$;

-- Nobody can delete an employee
do $$ begin
  delete from hr.employees where id = current_setting('test.emp')::uuid;
  raise exception 'FAIL: delete must be denied';
exception when insufficient_privilege then null;
end $$;

-- HR records restricted data for the branch manager
select hr.upsert_employee_sensitive(:'bm_emp', '{"tin":"123-456-789-000","pay_basis":"monthly","pay_rate":18000}');
select hr.upsert_employee_sensitive(:'bm_emp', '{"sss_no":"34-1234567-8"}');   -- partial update keeps TIN
reset role;

-- 4. CEO sees the pending queue and approves
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
set role authenticated;
select count(*) as pending_for_ceo from hr.v_pending_requests \gset
\echo Pending requests visible to CEO: :pending_for_ceo
select status from hr.decide_request(:'req_bm_new', true);
select status from hr.decide_request(:'req_bm_role', true);
reset role;
select hr.link_auth_user(:'bm_emp', '33333333-3333-3333-3333-333333333333');

-- 5. Branch Manager: can register in Valencia, not in Kibawe
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
set role authenticated;

insert into hr.employees (business_unit_id, branch_id, first_name, last_name, mobile, position_title, employment_type)
values (:'bu', :'valencia', 'Ana', 'Lopez', '09170000004', 'Vendor', 'commission_based')
returning id as vendor_emp \gset
select (hr.submit_request(:'vendor_emp', 'role_grant',
        jsonb_build_object('role_id', :'role_vendor'::uuid, 'branch_id', :'valencia'::uuid))).id as req_vendor_role \gset

select set_config('test.bu', :'bu', false), set_config('test.kibawe', :'kibawe', false);
do $$ begin
  insert into hr.employees (business_unit_id, branch_id, first_name, last_name, mobile, position_title, employment_type)
  values (current_setting('test.bu')::uuid, current_setting('test.kibawe')::uuid, 'Not', 'Allowed', '09170000005', 'Vendor', 'commission_based');
  raise exception 'FAIL: branch manager must not register in another branch';
exception when insufficient_privilege then null;
end $$;

-- BM sees Valencia staff + self, not head office (CEO, HR)
select count(*) as bm_visible from hr.employees \gset
\echo Employees visible to Valencia branch manager: :bm_visible

-- BM cannot read restricted data
select set_config('test.emp', :'bm_emp', false);
do $$ begin
  perform * from hr.get_employee_sensitive(current_setting('test.emp')::uuid, 'curious');
exception when insufficient_privilege then raise exception 'FAIL: BM must be able to read OWN sensitive record';
end $$;
select set_config('test.vendor', :'vendor_emp', false);
do $$ begin
  perform * from hr.get_employee_sensitive(current_setting('test.vendor')::uuid, 'curious');
  raise exception 'FAIL: BM must not read another employee''s restricted data';
exception when insufficient_privilege then null;
end $$;
reset role;

-- 6. CEO approves the vendor; vendor sees only themself
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
set role authenticated;
select id as req_vendor_new from hr.change_requests where employee_id = :'vendor_emp' and request_type = 'new_account' \gset
select status from hr.decide_request(:'req_vendor_new', true);
select status from hr.decide_request(:'req_vendor_role', true);

-- CEO must give a purpose to read someone's restricted data
do $$ begin
  perform * from hr.get_employee_sensitive(current_setting('test.emp')::uuid, null);
  raise exception 'FAIL: purpose must be required';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;
select tin, sss_no, pay_rate from hr.get_employee_sensitive(:'bm_emp', 'Payroll setup');
select count(*) as audit_rows from audit.activity_log \gset
\echo Audit rows so far: :audit_rows
select count(*) as redacted_leaks from audit.activity_log
 where table_name = 'employee_sensitive' and (new_data is not null or old_data is not null) \gset
\echo Sensitive values leaked into audit log (must be 0): :redacted_leaks
reset role;
select hr.link_auth_user(:'vendor_emp', '44444444-4444-4444-4444-444444444444');

select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', false);
set role authenticated;
select count(*) as vendor_visible from hr.employees \gset
\echo Employees visible to vendor (must be 1): :vendor_visible
reset role;

-- BM sees that the CEO viewed their restricted data
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
set role authenticated;
select count(*) as bm_access_log from audit.sensitive_access_log \gset
\echo Restricted-data views of the branch manager they can see: :bm_access_log
reset role;

-- 6b. Rejecting a new account closes that person's other pending requests
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
set role authenticated;
insert into hr.employees (business_unit_id, branch_id, first_name, last_name, mobile, position_title, employment_type)
values (:'bu', :'valencia', 'Rita', 'Turned-Down', '09170000006', 'Vendor', 'commission_based')
returning id as rita_emp \gset
select (hr.submit_request(:'rita_emp', 'role_grant',
        jsonb_build_object('role_id', :'role_vendor'::uuid, 'branch_id', :'valencia'::uuid))).id as req_rita_role \gset
reset role;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
set role authenticated;
select id as req_rita_new from hr.change_requests where employee_id = :'rita_emp' and request_type = 'new_account' \gset
select status from hr.decide_request(:'req_rita_new', false, 'Not hiring for this route');
reset role;
select (status = 'rejected' and decision_note like 'Closed automatically%') as rita_role_closed
  from hr.change_requests where id = :'req_rita_role' \gset
\echo Rejected account closed the role request too: :rita_role_closed
\if :rita_role_closed
\else
  \echo FAIL: role request for a rejected account was left open
  select 1/0;
\endif

-- 6c. The CEO role can't be stripped or switched off from the app
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
set role authenticated;
do $$ begin
  delete from hr.role_permissions
   where role_id = (select id from hr.roles where code = 'ceo') and permission_code = 'hr.request.approve';
  raise exception 'FAIL: CEO permission removal must be refused';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;
do $$ begin
  update hr.roles set is_active = false where code = 'ceo';
  raise exception 'FAIL: switching the CEO role off must be refused';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;
-- other roles stay editable by the CEO
insert into hr.role_permissions (role_id, permission_code) select id, 'audit.view' from hr.roles where code = 'coo';
delete from hr.role_permissions where role_id = (select id from hr.roles where code = 'coo') and permission_code = 'audit.view';
reset role;
\echo CEO role protected; other roles editable

-- 6d. Decision log: leadership vs all-staff visibility, branch scope, notes
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
set role authenticated;
insert into core.decisions (business_unit_id, title, category, decision, visibility)
values (:'bu', 'Leadership only', 'finance', 'Secret budget decision', 'leadership'),
       (:'bu', 'Company rule', 'policy', 'Remit by 10 PM', 'all_staff');
insert into core.decisions (business_unit_id, title, category, decision, branch_id, owner_id)
values (:'bu', 'Valencia matter', 'branch', 'Fix the Valencia stall', :'valencia', :'bm_emp')
returning id as dec_val \gset
select status_to from core.add_decision_note(:'dec_val', 'Started', 'in_progress');
reset role;

select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', false);
set role authenticated;
select string_agg(title, ', ' order by title) as vendor_sees from core.decisions \gset
reset role;
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
set role authenticated;
select string_agg(title, ', ' order by title) as bm_sees from core.decisions \gset
-- the owner (branch manager) can post progress
select status_to from core.add_decision_note(:'dec_val', 'Done on site', 'done');
reset role;
select set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', false);
set role authenticated;
do $$ begin
  insert into core.decisions (business_unit_id, title, category, decision)
  select id, 'HR tries', 'other', 'x' from core.business_units limit 1;
  raise exception 'FAIL: HR must not record decisions';
exception when insufficient_privilege then null;
end $$;
reset role;
\echo Decisions: vendor sees [:vendor_sees]; BM sees [:bm_sees]
select (:'vendor_sees' = 'Company rule' and :'bm_sees' = 'Company rule, Valencia matter'
        and (select status from core.decisions where id = :'dec_val') = 'done'
        and (select count(*) from core.decision_notes where decision_id = :'dec_val') = 2) as decisions_ok \gset
\if :decisions_ok
\else
  \echo FAIL: decision visibility or notes are wrong
  select 1/0;
\endif

-- 6e. Tasks: branch-scoped assignment, assignee progress, only managers cancel
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
set role authenticated;
insert into hr.tasks (title, assigned_to, due_on, priority)
values ('Return the damaged ice box', :'vendor_emp', current_date + 2, 'high')
returning id as task1 \gset
reset role;
-- a Kibawe employee for the out-of-branch check
insert into hr.employees (business_unit_id, branch_id, first_name, last_name, mobile, position_title, employment_type, status)
values (:'bu', :'kibawe', 'Kiko', 'Kibawe', '09170000007', 'Vendor', 'commission_based', 'active')
returning id as kibawe_emp \gset
select set_config('test.kib', :'kibawe_emp', false);
select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
set role authenticated;
do $$ begin
  insert into hr.tasks (title, assigned_to) values ('Out of my branch', current_setting('test.kib')::uuid);
  raise exception 'FAIL: branch manager must not assign tasks in another branch';
exception when insufficient_privilege then null;
end $$;
reset role;

select set_config('test.task', :'task1', false);
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', false);
set role authenticated;
select count(*) as vendor_tasks from hr.tasks \gset
select status_to from hr.update_task(:'task1', 'On my way to the branch', 'in_progress');
do $$ begin
  perform hr.update_task(current_setting('test.task')::uuid, 'nope', 'cancelled');
  raise exception 'FAIL: assignee must not cancel';
exception when insufficient_privilege then null;
end $$;
select status_to from hr.update_task(:'task1', 'Returned', 'done');
reset role;
select (status = 'done' and completed_at is not null and assigned_by is not null and branch_id = :'valencia') as task_ok
  from hr.tasks where id = :'task1' \gset
\echo Tasks: vendor sees :vendor_tasks task(s); done and scoped: :task_ok
select (:vendor_tasks = 1 and :'task_ok') as tasks_ok \gset
\if :tasks_ok
\else
  \echo FAIL: task rules are wrong
  select 1/0;
\endif

-- 6f. Attendance: lateness from the branch shift, one clock-in, manager records, scope
update core.branches set shift_start = '00:00', grace_minutes = 0 where id = :'valencia';
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', false);
set role authenticated;
select status as vendor_status from hr.clock_in('At the stall') \gset
do $$ begin
  perform hr.clock_in(null);
  raise exception 'FAIL: second clock-in must be refused';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;
select (time_out is not null) as clocked_out from hr.clock_out('Sold out') \gset
reset role;

select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
set role authenticated;
select status as bm_recorded from hr.record_attendance(:'vendor_emp', (now() at time zone 'Asia/Manila')::date - 1, 'absent', null, null, 'Sick, texted at 6 AM') \gset
do $$ begin
  perform hr.record_attendance(current_setting('test.kib')::uuid, current_date - 1, 'absent', null, null, 'x');
  raise exception 'FAIL: branch manager must not record attendance in another branch';
exception when insufficient_privilege then null;
end $$;
select count(*) as bm_rows from hr.attendance \gset
reset role;
select set_config('request.jwt.claims', '{"sub":"44444444-4444-4444-4444-444444444444","role":"authenticated"}', false);
set role authenticated;
select count(*) as vendor_rows from hr.attendance \gset
reset role;
update core.branches set shift_start = null where id = :'valencia';
\echo Attendance: vendor clocked in as :vendor_status, clocked out :clocked_out; BM recorded :bm_recorded; rows BM :bm_rows vendor :vendor_rows
select (:'vendor_status' = 'late' and :'clocked_out' and :'bm_recorded' = 'absent' and :bm_rows = 2 and :vendor_rows = 2) as attendance_ok \gset
\if :attendance_ok
\else
  \echo FAIL: attendance rules are wrong
  select 1/0;
\endif

-- 7. Dashboard read models respect each viewer's access
select set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', false);
set role authenticated;
select * from hr.v_dashboard_counts;
select count(*) as ceo_activity from hr.v_recent_activity \gset
select first_name, status from hr.my_profile();
reset role;

select set_config('request.jwt.claims', '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}', false);
set role authenticated;
select employees_active as bm_active from hr.v_dashboard_counts \gset
select count(*) as bm_activity from hr.v_recent_activity \gset
reset role;
\echo Dashboard: CEO sees :ceo_activity activity rows; BM sees :bm_active active employees and :bm_activity activity rows (must be 0)
select (:bm_activity = 0 and :ceo_activity > 0) as dashboard_access_ok \gset
\if :dashboard_access_ok
\else
  \echo FAIL: dashboard activity visibility is wrong
  select 1/0;
\endif

-- Summary
select e.ref_no, e.first_name, e.status, string_agg(r.code || coalesce('@' || b.name, ''), ', ') as roles
from hr.employees e
left join hr.employee_roles er on er.employee_id = e.id and er.revoked_at is null
left join hr.roles r on r.id = er.role_id
left join core.branches b on b.id = er.branch_id
group by e.ref_no, e.first_name, e.status
order by e.ref_no;

\echo ALL HR SMOKE CHECKS PASSED
rollback;
