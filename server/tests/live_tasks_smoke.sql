-- =====================================================================
-- Live tasks smoke test: the assignee and the assigner are pinged once per change, nobody else is.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/live_tasks_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select set_config('test.emp_vendor', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'vendor@demo.local'), false),
       set_config('test.emp_ceo', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'ceo@demo.local'), false),
       set_config('test.emp_driver', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'delivery.driver@demo.local'), false);

create function pg_temp.as_user(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false)
$$;
create function pg_temp.s(k text) returns uuid language sql as $$ select current_setting('test.' || k)::uuid $$;
-- Task pings sent to this person about the test task so far.
create function pg_temp.pings(emp text) returns bigint language sql as $$
  select count(*) from realtime.messages
  where topic = 'inbox:' || pg_temp.s(emp) and event = 'task' and private and payload ->> 'task_id' = pg_temp.s('task')::text
$$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. The CEO gives the vendor a task
select pg_temp.as_user(:'ceo');
set role authenticated;
do $$
declare v_id uuid;
begin
  insert into hr.tasks (title, assigned_to) values ('Count the trays', pg_temp.s('emp_vendor')) returning id into v_id;
  perform set_config('test.task', v_id::text, false);
end $$;
reset role;
do $$ begin
  if pg_temp.pings('emp_vendor') <> 1 or pg_temp.pings('emp_ceo') <> 1 or pg_temp.pings('emp_driver') <> 0 then
    raise exception 'FAIL: the assignee and the assigner are pinged about a new task, nobody else';
  end if;
  if exists (select 1 from realtime.messages where payload::text like '%Count the trays%') then
    raise exception 'FAIL: a ping never carries the task';
  end if;
end $$;

-- 2. The vendor starts it
select pg_temp.as_user(:'vendor');
set role authenticated;
select hr.update_task(pg_temp.s('task'), null, 'in_progress');
reset role;
do $$ begin
  if pg_temp.pings('emp_vendor') <> 2 or pg_temp.pings('emp_ceo') <> 2 then
    raise exception 'FAIL: both are pinged once when the status changes';
  end if;
end $$;

-- ... and writes a note, without changing the status
select pg_temp.as_user(:'vendor');
set role authenticated;
select hr.update_task(pg_temp.s('task'), 'Half of them are counted.');
reset role;
do $$ begin
  if pg_temp.pings('emp_vendor') <> 3 or pg_temp.pings('emp_ceo') <> 3 then
    raise exception 'FAIL: both are pinged about a note';
  end if;
end $$;

-- 3. It is given to the driver: both lists change
select pg_temp.as_user(:'ceo');
set role authenticated;
do $$ begin
  update hr.tasks set assigned_to = pg_temp.s('emp_driver') where id = pg_temp.s('task');
end $$;
reset role;
do $$ begin
  if pg_temp.pings('emp_driver') <> 1 or pg_temp.pings('emp_vendor') <> 4 or pg_temp.pings('emp_ceo') <> 4 then
    raise exception 'FAIL: the new and the former assignee are both pinged';
  end if;
end $$;

\echo ALL LIVE TASK SMOKE CHECKS PASSED
rollback;
