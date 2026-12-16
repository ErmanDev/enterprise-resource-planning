-- =====================================================================
-- Concerns and messages smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/messages_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as coo    from auth.users where email = 'coo@demo.local' \gset
select id as hro    from auth.users where email = 'hr@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select id as kiosk  from auth.users where email = 'kiosk.attendant@demo.local' \gset
select id as hov    from auth.users where email = 'head.of.vendors@demo.local' \gset
select id as driver from auth.users where email = 'delivery.driver@demo.local' \gset
select set_config('test.emp_vendor', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'vendor@demo.local'), false),
       set_config('test.emp_driver', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'delivery.driver@demo.local'), false),
       set_config('test.emp_ceo', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'ceo@demo.local'), false),
       set_config('test.emp_pending', coalesce((select id::text from hr.employees where status <> 'active' limit 1), gen_random_uuid()::text), false);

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

-- 1. A Valencia vendor raises a concern; it goes to the Valencia manager
select pg_temp.as_user(:'vendor');
set role authenticated;
do $$
declare c record;
begin
  perform set_config('test.c1', (core.submit_concern('concern', 'Eggs arrive late', 'The morning delivery came at 10 two days in a row.')).id::text, false);
  perform set_config('test.c2', (core.submit_concern('concern', 'A private matter', 'I want to talk about how I was spoken to.', true)).id::text, false);
  select * into c from core.v_concerns where id = pg_temp.s('c1');
  if c.ref_no !~ '^CON-\d{4,}$' or c.branch_name <> 'Valencia' or c.status <> 'open' or not c.is_mine or c.can_review then
    raise exception 'FAIL: CON number, Valencia, open, mine, not mine to review; got %', c;
  end if;
  if not pg_temp.refused('select core.submit_concern(''question'', '' '', ''x'')') then
    raise exception 'FAIL: a concern needs a subject';
  end if;
  if (select my_concerns_open from core.my_attention()) < 2 then
    raise exception 'FAIL: the vendor has at least these two concerns open';
  end if;
end $$;
reset role;

select pg_temp.as_user(:'kiosk');
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_concerns where not is_mine) then
    raise exception 'FAIL: a kiosk attendant doesn''t see others'' concerns';
  end if;
  if not pg_temp.refused(format('select core.reply_to_concern(%L, ''hi'')', pg_temp.s('c1'))) then
    raise exception 'FAIL: a kiosk attendant can''t answer someone else''s concern';
  end if;
end $$;
reset role;

-- 2. The manager answers (in review), resolves; the vendor answers back and it opens again
select pg_temp.as_user(:'mgr');
set role authenticated;
do $$
declare c record;
begin
  if exists (select 1 from core.v_concerns where id = pg_temp.s('c2')) then
    raise exception 'FAIL: the branch manager doesn''t see a confidential concern';
  end if;
  if (select concerns_to_review from core.my_attention()) < 1 then
    raise exception 'FAIL: the manager has a concern to review';
  end if;
  perform core.reply_to_concern(pg_temp.s('c1'), 'I''ll call the warehouse about the schedule.');
  select * into c from core.v_concerns where id = pg_temp.s('c1');
  if c.status <> 'in_review' or not c.can_review or c.reply_count <> 1 or c.submitted_by_name <> 'Mario Castro' then
    raise exception 'FAIL: in review after the manager''s answer; got %', c;
  end if;
  if not pg_temp.refused(format('select core.resolve_concern(%L, '' '')', pg_temp.s('c1'))) then
    raise exception 'FAIL: resolving says what was done';
  end if;
  perform core.resolve_concern(pg_temp.s('c1'), 'Deliveries to Valencia now leave at 6 am.');
end $$;
reset role;

