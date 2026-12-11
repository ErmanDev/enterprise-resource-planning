-- =====================================================================
-- Offline saving and automatic sync.
--
-- The apps keep every change in an outbox on the device and send it through
-- core.run_once() as soon as there is a connection. Each change carries an id
-- made on the device, so a change sent twice (connection dropped before the
-- answer came back, two sync runs at once) is applied once: the second time
-- the stored result is returned instead.
--
-- Clock in/out made offline keep the time the person tapped (the phone's
-- clock) and are flagged, so managers can see them.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Changes already applied, by the id the device gave them.
-- ---------------------------------------------------------------------
create table core.client_ops (
  op_id      uuid primary key,
  user_id    uuid not null default auth.uid(),
  fn         text not null,
  result     jsonb,
  created_at timestamptz not null default now()
);
comment on table core.client_ops is
  'One row per change sent from a device through core.run_once(): makes resending safe. Own rows only.';
create index client_ops_user_idx on core.client_ops (user_id, created_at desc);

alter table core.client_ops enable row level security;
create policy client_ops_own on core.client_ops for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on core.client_ops from anon, authenticated;
grant select, insert, update (result) on core.client_ops to authenticated;   -- run_once runs as the caller
grant all on core.client_ops to service_role;

-- ---------------------------------------------------------------------
-- Run one allowed action once per op id, as the caller (their own
-- permissions and RLS apply, exactly as if they had called it directly).
--
--   p_fn   'schema.function', from the list below
--   p_args the function's named arguments, as JSON ({"p_note": "..."});
--          arguments left out take their default
--
-- Returns {"duplicate": bool, "result": <what the function returned>}.
-- If the action fails, nothing is recorded and it can be sent again.
-- ---------------------------------------------------------------------
create function core.run_once(p_op_id uuid, p_fn text, p_args jsonb default '{}')
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  -- Day-to-day work that may be done without a connection. Approvals, setup,
  -- prices, roles and logins stay online-only.
  c_allowed constant text[] := array[
    'core.acknowledge_announcement', 'core.mark_conversation_read', 'core.send_message',
    'core.start_conversation', 'core.submit_concern', 'core.reply_to_concern',
    'core.report_equipment_problem',
    'core.record_sale', 'core.record_return', 'core.submit_vendor_report',
    'core.record_driver_collection', 'core.submit_branch_report',
    'core.record_stock', 'core.record_count', 'core.receive_delivery',
    'core.record_collection', 'core.turn_over_collection', 'core.submit_expense',
    'hr.clock_in', 'hr.clock_out', 'hr.record_attendance', 'hr.update_task'
  ];
  v_schema text := split_part(p_fn, '.', 1);
  v_name   text := split_part(p_fn, '.', 2);
  v_args   jsonb := coalesce(p_args, '{}');
  v_prev   core.client_ops;
  v_proc   record;
  v_found  boolean := false;
  v_parts  text[] := '{}';
  v_arg    text;
  v_type   oid;
  v_call   text;
  v_result jsonb;
begin
  if p_op_id is null then
    raise exception 'p_op_id is required';
  end if;
  if not (p_fn = any (c_allowed)) then
    raise exception 'This action can''t be saved offline: %', p_fn using errcode = '42501';
  end if;
  if jsonb_typeof(v_args) <> 'object' then
    raise exception 'p_args must be a JSON object';
  end if;

  select * into v_prev from core.client_ops where op_id = p_op_id;
  if found then
    return jsonb_build_object('duplicate', true, 'result', v_prev.result);
  end if;
  begin
    insert into core.client_ops (op_id, fn) values (p_op_id, p_fn);
  exception when unique_violation then
    -- The same change is being applied right now by another request (and it succeeded).
    return jsonb_build_object('duplicate', true,
                              'result', (select result from core.client_ops where op_id = p_op_id));
  end;

  -- The function whose input arguments fit what was sent: every key is an
  -- argument, and every argument without a default is given.
  for v_proc in
    select p.pronargs,
           p.pronargdefaults,
           p.proargnames,
           (select array_agg(t order by o) from unnest(p.proargtypes) with ordinality u (t, o)) as types,
           p.proretset,
           p.prorettype
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = v_schema and p.proname = v_name
  loop
    if (select bool_and(k = any (coalesce(v_proc.proargnames[1:v_proc.pronargs], '{}'))) from jsonb_object_keys(v_args) k) is not false
       and (select bool_and(v_args ? a) from unnest(v_proc.proargnames[1:v_proc.pronargs - v_proc.pronargdefaults]) a) is not false then
      v_found := true;
      exit;
    end if;
  end loop;
  if not v_found then
    raise exception 'The arguments sent don''t match %', p_fn;
  end if;

  for i in 1 .. v_proc.pronargs loop
    v_arg := v_proc.proargnames[i];
    continue when not (v_args ? v_arg);
    v_type := v_proc.types[i];
    v_parts := v_parts || format('%I => %s', v_arg,
      case
        when v_type = 'pg_catalog.jsonb'::pg_catalog.regtype then format('($1 -> %L)', v_arg)
        when v_type = 'pg_catalog.json'::pg_catalog.regtype  then format('($1 -> %L)::json', v_arg)
        when (select typcategory from pg_catalog.pg_type where oid = v_type) = 'A' then
          format('(case jsonb_typeof($1 -> %L) when ''array'' then array(select jsonb_array_elements_text($1 -> %L))::%s end)',
                 v_arg, v_arg, format_type(v_type, null))
        else format('($1 ->> %L)::%s', v_arg, format_type(v_type, null))
      end);
  end loop;
  v_call := format('%I.%I(%s)', v_schema, v_name, array_to_string(v_parts, ', '));

  if v_proc.prorettype = 'pg_catalog.void'::pg_catalog.regtype then
    execute 'select ' || v_call using v_args;
  elsif v_proc.proretset then
    execute format('select coalesce(jsonb_agg(to_jsonb(r)), ''[]'') from %s r', v_call) into v_result using v_args;
  else
    execute format('select to_jsonb(%s)', v_call) into v_result using v_args;
  end if;

  update core.client_ops set result = v_result where op_id = p_op_id;
  return jsonb_build_object('duplicate', false, 'result', v_result);
