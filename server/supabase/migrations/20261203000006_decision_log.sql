-- =====================================================================
-- Decision log (concept paper, section 7H): "institutional memory".
-- Every important management decision has a date, a responsible person,
-- an explanation and a status, plus a timeline of progress notes.
-- =====================================================================

create type core.decision_category as enum
  ('pricing', 'branch', 'staffing', 'equipment', 'supplier', 'production', 'policy', 'finance', 'other');
create type core.decision_status as enum ('open', 'in_progress', 'done', 'cancelled');
-- leadership: management only; all_staff: every active employee can read it (e.g. a company rule)
create type core.decision_visibility as enum ('leadership', 'all_staff');

create table core.decisions (
  id               uuid primary key default gen_random_uuid(),
  ref_no           text not null unique,
  business_unit_id uuid not null references core.business_units (id),
  title            text not null check (length(btrim(title)) > 0),
  category         core.decision_category not null,
  decision         text not null check (length(btrim(decision)) > 0),   -- what was decided
  reason           text,                                                  -- why
  decided_on       date not null default current_date,
  decided_by       uuid references hr.employees (id),
  branch_id        uuid references core.branches (id),                    -- null = whole company
  owner_id         uuid references hr.employees (id),                     -- who carries it out
  due_on           date,
  status           core.decision_status not null default 'open',
  visibility       core.decision_visibility not null default 'leadership',
  created_at       timestamptz not null default now(),
  created_by       uuid references hr.employees (id),
  updated_at       timestamptz not null default now(),
  updated_by       uuid references hr.employees (id),
  constraint decisions_due_after_decided check (due_on is null or due_on >= decided_on)
);
create index decisions_decided_on_idx   on core.decisions (decided_on desc);
create index decisions_open_due_idx     on core.decisions (due_on) where status in ('open', 'in_progress');
create index decisions_status_idx       on core.decisions (status);
create index decisions_category_idx     on core.decisions (category);
create index decisions_business_unit_idx on core.decisions (business_unit_id);
create index decisions_branch_idx       on core.decisions (branch_id);
create index decisions_owner_idx        on core.decisions (owner_id);
create index decisions_decided_by_idx   on core.decisions (decided_by);
create index decisions_created_by_idx   on core.decisions (created_by);
create index decisions_updated_by_idx   on core.decisions (updated_by);

create table core.decision_notes (
  id          uuid primary key default gen_random_uuid(),
  decision_id uuid not null references core.decisions (id),
  note        text not null check (length(btrim(note)) > 0),
  status_from core.decision_status,
  status_to   core.decision_status,
  created_at  timestamptz not null default now(),
  created_by  uuid references hr.employees (id)
);
create index decision_notes_decision_idx   on core.decision_notes (decision_id, created_at);
create index decision_notes_created_by_idx on core.decision_notes (created_by);

-- ref numbers, stamps, audit
create trigger decisions_ref_no before insert on core.decisions for each row execute function core.assign_ref_no('DEC');
create trigger decisions_stamp  before insert or update on core.decisions for each row execute function core.stamp();
create trigger decision_notes_stamp before insert on core.decision_notes for each row execute function core.stamp();
create trigger decisions_audit      after insert or update or delete on core.decisions      for each row execute function audit.log_change();
create trigger decision_notes_audit after insert or update or delete on core.decision_notes for each row execute function audit.log_change();

-- The person recording is the decider unless they name someone else.
create function core.default_decided_by()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.decided_by is null then
    new.decided_by := hr.current_employee_id();
  end if;
  return new;
end;
$$;
create trigger decisions_default_decided_by before insert on core.decisions
  for each row execute function core.default_decided_by();

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
insert into hr.permissions (code, description) values
  ('decision.record', 'Record management decisions and update their progress'),
  ('decision.view',   'View leadership decisions (company-wide or for assigned branch)');

insert into hr.role_permissions (role_id, permission_code)
select r.id, m.permission_code
from (values
  ('ceo', 'decision.record'), ('ceo', 'decision.view'),
  ('coo', 'decision.record'), ('coo', 'decision.view'),
  ('hr_officer', 'decision.view'),
  ('finance_supervisor', 'decision.view'),
  ('branch_manager', 'decision.view')
) as m (role_code, permission_code)
join hr.roles r on r.code = m.role_code;