select pg_temp.as_user(:'vendor');
set role authenticated;
do $$
declare c record;
begin
  if not exists (select 1 from core.v_concern_replies where concern_id = pg_temp.s('c1') and author_name = 'Pedro Reyes') then
    raise exception 'FAIL: the vendor reads the manager''s answer';
  end if;
  select * into c from core.v_concerns where id = pg_temp.s('c1');
  if (c.status, c.resolved_by_name, c.resolution_note) is distinct from ('resolved', 'Pedro Reyes', 'Deliveries to Valencia now leave at 6 am.') then
    raise exception 'FAIL: resolved by Pedro with the decision; got %', c;
  end if;
  if not pg_temp.refused(format('select core.resolve_concern(%L, ''done'')', pg_temp.s('c2'))) then
    raise exception 'FAIL: you can''t resolve your own concern';
  end if;
  perform core.reply_to_concern(pg_temp.s('c1'), 'It came at 9 again today.');
  select * into c from core.v_concerns where id = pg_temp.s('c1');
  if c.status <> 'open' or c.resolved_by_name is not null then
    raise exception 'FAIL: the vendor answering a resolved concern opens it again; got %', c;
  end if;
end $$;
reset role;

-- 3. Confidential: HR and the CEO, not the head of vendors
select pg_temp.as_user(:'hro');
set role authenticated;
do $$ begin
  if not exists (select 1 from core.v_concerns where id = pg_temp.s('c2') and can_review) or exists (select 1 from core.v_concerns where id = pg_temp.s('c1')) then
    raise exception 'FAIL: HR reviews the confidential concern only';
  end if;
  perform core.reply_to_concern(pg_temp.s('c2'), 'Thank you for telling us. Can we talk on Monday at 9?');
end $$;
reset role;
select pg_temp.as_user(:'ceo');
set role authenticated;
do $$ begin
  if (select count(*) from core.v_concerns where id in (pg_temp.s('c1'), pg_temp.s('c2')) and can_review) <> 2 then
    raise exception 'FAIL: the CEO sees and can answer both';
  end if;
end $$;
reset role;
select pg_temp.as_user(:'hov');
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_concerns) or exists (select 1 from core.v_concern_replies) then
    raise exception 'FAIL: the head of vendors doesn''t review concerns';
  end if;
end $$;
reset role;

-- 4. Direct messages: the CEO writes to the vendor twice (one conversation)
select pg_temp.as_user(:'ceo');
set role authenticated;
do $$
declare v_id uuid;
begin
  perform set_config('test.dm', core.start_conversation(array[pg_temp.s('emp_vendor')], 'Good work this week, Mario.')::text, false);
  v_id := core.start_conversation(array[pg_temp.s('emp_vendor')], 'Keep it up.');
  if v_id <> pg_temp.s('dm') then
    raise exception 'FAIL: a direct conversation is reused';
  end if;
  if (select (title, unread, last_body, last_is_mine) from core.v_conversations where id = v_id) is distinct from ('Mario Castro'::text, 0, 'Keep it up.'::text, true) then
    raise exception 'FAIL: the CEO sees Mario''s name, nothing unread, his last message; got %', (select row(title, unread, last_body, last_is_mine) from core.v_conversations where id = v_id);
  end if;
  if not pg_temp.refused('select core.start_conversation(array[]::uuid[], ''hi'')')
     or not pg_temp.refused(format('select core.start_conversation(array[%L]::uuid[], ''hi'')', pg_temp.s('emp_pending')))
     or not pg_temp.refused(format('select core.send_message(%L, ''  '')', pg_temp.s('dm'))) then
    raise exception 'FAIL: no empty recipients, no inactive staff, no empty messages';
  end if;
end $$;
reset role;

