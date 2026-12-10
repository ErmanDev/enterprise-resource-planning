-- =====================================================================
-- Messages (sprint plan M17, Sprint 27): direct messages between staff
-- and group conversations, with a permanent history.
--
-- Anyone can message any colleague; a direct conversation between two
-- people is reused. Groups (a title and several members) are started by
-- staff who post announcements (comms.announce). Only members read a
-- conversation. Messages are never edited or deleted. Each member's
-- last_read_at gives their unread count.
-- =====================================================================

create table core.conversations (
  id              uuid primary key default gen_random_uuid(),
  title           text,                          -- groups only
  is_group        boolean not null default false,
  direct_key      text unique,                   -- "<smaller id>:<larger id>" for direct conversations
  created_by      uuid not null references hr.employees (id),
  created_at      timestamptz not null default clock_timestamp(),
  last_message_at timestamptz not null default clock_timestamp(),
  check (is_group = (direct_key is null)),
  check (not is_group or btrim(title) <> '')
);
create index conversations_creator_idx on core.conversations (created_by);

create table core.conversation_members (
  conversation_id uuid not null references core.conversations (id),
  employee_id     uuid not null references hr.employees (id),
  joined_at       timestamptz not null default clock_timestamp(),
  last_read_at    timestamptz not null default '-infinity',
  primary key (conversation_id, employee_id)
);
create index conversation_members_employee_idx on core.conversation_members (employee_id, conversation_id);

create table core.messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references core.conversations (id),
  sender_id       uuid not null references hr.employees (id),
  body            text not null check (btrim(body) <> '' and length(body) <= 4000),
  created_at      timestamptz not null default clock_timestamp()
);
create index messages_conversation_idx on core.messages (conversation_id, created_at desc, id desc);
create index messages_sender_idx       on core.messages (sender_id);

create function core.is_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from core.conversation_members m where m.conversation_id = p_conversation_id and m.employee_id = hr.current_employee_id())
$$;

alter table core.conversations enable row level security;
create policy conversations_read on core.conversations for select to authenticated using (core.is_member(id));
alter table core.conversation_members enable row level security;
create policy conversation_members_read on core.conversation_members for select to authenticated using (core.is_member(conversation_id));
alter table core.messages enable row level security;
create policy messages_read on core.messages for select to authenticated using (core.is_member(conversation_id));
revoke all on core.conversations, core.conversation_members, core.messages from anon, authenticated;
grant select on core.conversations, core.conversation_members, core.messages to authenticated;
grant all on core.conversations, core.conversation_members, core.messages to service_role;

create function core.send_message(p_conversation_id uuid, p_body text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := hr.current_employee_id();
  v_id bigint;
begin
  if v_me is null or not core.is_member(p_conversation_id) then
    raise exception 'Conversation not found' using errcode = '42501';
  end if;
  if nullif(btrim(p_body), '') is null then
    raise exception 'Write a message';
  end if;
  if length(p_body) > 4000 then
    raise exception 'Keep a message under 4,000 characters';
  end if;
  insert into core.messages (conversation_id, sender_id, body) values (p_conversation_id, v_me, btrim(p_body)) returning id into v_id;
  update core.conversations set last_message_at = clock_timestamp() where id = p_conversation_id;
  update core.conversation_members set last_read_at = clock_timestamp() where conversation_id = p_conversation_id and employee_id = v_me;
  return v_id;
end;
$$;

-- Start (or reuse) a direct conversation, or start a group, with a first message.
create function core.start_conversation(p_member_ids uuid[], p_body text, p_title text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := hr.current_employee_id();
  v_others  uuid[];
  v_id      uuid;
  v_key     text;
begin
  if v_me is null then
    raise exception 'Only staff can send messages' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct e.id), '{}') into v_others
  from hr.employees e
  where e.id = any (p_member_ids) and e.id <> v_me and e.status = 'active';
  if cardinality(v_others) = 0 then
    raise exception 'Pick who to message';
  end if;
  if cardinality(v_others) < cardinality(array(select distinct x from unnest(p_member_ids) x where x <> v_me)) then
    raise exception 'Someone you picked is not an active employee';
  end if;

  if cardinality(v_others) = 1 and nullif(btrim(p_title), '') is null then
    v_key := least(v_me, v_others[1])::text || ':' || greatest(v_me, v_others[1])::text;
    select id into v_id from core.conversations where direct_key = v_key;
    if v_id is null then
      insert into core.conversations (is_group, direct_key, created_by) values (false, v_key, v_me) returning id into v_id;
      insert into core.conversation_members (conversation_id, employee_id) values (v_id, v_me), (v_id, v_others[1]);
    end if;
  else
    if not core.holds_anywhere('comms.announce') then
      raise exception 'Only managers start group conversations' using errcode = '42501';
    end if;
    if nullif(btrim(p_title), '') is null then
      raise exception 'Give the group a name';
    end if;
    insert into core.conversations (title, is_group, created_by) values (btrim(p_title), true, v_me) returning id into v_id;
    insert into core.conversation_members (conversation_id, employee_id) select v_id, unnest(v_others || v_me);
  end if;

  perform core.send_message(v_id, p_body);
  return v_id;
