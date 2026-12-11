-- =====================================================================
-- Offline sync smoke test: core.run_once and offline clock in/out.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/offline_sync_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select id as driver from auth.users where email = 'delivery.driver@demo.local' \gset
select set_config('test.emp_ceo', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'ceo@demo.local'), false),
       set_config('test.emp_vendor', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'vendor@demo.local'), false),
       set_config('test.emp_driver', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'delivery.driver@demo.local'), false);

-- Start the vendor and the driver with no attendance in the last 3 days (rolled back at the end).
delete from hr.attendance
 where employee_id in (current_setting('test.emp_vendor')::uuid, current_setting('test.emp_driver')::uuid)
   and work_date >= (now() at time zone 'Asia/Manila')::date - 4;

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.as_user(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false)
$$;
create function pg_temp.s(k text) returns uuid language sql as $$ select current_setting('test.' || k)::uuid $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. A message sent twice with the same op id is applied once
select pg_temp.as_user(:'vendor');
set role authenticated;
do $$
declare
  v_conv uuid := (select id from core.v_conversations order by last_message_at desc limit 1);
  v_op   uuid := gen_random_uuid();
  v_before int;
  r1 jsonb; r2 jsonb;
begin
  if v_conv is null then raise exception 'FAIL: the seeded vendor has a conversation'; end if;
  select count(*) into v_before from core.v_messages where conversation_id = v_conv;
  r1 := core.run_once(v_op, 'core.send_message', jsonb_build_object('p_conversation_id', v_conv, 'p_body', 'Sent while offline'));
  r2 := core.run_once(v_op, 'core.send_message', jsonb_build_object('p_conversation_id', v_conv, 'p_body', 'Sent while offline'));
  if (r1->>'duplicate')::boolean or not (r2->>'duplicate')::boolean or r1->'result' is null or r1->'result' <> r2->'result' then
    raise exception 'FAIL: first send applied, second recognised as a resend with the same result; got % / %', r1, r2;
  end if;
  if (select count(*) from core.v_messages where conversation_id = v_conv) <> v_before + 1 then
    raise exception 'FAIL: exactly one message added';
  end if;

  -- void function (mark read) and an array argument (start a direct message with the CEO)
  r1 := core.run_once(gen_random_uuid(), 'core.mark_conversation_read', jsonb_build_object('p_conversation_id', v_conv));
  if r1->'result' <> 'null'::jsonb and r1->'result' is not null then raise exception 'FAIL: void result is null; got %', r1; end if;
  r1 := core.run_once(gen_random_uuid(), 'core.start_conversation',
                      jsonb_build_object('p_member_ids', jsonb_build_array(pg_temp.s('emp_ceo')), 'p_body', 'Hello po, from offline'));
  if not exists (select 1 from core.v_conversations where id = (r1->>'result')::uuid) then
    raise exception 'FAIL: start_conversation through run_once returns the conversation id; got %', r1;
  end if;
end $$;
reset role;

-- 2. Only allowed actions, matching arguments, and the caller's own permissions
select pg_temp.as_user(:'vendor');
set role authenticated;
do $$
declare v_op uuid := gen_random_uuid(); r jsonb;
begin
  if not pg_temp.refused(format('select core.run_once(%L, ''hr.decide_request'', ''{}'')', gen_random_uuid())) then
    raise exception 'FAIL: approvals are not allowed offline';
  end if;
  if not pg_temp.refused(format('select core.run_once(%L, ''core.send_message'', ''{"p_bogus": 1}'')', v_op)) then
    raise exception 'FAIL: unknown arguments are refused';
  end if;
  -- the refused attempt left nothing behind: the same op id can be sent again, fixed
  r := core.run_once(v_op, 'core.send_message',
                     jsonb_build_object('p_conversation_id', (select id from core.v_conversations limit 1), 'p_body', 'Fixed and resent'));
  if (r->>'duplicate')::boolean then raise exception 'FAIL: a refused op is not remembered; got %', r; end if;
  if not pg_temp.refused(format('select core.run_once(%L, ''hr.record_attendance'', %L)', gen_random_uuid(),
       jsonb_build_object('p_employee_id', pg_temp.s('emp_driver'), 'p_work_date', current_date, 'p_status', 'absent'))) then
    raise exception 'FAIL: a vendor still cannot record someone else''s attendance through run_once';
  end if;
  if (select count(*) from core.client_ops) < 4 then raise exception 'FAIL: the vendor sees their own applied ops'; end if;
end $$;
reset role;

select pg_temp.as_user(:'driver');
set role authenticated;
do $$ begin
  if exists (select 1 from core.client_ops) then raise exception 'FAIL: nobody sees another person''s ops'; end if;
end $$;
reset role;

-- 3. Offline clock in/out keep the tap time and are flagged; fresh taps use the server's time
select pg_temp.as_user(:'vendor');
set role authenticated;
do $$
declare
  v_in  timestamptz := date_trunc('second', now() - interval '1 hour');
  v_out timestamptz := date_trunc('second', now() - interval '10 minutes');
  r jsonb; a hr.v_attendance;
begin
  if not pg_temp.refused(format('select hr.clock_in(null, %L)', now() + interval '1 hour')) then
    raise exception 'FAIL: a clock ahead of the server is refused';
  end if;
  if not pg_temp.refused(format('select hr.clock_in(null, %L)', now() - interval '4 days')) then
    raise exception 'FAIL: offline taps older than 3 days are refused';
  end if;
  r := core.run_once(gen_random_uuid(), 'hr.clock_in', jsonb_build_object('p_note', null, 'p_at', v_in));
  if (r->'result'->>'time_in')::timestamptz <> v_in or not (r->'result'->>'offline')::boolean then
    raise exception 'FAIL: offline clock-in keeps the tap time and is flagged; got %', r;
  end if;
  r := core.run_once(gen_random_uuid(), 'hr.clock_out', jsonb_build_object('p_at', v_out));
  select * into a from hr.v_attendance where id = (r->'result'->>'id')::uuid;
  if a.time_out <> v_out or not a.offline or a.hours < 0.8 then
    raise exception 'FAIL: offline clock-out keeps the tap time, ~50 minutes worked, flagged; got %', a;
  end if;
end $$;
reset role;

select pg_temp.as_user(:'driver');
set role authenticated;
do $$
declare r hr.attendance;
begin
  r := hr.clock_in(null, now());   -- sent right away: server time, not offline
  if r.offline or abs(extract(epoch from r.time_in - clock_timestamp())) > 5 then
    raise exception 'FAIL: a fresh tap uses the server time and is not flagged; got %', r;
  end if;
  if not exists (select 1 from hr.v_attendance_today where employee_id = pg_temp.s('emp_driver') and not offline) then
    raise exception 'FAIL: today''s board shows the offline flag';
  end if;
end $$;
reset role;

rollback;
\echo ALL OFFLINE SYNC SMOKE CHECKS PASSED
