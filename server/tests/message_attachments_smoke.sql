-- =====================================================================
-- Message photos/files and read status smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/message_attachments_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select id as driver from auth.users where email = 'delivery.driver@demo.local' \gset
select set_config('test.emp_ceo', (select e.id::text from hr.employees e join auth.users u on u.id = e.auth_user_id where u.email = 'ceo@demo.local'), false);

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
create function pg_temp.s(k text) returns text language sql as $$ select current_setting('test.' || k) $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. The vendor messages the CEO, uploads a photo into the conversation and sends it with text
select pg_temp.as_user(:'vendor');
set role authenticated;
do $$
declare m record; c record;
begin
  perform set_config('test.conv', core.start_conversation(array[pg_temp.s('emp_ceo')::uuid], 'Good morning')::text, false);
  perform set_config('test.path', pg_temp.s('conv') || '/a1-tray.png', false);
  insert into storage.objects (bucket_id, name, metadata)
  values ('message-files', pg_temp.s('path'), '{"mimetype": "image/png", "size": 2048}');
  perform core.send_attachment(pg_temp.s('conv')::uuid, pg_temp.s('path'), 'tray.png', 'Cracked tray');

  select * into m from core.v_messages where conversation_id = pg_temp.s('conv')::uuid order by id desc limit 1;
  if m.attachment_path <> pg_temp.s('path') or m.attachment_name <> 'tray.png' or m.attachment_type <> 'image/png'
     or m.attachment_size <> 2048 or m.message_text <> 'Cracked tray' or m.body <> e'Cracked tray\nPhoto: tray.png' then
    raise exception 'FAIL: photo message as sent; got %', m;
  end if;
  if m.read_count <> 0 or m.others_count <> 1 then
    raise exception 'FAIL: not read yet by the one other member; got % of %', m.read_count, m.others_count;
  end if;

  -- A file on its own, no text
  insert into storage.objects (bucket_id, name, metadata)
  values ('message-files', pg_temp.s('conv') || '/b2-report.pdf', '{"mimetype": "application/pdf", "size": 9000}');
  perform core.send_attachment(pg_temp.s('conv')::uuid, pg_temp.s('conv') || '/b2-report.pdf', 'report.pdf');
  select * into c from core.v_conversations where id = pg_temp.s('conv')::uuid;
  if c.last_body <> 'File: report.pdf' or not c.last_is_mine then
    raise exception 'FAIL: the list shows the file; got %', c.last_body;
  end if;

  if not pg_temp.refused(format('select core.send_attachment(%L, %L, ''again.png'')', pg_temp.s('conv'), pg_temp.s('path'))) then
    raise exception 'FAIL: the same file is sent once';
  end if;
  if not pg_temp.refused(format('select core.send_attachment(%L, %L, ''x.png'')', pg_temp.s('conv'), pg_temp.s('conv') || '/never-uploaded.png')) then
    raise exception 'FAIL: a file that was not uploaded can''t be sent';
  end if;
  if not pg_temp.refused(format('select core.send_message(%L, ''  '')', pg_temp.s('conv'))) then
    raise exception 'FAIL: a message without a file still needs text';
  end if;
end $$;
reset role;

-- 2. The CEO sees two unread, reads them, and the vendor sees "read"
select pg_temp.as_user(:'ceo');
set role authenticated;
do $$
begin
  if (select unread from core.v_conversations where id = pg_temp.s('conv')::uuid) < 3 then
    raise exception 'FAIL: the CEO has at least 3 unread (text, photo, file)';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'message-files' and name = pg_temp.s('path')) then
    raise exception 'FAIL: a member can read the photo';
  end if;
  perform core.mark_conversation_read(pg_temp.s('conv')::uuid);
  if (select unread from core.v_conversations where id = pg_temp.s('conv')::uuid) <> 0 then
    raise exception 'FAIL: read after opening';
  end if;
end $$;
reset role;

select pg_temp.as_user(:'vendor');
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_messages where conversation_id = pg_temp.s('conv')::uuid and is_mine and read_count <> others_count) then
    raise exception 'FAIL: every message of mine shows as read';
  end if;
  if exists (select 1 from core.v_messages where conversation_id = pg_temp.s('conv')::uuid and not is_mine and read_count is not null) then
    raise exception 'FAIL: read status is only on my own messages';
  end if;
end $$;
reset role;

-- 3. Someone outside the conversation: no file, no upload, no sending
select pg_temp.as_user(:'driver');
set role authenticated;
do $$ begin
  if exists (select 1 from storage.objects where bucket_id = 'message-files') then
    raise exception 'FAIL: the driver sees no files of other people''s conversations';
  end if;
  if not pg_temp.refused(format('insert into storage.objects (bucket_id, name) values (''message-files'', %L)', pg_temp.s('conv') || '/c3-x.png')) then
    raise exception 'FAIL: the driver can''t upload into the conversation';
  end if;
  if not pg_temp.refused(format('select core.send_attachment(%L, %L, ''tray.png'')', pg_temp.s('conv'), pg_temp.s('path'))) then
    raise exception 'FAIL: the driver can''t send into the conversation';
  end if;
end $$;
reset role;

select 'message attachments smoke test passed' as result;
rollback;