end;
$$;

revoke all on function core.run_once(uuid, text, jsonb) from public, anon;
grant execute on function core.run_once(uuid, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Clock in/out: offline taps keep the phone's time, flagged.
-- ---------------------------------------------------------------------
alter table hr.attendance add column offline boolean not null default false;
comment on column hr.attendance.offline is
  'Time in or out came from a device that was offline (its own clock), sent later.';

-- The phone's time is used only when the tap is more than 2 minutes old
-- (it waited offline); otherwise the server's time is used, as before.
create function hr.offline_tap_time(p_at timestamptz)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_at is null or p_at >= clock_timestamp() - interval '2 minutes' then
    if p_at > clock_timestamp() + interval '2 minutes' then
      raise exception 'This device''s clock is ahead of the real time. Fix its date and time, then try again.';
    end if;
    return null;
  end if;
  if p_at < clock_timestamp() - interval '3 days' then
    raise exception 'This was recorded offline more than 3 days ago. Ask your manager to record the day.';
  end if;
  return p_at;
end;
$$;

drop function hr.clock_in(text);
drop function hr.clock_out(text);

create function hr.clock_in(p_note text default null, p_at timestamptz default null)
returns hr.attendance
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := hr.current_employee_id();
  v_offline timestamptz := hr.offline_tap_time(p_at);
  v_at      timestamptz := coalesce(v_offline, clock_timestamp());
  v_local   timestamp;
  v_emp     hr.employees;
  v_branch  core.branches;
  v_status  hr.attendance_status := 'present';
  v_row     hr.attendance;
begin
  if v_me is null then
    raise exception 'Only active employees can clock in' using errcode = '42501';
  end if;
  v_local := v_at at time zone 'Asia/Manila';
  if exists (select 1 from hr.attendance
             where employee_id = v_me and time_in is not null and time_out is null
               and time_in > v_at - interval '18 hours' and time_in <= v_at) then
    raise exception 'You are already clocked in. Clock out first.';
  end if;
  if exists (select 1 from hr.attendance where employee_id = v_me and work_date = v_local::date) then
    raise exception 'That day''s attendance is already recorded. Ask your manager if it needs correcting.';
  end if;

  select * into v_emp from hr.employees where id = v_me;
  select * into v_branch from core.branches where id = v_emp.branch_id;
  if v_branch.shift_start is not null
     and v_local::time > v_branch.shift_start + make_interval(mins => v_branch.grace_minutes) then
    v_status := 'late';
  end if;

  insert into hr.attendance (employee_id, work_date, branch_id, status, time_in, source, note, offline)
  values (v_me, v_local::date, v_emp.branch_id, v_status, v_at, 'self', nullif(btrim(p_note), ''), v_offline is not null)
  returning * into v_row;
  return v_row;
end;
$$;

create function hr.clock_out(p_note text default null, p_at timestamptz default null)
returns hr.attendance
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := hr.current_employee_id();
  v_offline timestamptz := hr.offline_tap_time(p_at);
  v_at      timestamptz := coalesce(v_offline, clock_timestamp());
  v_row     hr.attendance;
begin
  if v_me is null then
    raise exception 'Only active employees can clock out' using errcode = '42501';
  end if;
  update hr.attendance
     set time_out = v_at,
         offline  = offline or v_offline is not null,
         note     = coalesce(nullif(btrim(p_note), ''), note)
   where id = (select id from hr.attendance
                where employee_id = v_me and time_in is not null and time_out is null
                  and time_in > v_at - interval '18 hours' and time_in < v_at
                order by time_in desc limit 1)
  returning * into v_row;
  if v_row.id is null then
    raise exception 'You are not clocked in.';
  end if;
  return v_row;
end;
$$;

revoke all on function hr.clock_in(text, timestamptz), hr.clock_out(text, timestamptz),
  hr.offline_tap_time(timestamptz) from public, anon;
grant execute on function hr.clock_in(text, timestamptz), hr.clock_out(text, timestamptz),
  hr.offline_tap_time(timestamptz) to authenticated, service_role;

-- Same columns as before, plus the offline flag at the end.
create or replace view hr.v_attendance with (security_invoker = true) as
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
       a.updated_at,
       a.offline
from hr.attendance a
left join hr.v_staff_names e on e.id = a.employee_id
left join core.branches b    on b.id = a.branch_id
left join hr.v_staff_names u on u.id = a.updated_by;

create or replace view hr.v_attendance_today with (security_invoker = true) as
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
       a.note,
       coalesce(a.offline, false)         as offline
from hr.employees e
left join core.branches b on b.id = e.branch_id
left join hr.attendance a on a.employee_id = e.id and a.work_date = (now() at time zone 'Asia/Manila')::date
where e.status = 'active';
