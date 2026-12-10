-- =====================================================================
-- Concerns and feedback (sprint plan M17, Sprint 27): any employee raises
-- a concern, question, suggestion or feedback; management answers in a
-- thread and records how it was resolved.
--
-- A concern goes to whoever reviews concerns for the employee's branch
-- (concern.review: the branch manager for their branch, the CEO and COO
-- everywhere). A confidential one (HR or disciplinary) is seen only by
-- concern.confidential holders (CEO, COO, HR officer). If the employee
-- answers a resolved concern, it opens again.
-- =====================================================================

create sequence core.concern_ref_seq;

create table core.concerns (
  id              uuid primary key default gen_random_uuid(),
  ref_no          text not null unique default core.format_ref('CON', nextval('core.concern_ref_seq')),
  kind            text not null default 'concern' check (kind in ('concern', 'question', 'suggestion', 'feedback')),
  subject         text not null check (btrim(subject) <> ''),
  body            text not null check (btrim(body) <> ''),
  is_confidential boolean not null default false,
  branch_id       uuid references core.branches (id),   -- the employee's branch; null = head office
  status          text not null default 'open' check (status in ('open', 'in_review', 'resolved')),
  submitted_by    uuid not null references hr.employees (id),
  submitted_at    timestamptz not null default clock_timestamp(),
  last_activity_at timestamptz not null default clock_timestamp(),
  resolved_by     uuid references hr.employees (id),
  resolved_at     timestamptz,
  resolution_note text
);
create index concerns_open_idx      on core.concerns (last_activity_at desc) where status <> 'resolved';
create index concerns_branch_idx    on core.concerns (branch_id, last_activity_at desc);
create index concerns_submitter_idx on core.concerns (submitted_by, last_activity_at desc);
create index concerns_resolver_idx  on core.concerns (resolved_by);
create trigger concerns_audit after insert or update or delete on core.concerns for each row execute function audit.log_change();

create table core.concern_replies (
  id         bigint generated always as identity primary key,
  concern_id uuid not null references core.concerns (id),
  author_id  uuid not null references hr.employees (id),
  body       text not null check (btrim(body) <> ''),
  created_at timestamptz not null default clock_timestamp()
);
create index concern_replies_concern_idx on core.concern_replies (concern_id, id);
create index concern_replies_author_idx  on core.concern_replies (author_id);
create trigger concern_replies_audit after insert or update or delete on core.concern_replies for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('concern.review', 'Answer and resolve staff concerns and feedback'),
  ('concern.confidential', 'See confidential (HR or disciplinary) concerns');
insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'concern.review'), ('coo', 'concern.review'), ('branch_manager', 'concern.review'),
  ('ceo', 'concern.confidential'), ('coo', 'concern.confidential'), ('hr_officer', 'concern.confidential')
) as p (role_code, code) on p.role_code = r.code;