end;
$$;

create function core.mark_conversation_read(p_conversation_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update core.conversation_members set last_read_at = clock_timestamp()
  where conversation_id = p_conversation_id and employee_id = hr.current_employee_id()
$$;

-- My conversations, newest first: the other person's name for a direct one,
-- the last message and how many I haven't read.
create view core.v_conversations with (security_invoker = true) as
select c.id, c.is_group,
       coalesce(c.title, (select n.full_name from core.conversation_members o join hr.v_staff_names n on n.id = o.employee_id
                          where o.conversation_id = c.id and o.employee_id <> me.employee_id limit 1)) as title,
       c.last_message_at,
       lm.body as last_body, ls.full_name as last_sender_name, lm.sender_id = me.employee_id as last_is_mine,
       (select count(*) from core.messages x
        where x.conversation_id = c.id and x.created_at > me.last_read_at and x.sender_id <> me.employee_id)::integer as unread,
       (select count(*) from core.conversation_members a where a.conversation_id = c.id)::integer as member_count
from core.conversations c
join core.conversation_members me on me.conversation_id = c.id and me.employee_id = hr.current_employee_id()
left join lateral (select x.body, x.sender_id from core.messages x where x.conversation_id = c.id order by x.created_at desc, x.id desc limit 1) lm on true
left join hr.v_staff_names ls on ls.id = lm.sender_id;

create view core.v_messages with (security_invoker = true) as
select m.id, m.conversation_id, m.body, m.created_at, m.sender_id, s.full_name as sender_name,
       m.sender_id = hr.current_employee_id() as is_mine
from core.messages m
left join hr.v_staff_names s on s.id = m.sender_id;

revoke all on core.v_conversations, core.v_messages from anon, authenticated;
grant select on core.v_conversations, core.v_messages to authenticated;
grant all on core.v_conversations, core.v_messages to service_role;

-- ---------------------------------------------------------------------
-- What needs the current person's attention: now with messages and concerns.
-- ---------------------------------------------------------------------
drop function core.my_attention();
create function core.my_attention()
returns table (
  announcements_to_ack integer,
  equipment_reports_open integer,
  equipment_requests_to_decide integer,
  equipment_needing_repair integer,
  unread_messages integer,         -- in my conversations, from others
  concerns_to_review integer,      -- open or in review, that I can answer (not my own)
  my_concerns_open integer         -- mine, not yet resolved
)
language sql
stable
set search_path = ''
as $$
  select
    (select count(*) from core.v_announcements a where a.for_me and a.requires_ack and a.acknowledged_at is null)::integer,
    (select count(*) from core.equipment_reports r where r.status in ('open', 'approved'))::integer,
    (select count(*) from core.equipment_reports r where r.status = 'open' and r.request = 'replacement' and hr.has_permission('asset.approve'))::integer,
    (select count(*) from core.equipment q where q.status = 'in_use' and q.condition in ('needs_repair', 'broken', 'missing'))::integer,
    (select coalesce(sum(unread), 0) from core.v_conversations)::integer,
    (select count(*) from core.concerns c where c.status <> 'resolved' and c.submitted_by <> hr.current_employee_id())::integer,
    (select count(*) from core.concerns c where c.status <> 'resolved' and c.submitted_by = hr.current_employee_id())::integer
$$;

revoke all on function core.is_member(uuid), core.send_message(uuid, text), core.start_conversation(uuid[], text, text),
  core.mark_conversation_read(uuid), core.my_attention() from public, anon;
grant execute on function core.is_member(uuid), core.send_message(uuid, text), core.start_conversation(uuid[], text, text),
  core.mark_conversation_read(uuid), core.my_attention() to authenticated, service_role;
