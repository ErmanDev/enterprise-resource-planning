-- =====================================================================
-- Messages: photos and files, and whether the others have read mine.
--
-- A file goes to the private message-files bucket under
-- <conversation id>/, then core.send_attachment() adds it to the
-- conversation as a message (with optional text). Only members upload
-- and read a conversation's files. Files are never changed or deleted.
--
-- For my own messages, v_messages says how many of the others have
-- read them, from each member's last_read_at.
--
-- Phones on 1.2.0 read only `body`: for a message with a file it gets a
-- "Photo: name" / "File: name" line so those phones still show it.
-- =====================================================================

alter table core.messages
  add column attachment_path text,
  add column attachment_name text,
  add column attachment_type text,
  add column attachment_size integer;

-- Text may be empty when a file is sent on its own.
alter table core.messages drop constraint messages_body_check;
alter table core.messages
  add constraint messages_body_check check (length(body) <= 4000 and (btrim(body) <> '' or attachment_path is not null)),
  add constraint messages_attachment_check check ((attachment_path is null) = (attachment_name is null));
create unique index messages_attachment_idx on core.messages (attachment_path) where attachment_path is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-files', 'message-files', false, 10485760, array[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic',
  'application/pdf', 'text/plain', 'text/csv',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
]);

create policy message_files_read on storage.objects for select to authenticated
  using (bucket_id = 'message-files' and exists (
    select 1 from core.conversation_members m
    where m.conversation_id::text = (storage.foldername(name))[1] and m.employee_id = (select hr.current_employee_id())));
create policy message_files_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'message-files' and exists (
    select 1 from core.conversation_members m
    where m.conversation_id::text = (storage.foldername(name))[1] and m.employee_id = (select hr.current_employee_id())));

-- Adds an uploaded file to the conversation, with optional text.
create function core.send_attachment(p_conversation_id uuid, p_path text, p_name text, p_body text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_obj record;
  v_id  bigint;
begin
  if v_me is null or not core.is_member(p_conversation_id) then
    raise exception 'Conversation not found' using errcode = '42501';
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> p_conversation_id::text then
    raise exception 'File not found';
  end if;
  select o.metadata into v_obj from storage.objects o where o.bucket_id = 'message-files' and o.name = p_path;
  if not found then
    raise exception 'The file didn''t upload. Try again.';
  end if;
  if exists (select 1 from core.messages where attachment_path = p_path) then
    raise exception 'That file was already sent';
  end if;
  if length(coalesce(p_body, '')) > 4000 then
    raise exception 'Keep a message under 4,000 characters';
  end if;
  insert into core.messages (conversation_id, sender_id, body, attachment_path, attachment_name, attachment_type, attachment_size)
  values (p_conversation_id, v_me, coalesce(btrim(p_body), ''), p_path,
          left(coalesce(nullif(btrim(p_name), ''), 'file'), 200),
          v_obj.metadata ->> 'mimetype', (v_obj.metadata ->> 'size')::integer)
  returning id into v_id;
  update core.conversations set last_message_at = clock_timestamp() where id = p_conversation_id;
  update core.conversation_members set last_read_at = clock_timestamp() where conversation_id = p_conversation_id and employee_id = v_me;
  return v_id;
end;
$$;

-- "Photo: x.jpg" / "File: x.pdf" for a file, null otherwise.
create function core.attachment_label(p_name text, p_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_name is null then null when p_type like 'image/%' then 'Photo: ' || p_name else 'File: ' || p_name end
$$;

create or replace view core.v_messages with (security_invoker = true) as
select m.id, m.conversation_id,
       concat_ws(e'\n', nullif(btrim(m.body), ''), core.attachment_label(m.attachment_name, m.attachment_type)) as body,
       m.created_at, m.sender_id, s.full_name as sender_name,
       m.sender_id = hr.current_employee_id() as is_mine,
       m.body as message_text,
       m.attachment_path, m.attachment_name, m.attachment_type, m.attachment_size,
       -- My messages only: how many of the others have read up to it, out of how many.
       case when m.sender_id = hr.current_employee_id() then
         (select count(*) from core.conversation_members o
          where o.conversation_id = m.conversation_id and o.employee_id <> m.sender_id and o.last_read_at >= m.created_at)::integer end as read_count,
       case when m.sender_id = hr.current_employee_id() then
         (select count(*) from core.conversation_members o
          where o.conversation_id = m.conversation_id and o.employee_id <> m.sender_id)::integer end as others_count
from core.messages m
left join hr.v_staff_names s on s.id = m.sender_id;

create or replace view core.v_conversations with (security_invoker = true) as
select c.id, c.is_group,
       coalesce(c.title, (select n.full_name from core.conversation_members o join hr.v_staff_names n on n.id = o.employee_id
                          where o.conversation_id = c.id and o.employee_id <> me.employee_id limit 1)) as title,
       c.last_message_at,
       coalesce(nullif(btrim(lm.body), ''), core.attachment_label(lm.attachment_name, lm.attachment_type)) as last_body,
       ls.full_name as last_sender_name, lm.sender_id = me.employee_id as last_is_mine,
       (select count(*) from core.messages x
        where x.conversation_id = c.id and x.created_at > me.last_read_at and x.sender_id <> me.employee_id)::integer as unread,
       (select count(*) from core.conversation_members a where a.conversation_id = c.id)::integer as member_count
from core.conversations c
join core.conversation_members me on me.conversation_id = c.id and me.employee_id = hr.current_employee_id()
left join lateral (select x.body, x.sender_id, x.attachment_name, x.attachment_type from core.messages x
                   where x.conversation_id = c.id order by x.created_at desc, x.id desc limit 1) lm on true
left join hr.v_staff_names ls on ls.id = lm.sender_id;

revoke all on function core.send_attachment(uuid, text, text, text), core.attachment_label(text, text) from public, anon;
grant execute on function core.send_attachment(uuid, text, text, text), core.attachment_label(text, text) to authenticated, service_role;