-- Can the current employee review this concern? A confidential one: CEO, COO, HR officer only.
create function core.can_review_concern(p_branch_id uuid, p_confidential boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_confidential then hr.has_permission('concern.confidential')
              else hr.has_permission('concern.review', p_branch_id) end
$$;

alter table core.concerns enable row level security;
create policy concerns_read on core.concerns for select to authenticated
  using (submitted_by = hr.current_employee_id() or core.can_review_concern(branch_id, is_confidential));
revoke all on core.concerns from anon, authenticated;
grant select on core.concerns to authenticated;
grant all on core.concerns to service_role;

alter table core.concern_replies enable row level security;
create policy concern_replies_read on core.concern_replies for select to authenticated
  using (exists (select 1 from core.concerns c where c.id = concern_id));
revoke all on core.concern_replies from anon, authenticated;
grant select on core.concern_replies to authenticated;
grant all on core.concern_replies to service_role;

create function core.submit_concern(p_kind text, p_subject text, p_body text, p_confidential boolean default false)
returns core.concerns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.concerns;
begin
  if v_me is null then
    raise exception 'Only staff can raise concerns' using errcode = '42501';
  end if;
  if nullif(btrim(p_subject), '') is null or nullif(btrim(p_body), '') is null then
    raise exception 'Write a subject and the details';
  end if;
  insert into core.concerns (kind, subject, body, is_confidential, branch_id, submitted_by)
  values (coalesce(p_kind, 'concern'), btrim(p_subject), btrim(p_body), coalesce(p_confidential, false),
          (select branch_id from hr.employees where id = v_me), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

-- The employee or a reviewer answers. A reviewer's answer puts an open
-- concern in review; the employee answering a resolved one opens it again.
create function core.reply_to_concern(p_id uuid, p_body text)
returns core.concerns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := hr.current_employee_id();
  v_row    core.concerns;
  v_review boolean;
begin
  select * into v_row from core.concerns where id = p_id for update;
  if not found then
    raise exception 'Concern not found';
  end if;
  v_review := core.can_review_concern(v_row.branch_id, v_row.is_confidential);
  if v_me is null or (v_row.submitted_by <> v_me and not v_review) then
    raise exception 'Concern not found' using errcode = '42501';
  end if;
  if nullif(btrim(p_body), '') is null then
    raise exception 'Write your answer';
  end if;
  insert into core.concern_replies (concern_id, author_id, body) values (p_id, v_me, btrim(p_body));
  update core.concerns
  set last_activity_at = clock_timestamp(),
      status = case
        when v_row.submitted_by = v_me and status = 'resolved' then 'open'
        when v_row.submitted_by <> v_me and status = 'open' then 'in_review'
        else status end,
      resolved_by = case when v_row.submitted_by = v_me and status = 'resolved' then null else resolved_by end,
      resolved_at = case when v_row.submitted_by = v_me and status = 'resolved' then null else resolved_at end
  where id = p_id returning * into v_row;
  return v_row;
end;
$$;

-- A reviewer resolves a concern with what was decided or done.
create function core.resolve_concern(p_id uuid, p_note text)
returns core.concerns
language plpgsql
security definer
set search_path = ''
as $$
declare v_row core.concerns;
begin
  select * into v_row from core.concerns where id = p_id for update;
  if not found then
    raise exception 'Concern not found';
  end if;
  if hr.current_employee_id() is null or not core.can_review_concern(v_row.branch_id, v_row.is_confidential) or v_row.submitted_by = hr.current_employee_id() then
    raise exception 'You can''t resolve this concern' using errcode = '42501';
  end if;
  if v_row.status = 'resolved' then
    raise exception '% is already resolved', v_row.ref_no;
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'Say what was decided or done';
  end if;
  update core.concerns
  set status = 'resolved', resolved_by = hr.current_employee_id(), resolved_at = clock_timestamp(),
      resolution_note = btrim(p_note), last_activity_at = clock_timestamp()
  where id = p_id returning * into v_row;
  return v_row;
end;
$$;

create view core.v_concerns with (security_invoker = true) as
select c.id, c.ref_no, c.kind, c.subject, c.body, c.is_confidential, c.status,
       c.branch_id, coalesce(b.name, 'Head office') as branch_name,
       c.submitted_by, s.full_name as submitted_by_name, c.submitted_at, c.last_activity_at,
       r.full_name as resolved_by_name, c.resolved_at, c.resolution_note,
       (select count(*) from core.concern_replies x where x.concern_id = c.id)::integer as reply_count,
       c.submitted_by = hr.current_employee_id() as is_mine,
       c.submitted_by <> hr.current_employee_id() and core.can_review_concern(c.branch_id, c.is_confidential) as can_review
from core.concerns c
left join core.branches b on b.id = c.branch_id
left join hr.v_staff_names s on s.id = c.submitted_by
left join hr.v_staff_names r on r.id = c.resolved_by;

create view core.v_concern_replies with (security_invoker = true) as
select x.id, x.concern_id, x.body, x.created_at, x.author_id, a.full_name as author_name,
       x.author_id = hr.current_employee_id() as is_mine
from core.concern_replies x
left join hr.v_staff_names a on a.id = x.author_id;

revoke all on core.v_concerns, core.v_concern_replies from anon, authenticated;
grant select on core.v_concerns, core.v_concern_replies to authenticated;
grant all on core.v_concerns, core.v_concern_replies to service_role;

revoke all on function core.can_review_concern(uuid, boolean), core.submit_concern(text, text, text, boolean),
  core.reply_to_concern(uuid, text), core.resolve_concern(uuid, text) from public, anon;
grant execute on function core.can_review_concern(uuid, boolean), core.submit_concern(text, text, text, boolean),
  core.reply_to_concern(uuid, text), core.resolve_concern(uuid, text) to authenticated, service_role;