select pg_temp.as_user(:'vendor');
set role authenticated;
do $$
declare c record;
begin
  select * into c from core.v_conversations where id = pg_temp.s('dm');
  if (c.title, c.unread, c.last_sender_name) is distinct from ('Juan Dela Cruz'::text, 2, 'Juan Dela Cruz'::text) or (select unread_messages from core.my_attention()) < 2 then
    raise exception 'FAIL: Mario has 2 unread from Juan; got %', c;
  end if;
  perform core.mark_conversation_read(pg_temp.s('dm'));
  if (select unread from core.v_conversations where id = pg_temp.s('dm')) <> 0 then
    raise exception 'FAIL: read';
  end if;
  perform core.send_message(pg_temp.s('dm'), 'Salamat, sir!');
  if (select (body, is_mine) from core.v_messages where conversation_id = pg_temp.s('dm') order by created_at desc, id desc limit 1) is distinct from ('Salamat, sir!'::text, true)
     or (select count(*) from core.v_messages where conversation_id = pg_temp.s('dm')) < 3 then
    raise exception 'FAIL: the reply is the latest in the history';
  end if;
  if not pg_temp.refused(format('select core.start_conversation(array[%L]::uuid[], ''hi'', ''My group'')', pg_temp.s('emp_driver'))) then
    raise exception 'FAIL: a vendor doesn''t start groups';
  end if;
  if not pg_temp.refused(format('update core.messages set body = ''x'' where conversation_id = %L', pg_temp.s('dm')))
     or not pg_temp.refused(format('delete from core.messages where conversation_id = %L', pg_temp.s('dm'))) then
    raise exception 'FAIL: messages can''t be edited or deleted';
  end if;
end $$;
reset role;

select pg_temp.as_user(:'kiosk');
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_conversations where id = pg_temp.s('dm')) or exists (select 1 from core.v_messages where conversation_id = pg_temp.s('dm')) then
    raise exception 'FAIL: only members read a conversation';
  end if;
  if not pg_temp.refused(format('select core.send_message(%L, ''hi'')', pg_temp.s('dm'))) then
    raise exception 'FAIL: only members write in a conversation';
  end if;
end $$;
reset role;

-- 5. The Valencia manager (posts to Valencia) starts a group
select pg_temp.as_user(:'mgr');
set role authenticated;
do $$
declare c record;
begin
  perform set_config('test.grp', core.start_conversation(array[pg_temp.s('emp_vendor'), pg_temp.s('emp_driver')], 'Truck arrives at 6 tomorrow.', 'Valencia team')::text, false);
  select * into c from core.v_conversations where id = pg_temp.s('grp');
  if (c.title, c.is_group, c.member_count) is distinct from ('Valencia team'::text, true, 3) then
    raise exception 'FAIL: a group of three named Valencia team; got %', c;
  end if;
end $$;
reset role;
select pg_temp.as_user(:'driver');
set role authenticated;
do $$ begin
  if (select unread from core.v_conversations where id = pg_temp.s('grp')) <> 1 then
    raise exception 'FAIL: the driver has the group message unread';
  end if;
end $$;
reset role;

-- 6. Every member is pinged (without the text), and listens to their own inbox only
do $$ begin
  if (select count(*) from realtime.messages where payload ->> 'conversation_id' = pg_temp.s('grp')::text and private and event = 'message') <> 3
     or not exists (select 1 from realtime.messages where topic = 'inbox:' || pg_temp.s('emp_driver') and payload ->> 'conversation_id' = pg_temp.s('grp')::text) then
    raise exception 'FAIL: all three members of the group are pinged';
  end if;
  if exists (select 1 from realtime.messages where payload::text like '%Truck arrives%') then
    raise exception 'FAIL: a ping never carries the message';
  end if;
end $$;
select pg_temp.as_user(:'driver');
set role authenticated;
do $$ begin
  perform set_config('realtime.topic', 'inbox:' || pg_temp.s('emp_driver'), true);
  if not exists (select 1 from realtime.messages) then
    raise exception 'FAIL: the driver may listen to their own inbox';
  end if;
  perform set_config('realtime.topic', 'inbox:' || pg_temp.s('emp_vendor'), true);
  if exists (select 1 from realtime.messages) then
    raise exception 'FAIL: the driver can''t listen to someone else''s inbox';
  end if;
  if not pg_temp.refused(format('insert into realtime.messages (topic, extension, event, private) values (%L, ''broadcast'', ''message'', true)', 'inbox:' || pg_temp.s('emp_vendor'))) then
    raise exception 'FAIL: staff can''t send pings';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name in ('concerns', 'concern_replies')) < 5 then
    raise exception 'FAIL: concerns and answers are audited';
  end if;
end $$;

\echo ALL CONCERN AND MESSAGE SMOKE CHECKS PASSED
rollback;
