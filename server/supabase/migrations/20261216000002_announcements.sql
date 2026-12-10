-- =====================================================================
-- Announcements (sprint plan M17, Sprint 26): company-wide, branch or
-- department announcements, instructions and recognition, which staff
-- acknowledge.
--
-- comms.announce held company-wide posts to everyone, a branch or a
-- department; held for a branch (a branch manager), to that branch only.
-- Staff see what is addressed to them. The poster and company-wide
-- announcers see who has and hasn't acknowledged.
-- =====================================================================

create sequence core.announcement_ref_seq;

create table core.announcements (
  id            uuid primary key default gen_random_uuid(),
  ref_no        text not null unique default core.format_ref('ANN', nextval('core.announcement_ref_seq')),
  kind          text not null default 'announcement' check (kind in ('announcement', 'instruction', 'recognition')),
  title         text not null check (btrim(title) <> ''),
  body          text not null check (btrim(body) <> ''),
  branch_id     uuid references core.branches (id),      -- both null = everyone
  department_id uuid references core.departments (id),
  requires_ack  boolean not null default true,
  posted_by     uuid not null references hr.employees (id),
  posted_at     timestamptz not null default clock_timestamp(),
  check (branch_id is null or department_id is null)
);
create index announcements_posted_idx     on core.announcements (posted_at desc);
create index announcements_branch_idx     on core.announcements (branch_id, posted_at desc);
create index announcements_department_idx on core.announcements (department_id, posted_at desc);
create index announcements_poster_idx     on core.announcements (posted_by);
create trigger announcements_audit after insert or update or delete on core.announcements for each row execute function audit.log_change();

create table core.announcement_acks (
  announcement_id uuid not null references core.announcements (id),
  employee_id     uuid not null references hr.employees (id),
  acknowledged_at timestamptz not null default clock_timestamp(),
  primary key (announcement_id, employee_id)
);
create index announcement_acks_employee_idx on core.announcement_acks (employee_id);

insert into hr.permissions (code, description) values ('comms.announce', 'Post announcements and instructions');
insert into hr.role_permissions (role_id, permission_code)
select r.id, 'comms.announce' from hr.roles r where r.code in ('ceo', 'coo', 'hr_officer', 'branch_manager', 'head_of_vendors');

-- Is the current employee in this audience?
create function core.in_audience(p_branch_id uuid, p_department_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from hr.employees e
    where e.id = hr.current_employee_id()
      and (p_branch_id is null or e.branch_id = p_branch_id)
      and (p_department_id is null or e.department_id = p_department_id)
  )
$$;