-- ---------------------------------------------------------------------
-- Progress notes: the only way to change a decision's status, so every
-- status change carries an explanation.
-- ---------------------------------------------------------------------
create function core.add_decision_note(
  p_decision_id uuid,
  p_note        text,
  p_status      core.decision_status default null
)
returns core.decision_notes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me   uuid := hr.current_employee_id();
  v_dec  core.decisions;
  v_note core.decision_notes;
begin
  if v_me is null then
    raise exception 'Only active employees can update decisions' using errcode = '42501';
  end if;
  select * into v_dec from core.decisions where id = p_decision_id for update;
  if not found then
    raise exception 'Decision not found' using errcode = 'P0002';
  end if;
  if not (hr.has_permission('decision.record') or v_dec.owner_id = v_me) then
    raise exception 'Only management or the person carrying it out can update this decision' using errcode = '42501';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Write a short note about the progress';
  end if;

  if p_status is not null and p_status <> v_dec.status then
    update core.decisions set status = p_status where id = v_dec.id;
  end if;

  insert into core.decision_notes (decision_id, note, status_from, status_to)
  values (v_dec.id, btrim(p_note),
          case when p_status is not null and p_status <> v_dec.status then v_dec.status end,
          case when p_status is not null and p_status <> v_dec.status then p_status end)
  returning * into v_note;
  return v_note;
end;
$$;

-- ---------------------------------------------------------------------
-- Read model with names (security_invoker: RLS decides what is visible)
-- ---------------------------------------------------------------------
create view core.v_decisions with (security_invoker = true) as
select d.id,
       d.ref_no,
       d.title,
       d.category,
       d.decision,
       d.reason,
       d.decided_on,
       d.decided_by,
       db.first_name || ' ' || db.last_name as decided_by_name,
       d.branch_id,
       coalesce(b.name, 'Whole company')    as branch_name,
       d.owner_id,
       ow.first_name || ' ' || ow.last_name as owner_name,
       d.due_on,
       d.status,
       d.visibility,
       d.created_at,
       d.updated_at,
       (d.status in ('open', 'in_progress') and d.due_on < current_date) as overdue,
       (select count(*) from core.decision_notes n where n.decision_id = d.id)::int as note_count
from core.decisions d
left join hr.employees db  on db.id = d.decided_by
left join hr.employees ow  on ow.id = d.owner_id
left join core.branches b  on b.id = d.branch_id;

create view core.v_decision_notes with (security_invoker = true) as
select n.id,
       n.decision_id,
       n.note,
       n.status_from,
       n.status_to,
       n.created_at,
       n.created_by,
       coalesce(e.first_name || ' ' || e.last_name, 'System') as created_by_name
from core.decision_notes n
left join hr.employees e on e.id = n.created_by;

-- ---------------------------------------------------------------------
-- Row level security and grants
-- ---------------------------------------------------------------------
alter table core.decisions      enable row level security;
alter table core.decision_notes enable row level security;

create policy decisions_read on core.decisions for select to authenticated
  using (
    (visibility = 'all_staff' and (select hr.current_employee_id()) is not null)
    or (select hr.has_permission('decision.view'))
    or (select hr.has_permission('decision.record'))
    or branch_id = any ((select hr.permitted_branch_ids('decision.view'))::uuid[])
    or owner_id = (select hr.current_employee_id())
  );
create policy decisions_record on core.decisions for insert to authenticated
  with check ((select hr.has_permission('decision.record')));
create policy decisions_edit on core.decisions for update to authenticated
  using ((select hr.has_permission('decision.record')))
  with check ((select hr.has_permission('decision.record')));

create policy decision_notes_read on core.decision_notes for select to authenticated
  using (decision_id in (select id from core.decisions));

revoke all on core.decisions, core.decision_notes from anon, authenticated;
grant select on core.decisions, core.decision_notes, core.v_decisions, core.v_decision_notes to authenticated;
-- status is set on insert, then only through core.add_decision_note()
grant insert (business_unit_id, title, category, decision, reason, decided_on, decided_by, branch_id,
              owner_id, due_on, status, visibility)
  on core.decisions to authenticated;
grant update (title, category, decision, reason, decided_on, branch_id, owner_id, due_on, visibility)
  on core.decisions to authenticated;

revoke all on function core.add_decision_note(uuid, text, core.decision_status) from public, anon;
grant execute on function core.add_decision_note(uuid, text, core.decision_status) to authenticated, service_role;

grant all on core.decisions, core.decision_notes, core.v_decisions, core.v_decision_notes to service_role;
