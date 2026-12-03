-- =====================================================================
-- Attendance (concept paper: Module 15; CEO dashboard "attendance").
-- Staff clock in and out (server time, Asia/Manila); lateness comes from
-- the branch's shift start + grace period. Managers record absences,
-- leave and days off, and correct mistakes. One row per person per day.
-- Evening shifts that run past midnight close the shift they started.
-- =====================================================================

-- Branch shift settings (null shift_start = lateness not tracked)
alter table core.branches
  add column shift_start   time,
  add column grace_minutes int not null default 15 check (grace_minutes between 0 and 240);
grant update (shift_start, grace_minutes) on core.branches to authenticated;
grant insert (shift_start, grace_minutes) on core.branches to authenticated;

-- Overview keeps its columns; the shift settings are added at the end.
create or replace view core.v_branch_overview with (security_invoker = true) as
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
       (select count(*) from hr.employees e where e.branch_id = b.id and e.status = 'pending')::int as pending_staff,
       b.shift_start,
       b.grace_minutes
from core.branches b;

create type hr.attendance_status as enum ('present', 'late', 'half_day', 'absent', 'on_leave', 'day_off');

create table hr.attendance (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references hr.employees (id),
  work_date   date not null,
  branch_id   uuid references core.branches (id),   -- where they worked that day (snapshot)
  status      hr.attendance_status not null,
  time_in     timestamptz,
  time_out    timestamptz,
  source      text not null default 'self' check (source in ('self', 'manager')),
  note        text,
  created_at  timestamptz not null default now(),
  created_by  uuid references hr.employees (id),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references hr.employees (id),
  constraint attendance_one_per_day unique (employee_id, work_date),
  constraint attendance_out_after_in check (time_out is null or time_in is null or time_out > time_in),
  constraint attendance_times_match_status
    check (status in ('present', 'late', 'half_day') or (time_in is null and time_out is null))
);
create index attendance_date_branch_idx on hr.attendance (work_date, branch_id);
create index attendance_employee_idx    on hr.attendance (employee_id, work_date desc);
create index attendance_open_idx        on hr.attendance (employee_id) where time_in is not null and time_out is null;
create index attendance_branch_idx      on hr.attendance (branch_id);
create index attendance_created_by_idx  on hr.attendance (created_by);
create index attendance_updated_by_idx  on hr.attendance (updated_by);

create trigger attendance_stamp before insert or update on hr.attendance for each row execute function core.stamp();
create trigger attendance_audit after insert or update or delete on hr.attendance for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('attendance.manage', 'Record absences, leave and days off, and correct attendance (company-wide or for assigned branch)');

insert into hr.role_permissions (role_id, permission_code)
select r.id, 'attendance.manage'
from hr.roles r
where r.code in ('ceo', 'coo', 'hr_officer', 'branch_manager', 'head_of_vendors',
                 'production_supervisor', 'warehouse_supervisor');

-- Manila "now" helpers
create function core.manila_now() returns timestamp language sql stable set search_path = '' as $$
  select now() at time zone 'Asia/Manila'
$$;

-- ---------------------------------------------------------------------
-- Clock in: server time; late if after shift start + grace.
-- ---------------------------------------------------------------------
create function hr.clock_in(p_note text default null)
returns hr.attendance
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := hr.current_employee_id();
  v_emp    hr.employees;
  v_branch core.branches;
  v_local  timestamp := core.manila_now();
  v_status hr.attendance_status := 'present';
  v_row    hr.attendance;
begin
  if v_me is null then
    raise exception 'Only active employees can clock in' using errcode = '42501';
  end if;
  if exists (select 1 from hr.attendance
             where employee_id = v_me and time_in is not null and time_out is null
               and time_in > now() - interval '18 hours') then
    raise exception 'You are already clocked in. Clock out first.';
  end if;
  if exists (select 1 from hr.attendance where employee_id = v_me and work_date = v_local::date) then
    raise exception 'Today''s attendance is already recorded. Ask your manager if it needs correcting.';
  end if;

  select * into v_emp from hr.employees where id = v_me;
  select * into v_branch from core.branches where id = v_emp.branch_id;
  if v_branch.shift_start is not null
     and v_local::time > v_branch.shift_start + make_interval(mins => v_branch.grace_minutes) then
    v_status := 'late';
  end if;

  insert into hr.attendance (employee_id, work_date, branch_id, status, time_in, source, note)
  values (v_me, v_local::date, v_emp.branch_id, v_status, clock_timestamp(), 'self', nullif(btrim(p_note), ''))
  returning * into v_row;
  return v_row;
end;
$$;

-- Clock out: closes the open shift (even one started before midnight).
create function hr.clock_out(p_note text default null)
returns hr.attendance
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row hr.attendance;
begin
  if v_me is null then
    raise exception 'Only active employees can clock out' using errcode = '42501';
  end if;
  update hr.attendance
     set time_out = clock_timestamp(),   -- the actual moment, not the transaction start
         note = coalesce(nullif(btrim(p_note), ''), note)
   where id = (select id from hr.attendance
                where employee_id = v_me and time_in is not null and time_out is null
                  and time_in > now() - interval '18 hours'
                order by time_in desc limit 1)
  returning * into v_row;
  if v_row.id is null then
    raise exception 'You are not clocked in.';
  end if;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Managers: record or correct a day for someone in their scope.