-- Who may see the acknowledgements: the poster, a company-wide announcer, or a branch announcer for their branch.
create function core.can_follow_announcement(p_posted_by uuid, p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_posted_by = hr.current_employee_id()
      or hr.has_permission('comms.announce')
      or (p_branch_id is not null and hr.has_permission('comms.announce', p_branch_id))
$$;

alter table core.announcements enable row level security;
create policy announcements_read on core.announcements for select to authenticated
  using (core.in_audience(branch_id, department_id) or core.can_follow_announcement(posted_by, branch_id));
revoke all on core.announcements from anon, authenticated;
grant select on core.announcements to authenticated;
grant all on core.announcements to service_role;

alter table core.announcement_acks enable row level security;
create policy announcement_acks_read on core.announcement_acks for select to authenticated
  using (employee_id = hr.current_employee_id()
         or exists (select 1 from core.announcements a where a.id = announcement_id and core.can_follow_announcement(a.posted_by, a.branch_id)));
revoke all on core.announcement_acks from anon, authenticated;
grant select on core.announcement_acks to authenticated;
grant all on core.announcement_acks to service_role;

create function core.post_announcement(p_kind text, p_title text, p_body text, p_branch_id uuid default null, p_department_id uuid default null, p_requires_ack boolean default true)
returns core.announcements
language plpgsql
security definer
set search_path = ''
as $$
declare v_row core.announcements;
begin
  if hr.current_employee_id() is null
     or not (case when p_branch_id is not null then hr.has_permission('comms.announce', p_branch_id) else hr.has_permission('comms.announce') end) then
    raise exception 'You can''t post to %', case when p_branch_id is not null then 'that branch' when p_department_id is not null then 'a department' else 'everyone' end
      using errcode = '42501';
  end if;
  if nullif(btrim(p_title), '') is null or nullif(btrim(p_body), '') is null then
    raise exception 'Write a title and the message';
  end if;
  insert into core.announcements (kind, title, body, branch_id, department_id, requires_ack, posted_by)
  values (coalesce(p_kind, 'announcement'), btrim(p_title), btrim(p_body), p_branch_id, p_department_id, coalesce(p_requires_ack, true), hr.current_employee_id())
  returning * into v_row;
  -- The poster has read it.
  if core.in_audience(p_branch_id, p_department_id) then
    insert into core.announcement_acks (announcement_id, employee_id) values (v_row.id, hr.current_employee_id());
  end if;
  return v_row;
end;
$$;

create function core.acknowledge_announcement(p_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a  core.announcements;
  v_at timestamptz;
begin
  select * into v_a from core.announcements where id = p_id;
  if not found or not core.in_audience(v_a.branch_id, v_a.department_id) then
    raise exception 'Announcement not found';
  end if;
  insert into core.announcement_acks (announcement_id, employee_id) values (p_id, hr.current_employee_id())
  on conflict do nothing;
  select acknowledged_at into v_at from core.announcement_acks where announcement_id = p_id and employee_id = hr.current_employee_id();
  return v_at;
end;
$$;

-- Staff with a login who are in the audience (they are the ones who can acknowledge).
create function core.announcement_audience(p_branch_id uuid, p_department_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id from hr.employees e
  where e.status = 'active' and e.auth_user_id is not null
    and (p_branch_id is null or e.branch_id = p_branch_id)
    and (p_department_id is null or e.department_id = p_department_id)
$$;
revoke all on function core.announcement_audience(uuid, uuid) from public, anon, authenticated;

create function core.announcement_audience_size(p_branch_id uuid, p_department_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$ select count(*)::integer from core.announcement_audience(p_branch_id, p_department_id) $$;

-- Who hasn't acknowledged yet (for the poster and announcers).
create function core.announcement_not_acknowledged(p_id uuid)
returns table (employee_id uuid, full_name text, branch_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.first_name || ' ' || e.last_name, coalesce(b.name, 'Head office')
  from core.announcements a
  cross join lateral core.announcement_audience(a.branch_id, a.department_id) au(id)
  join hr.employees e on e.id = au.id
  left join core.branches b on b.id = e.branch_id
  where a.id = p_id and a.requires_ack
    and core.can_follow_announcement(a.posted_by, a.branch_id)
    and not exists (select 1 from core.announcement_acks k where k.announcement_id = a.id and k.employee_id = e.id)
  order by 3, 2
$$;

create view core.v_announcements with (security_invoker = true) as
select a.id, a.ref_no, a.kind, a.title, a.body, a.branch_id, a.department_id,
       case when a.branch_id is not null then b.name when a.department_id is not null then d.name else 'Everyone' end as audience,
       a.requires_ack, a.posted_by, p.full_name as posted_by_name, a.posted_at,
       mine.acknowledged_at as acknowledged_at,
       core.in_audience(a.branch_id, a.department_id) as for_me,
       core.can_follow_announcement(a.posted_by, a.branch_id) as can_follow,
       case when core.can_follow_announcement(a.posted_by, a.branch_id) then (select count(*) from core.announcement_acks k where k.announcement_id = a.id) end::integer as ack_count,
       case when core.can_follow_announcement(a.posted_by, a.branch_id) then core.announcement_audience_size(a.branch_id, a.department_id) end as audience_size
from core.announcements a
left join core.branches b on b.id = a.branch_id
left join core.departments d on d.id = a.department_id
left join hr.v_staff_names p on p.id = a.posted_by
left join core.announcement_acks mine on mine.announcement_id = a.id and mine.employee_id = hr.current_employee_id();

revoke all on core.v_announcements from anon, authenticated;
grant select on core.v_announcements to authenticated;
grant all on core.v_announcements to service_role;

-- ---------------------------------------------------------------------
-- What needs the current person's attention (dashboard and phone).
-- ---------------------------------------------------------------------
create function core.my_attention()
returns table (
  announcements_to_ack integer,      -- addressed to me, not acknowledged
  equipment_reports_open integer,    -- open or approved reports I can see (my own or my branches)
  equipment_requests_to_decide integer,
  equipment_needing_repair integer
)
language sql
stable
set search_path = ''
as $$
  select
    (select count(*) from core.v_announcements a where a.for_me and a.requires_ack and a.acknowledged_at is null)::integer,
    (select count(*) from core.equipment_reports r where r.status in ('open', 'approved'))::integer,
    (select count(*) from core.equipment_reports r where r.status = 'open' and r.request = 'replacement' and hr.has_permission('asset.approve'))::integer,
    (select count(*) from core.equipment q where q.status = 'in_use' and q.condition in ('needs_repair', 'broken', 'missing'))::integer
$$;

revoke all on function core.in_audience(uuid, uuid), core.can_follow_announcement(uuid, uuid), core.post_announcement(text, text, text, uuid, uuid, boolean),
  core.acknowledge_announcement(uuid), core.announcement_not_acknowledged(uuid), core.announcement_audience_size(uuid, uuid), core.my_attention() from public, anon;
grant execute on function core.in_audience(uuid, uuid), core.can_follow_announcement(uuid, uuid), core.post_announcement(text, text, text, uuid, uuid, boolean),
  core.acknowledge_announcement(uuid), core.announcement_not_acknowledged(uuid), core.announcement_audience_size(uuid, uuid), core.my_attention() to authenticated, service_role;