-- ---------------------------------------------------------------------
create function hr.record_attendance(
  p_employee_id uuid,
  p_work_date   date,
  p_status      hr.attendance_status,
  p_time_in     timestamptz default null,
  p_time_out    timestamptz default null,
  p_note        text default null
)
returns hr.attendance
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_emp hr.employees;
  v_row hr.attendance;
begin
  if v_me is null then
    raise exception 'Only active employees can record attendance' using errcode = '42501';
  end if;
  select * into v_emp from hr.employees where id = p_employee_id;
  if not found then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  if not hr.has_permission('attendance.manage', v_emp.branch_id) then
    raise exception 'You are not allowed to record attendance for this employee' using errcode = '42501';
  end if;
  if p_employee_id = v_me then
    raise exception 'Ask another manager to correct your own attendance';
  end if;
  if p_work_date > (core.manila_now())::date then
    raise exception 'Attendance can''t be recorded for a future date';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Add a short note (e.g. "sick leave, called in at 7 AM")';
  end if;
  if p_status in ('absent', 'on_leave', 'day_off') then
    p_time_in := null;
    p_time_out := null;
  end if;

  insert into hr.attendance (employee_id, work_date, branch_id, status, time_in, time_out, source, note)
  values (p_employee_id, p_work_date, v_emp.branch_id, p_status, p_time_in, p_time_out, 'manager', btrim(p_note))
  on conflict (employee_id, work_date) do update
     set status = excluded.status,
         time_in = excluded.time_in,
         time_out = excluded.time_out,
         source = 'manager',
         note = excluded.note
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Read models (security_invoker: RLS decides; names from the directory)
-- ---------------------------------------------------------------------
create view hr.v_attendance with (security_invoker = true) as
select a.id,
       a.employee_id,
       e.full_name                      as employee_name,
       e.position_title,
       a.work_date,
       a.branch_id,
       coalesce(b.name, 'Head office')  as branch_name,
       a.status,
       a.time_in,
       a.time_out,
       round(extract(epoch from (a.time_out - a.time_in)) / 3600.0, 2) as hours,
       a.source,
       a.note,
       u.full_name                      as recorded_by_name,
       a.updated_at
from hr.attendance a
left join hr.v_staff_names e on e.id = a.employee_id
left join core.branches b    on b.id = a.branch_id
left join hr.v_staff_names u on u.id = a.updated_by;

-- Today's board: every active employee the viewer can see, with today's record if any.
create view hr.v_attendance_today with (security_invoker = true) as
select e.id                               as employee_id,
       e.first_name || ' ' || e.last_name as employee_name,
       e.position_title,
       e.branch_id,
       coalesce(b.name, 'Head office')    as branch_name,
       a.id                               as attendance_id,
       coalesce(a.status::text, 'not_in') as status,
       a.time_in,
       a.time_out,
       a.source,
       a.note
from hr.employees e
left join core.branches b on b.id = e.branch_id
left join hr.attendance a on a.employee_id = e.id and a.work_date = (now() at time zone 'Asia/Manila')::date
where e.status = 'active';

-- Per-person totals for a date range (security invoker: same RLS as the rows).
create function hr.attendance_summary(p_from date, p_to date)
returns table (
  employee_id   uuid,
  employee_name text,
  branch_name   text,
  present       int,
  late          int,
  half_day      int,
  absent        int,
  on_leave      int,
  day_off       int,
  hours         numeric
)
language sql
stable
set search_path = ''
as $$
  select a.employee_id,
         max(a.employee_name),
         max(a.branch_name),
         count(*) filter (where a.status = 'present')::int,
         count(*) filter (where a.status = 'late')::int,
         count(*) filter (where a.status = 'half_day')::int,
         count(*) filter (where a.status = 'absent')::int,
         count(*) filter (where a.status = 'on_leave')::int,
         count(*) filter (where a.status = 'day_off')::int,
         coalesce(sum(a.hours), 0)
  from hr.v_attendance a
  where a.work_date between p_from and p_to
  group by a.employee_id
  order by max(a.employee_name)
$$;

-- ---------------------------------------------------------------------
-- RLS and grants: rows change only through the functions above.
-- ---------------------------------------------------------------------
alter table hr.attendance enable row level security;

create policy attendance_read on hr.attendance for select to authenticated
  using (
    employee_id = (select hr.current_employee_id())
    or (select hr.has_permission('attendance.manage'))
    or branch_id = any ((select hr.permitted_branch_ids('attendance.manage'))::uuid[])
  );

revoke all on hr.attendance from anon, authenticated;
grant select on hr.attendance, hr.v_attendance, hr.v_attendance_today to authenticated;

revoke all on function hr.clock_in(text), hr.clock_out(text),
  hr.record_attendance(uuid, date, hr.attendance_status, timestamptz, timestamptz, text),
  hr.attendance_summary(date, date), core.manila_now() from public, anon;
grant execute on function hr.clock_in(text), hr.clock_out(text),
  hr.record_attendance(uuid, date, hr.attendance_status, timestamptz, timestamptz, text),
  hr.attendance_summary(date, date), core.manila_now() to authenticated, service_role;

grant all on hr.attendance, hr.v_attendance, hr.v_attendance_today to service_role;
