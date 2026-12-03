-- =====================================================================
-- Tasks (concept paper: Module 15, "My Tasks"; CEO dashboard
-- "outstanding employee tasks"). Managers assign work with a due date
-- and priority; the assignee reports progress with notes.
-- =====================================================================

create type hr.task_priority as enum ('low', 'normal', 'high', 'urgent');
create type hr.task_status   as enum ('todo', 'in_progress', 'done', 'cancelled');

create table hr.tasks (
  id           uuid primary key default gen_random_uuid(),
  ref_no       text not null unique,
  title        text not null check (length(btrim(title)) > 0),
  details      text,
  assigned_to  uuid not null references hr.employees (id),
  assigned_by  uuid references hr.employees (id),
  branch_id    uuid references core.branches (id),     -- the assignee's branch when assigned (scope)
  decision_id  uuid references core.decisions (id),    -- optional: the decision this task carries out
  priority     hr.task_priority not null default 'normal',
  due_on       date,
  status       hr.task_status not null default 'todo',
  completed_at timestamptz,
  created_at   timestamptz not null default now(),
  created_by   uuid references hr.employees (id),
  updated_at   timestamptz not null default now(),
  updated_by   uuid references hr.employees (id)
);
create index tasks_assignee_open_idx on hr.tasks (assigned_to, due_on) where status in ('todo', 'in_progress');
create index tasks_assigned_to_idx   on hr.tasks (assigned_to, created_at desc);
create index tasks_assigned_by_idx   on hr.tasks (assigned_by, created_at desc);
create index tasks_open_due_idx      on hr.tasks (due_on) where status in ('todo', 'in_progress');
create index tasks_branch_idx        on hr.tasks (branch_id);
create index tasks_decision_idx      on hr.tasks (decision_id);
create index tasks_status_idx        on hr.tasks (status);
create index tasks_created_by_idx    on hr.tasks (created_by);
create index tasks_updated_by_idx    on hr.tasks (updated_by);

create table hr.task_updates (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references hr.tasks (id),
  note        text,
  status_from hr.task_status,
  status_to   hr.task_status,
  created_at  timestamptz not null default now(),
  created_by  uuid references hr.employees (id),
  constraint task_updates_has_content check (note is not null or status_to is not null)
);
create index task_updates_task_idx       on hr.task_updates (task_id, created_at);
create index task_updates_created_by_idx on hr.task_updates (created_by);

create trigger tasks_ref_no  before insert on hr.tasks for each row execute function core.assign_ref_no('TASK');
create trigger tasks_stamp   before insert or update on hr.tasks for each row execute function core.stamp();
create trigger task_updates_stamp before insert on hr.task_updates for each row execute function core.stamp();
create trigger tasks_audit        after insert or update or delete on hr.tasks        for each row execute function audit.log_change();
create trigger task_updates_audit after insert or update or delete on hr.task_updates for each row execute function audit.log_change();

-- On assignment: the assigner is the caller, and the task takes the
-- assignee's branch, so branch-scoped managers are checked against it.
create function hr.prepare_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emp hr.employees;
begin
  select * into v_emp from hr.employees where id = new.assigned_to;
  if not found or v_emp.status <> 'active' then
    raise exception 'Tasks can only be assigned to active employees';
  end if;
  if tg_op = 'INSERT' then
    new.assigned_by := coalesce(hr.current_employee_id(), new.assigned_by);
    new.branch_id := v_emp.branch_id;
  elsif new.assigned_to is distinct from old.assigned_to then
    new.branch_id := v_emp.branch_id;   -- reassigned: scope follows the new person
  end if;
  return new;
end;
$$;
create trigger tasks_prepare before insert or update of assigned_to on hr.tasks
  for each row execute function hr.prepare_task();

-- ---------------------------------------------------------------------
-- Permission
-- ---------------------------------------------------------------------
insert into hr.permissions (code, description) values
  ('task.assign', 'Assign tasks to employees (company-wide or in assigned branch) and see their tasks');

insert into hr.role_permissions (role_id, permission_code)
select r.id, 'task.assign'
from hr.roles r
where r.code in ('ceo', 'coo', 'hr_officer', 'production_supervisor', 'procurement_supervisor',
                 'warehouse_supervisor', 'finance_supervisor', 'head_of_vendors', 'branch_manager');

-- ---------------------------------------------------------------------
-- Progress: the only way to change a task's status.
--   assignee: start, finish, reopen; assigner / task managers: anything,
--   including cancel.
-- ---------------------------------------------------------------------
create function hr.update_task(p_task_id uuid, p_note text default null, p_status hr.task_status default null)
returns hr.task_updates
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := hr.current_employee_id();
  v_task    hr.tasks;
  v_manager boolean;
  v_upd     hr.task_updates;
  v_change  boolean;
begin
  if v_me is null then
    raise exception 'Only active employees can update tasks' using errcode = '42501';
  end if;
  select * into v_task from hr.tasks where id = p_task_id for update;
  if not found then
    raise exception 'Task not found' using errcode = 'P0002';
  end if;

  v_manager := v_task.assigned_by = v_me or hr.has_permission('task.assign', v_task.branch_id);
  if not (v_manager or v_task.assigned_to = v_me) then
    raise exception 'Only the assignee or a manager can update this task' using errcode = '42501';
  end if;
  -- Nobody cancels work someone else gave them, whatever their own role.
  if p_status = 'cancelled'
     and (not v_manager or (v_task.assigned_to = v_me and v_task.assigned_by is distinct from v_me)) then
    raise exception 'Only the person who assigned it (or a manager) can cancel a task' using errcode = '42501';
  end if;

  v_change := p_status is not null and p_status <> v_task.status;
  if not v_change and coalesce(btrim(p_note), '') = '' then
    raise exception 'Write a note or change the status';
  end if;

  if v_change then
    update hr.tasks
       set status = p_status,
           completed_at = case when p_status = 'done' then now() end
     where id = v_task.id;
  end if;

  insert into hr.task_updates (task_id, note, status_from, status_to)
  values (v_task.id, nullif(btrim(p_note), ''),
          case when v_change then v_task.status end,
          case when v_change then p_status end)
  returning * into v_upd;
  return v_upd;
end;
$$;

-- ---------------------------------------------------------------------
-- Read models (security_invoker: RLS decides; names from the directory)
-- ---------------------------------------------------------------------
create view hr.v_tasks with (security_invoker = true) as
select t.id,
       t.ref_no,
       t.title,
       t.details,
       t.assigned_to,
       at.full_name                        as assigned_to_name,
       at.position_title                   as assigned_to_position,
       t.assigned_by,
       ab.full_name                        as assigned_by_name,
       t.branch_id,
       coalesce(b.name, 'Head office')     as branch_name,
       t.decision_id,
       d.ref_no                            as decision_ref_no,
       d.title                             as decision_title,
       t.priority,
       t.due_on,
       t.status,
       t.completed_at,
       t.created_at,
       (t.status in ('todo', 'in_progress') and t.due_on < current_date) as overdue,
       (select count(*) from hr.task_updates u where u.task_id = t.id)::int as update_count
from hr.tasks t
left join hr.v_staff_names at on at.id = t.assigned_to
left join hr.v_staff_names ab on ab.id = t.assigned_by
left join core.branches b     on b.id = t.branch_id
left join core.decisions d    on d.id = t.decision_id;

create view hr.v_task_updates with (security_invoker = true) as
select u.id,
       u.task_id,
       u.note,
       u.status_from,
       u.status_to,
       u.created_at,
       coalesce(e.full_name, 'System') as created_by_name
from hr.task_updates u
left join hr.v_staff_names e on e.id = u.created_by;

-- ---------------------------------------------------------------------
-- RLS and grants
-- ---------------------------------------------------------------------
alter table hr.tasks        enable row level security;
alter table hr.task_updates enable row level security;

create policy tasks_read on hr.tasks for select to authenticated
  using (
    assigned_to = (select hr.current_employee_id())
    or assigned_by = (select hr.current_employee_id())
    or (select hr.has_permission('task.assign'))
    or branch_id = any ((select hr.permitted_branch_ids('task.assign'))::uuid[])
  );
-- branch_id is set by the trigger from the assignee before this check runs
create policy tasks_assign on hr.tasks for insert to authenticated
  with check (
    (select hr.has_permission('task.assign'))
    or branch_id = any ((select hr.permitted_branch_ids('task.assign'))::uuid[])
  );
create policy tasks_edit on hr.tasks for update to authenticated
  using (
    assigned_by = (select hr.current_employee_id())
    or (select hr.has_permission('task.assign'))
    or branch_id = any ((select hr.permitted_branch_ids('task.assign'))::uuid[])
  )
  with check (
    (select hr.has_permission('task.assign'))
    or branch_id = any ((select hr.permitted_branch_ids('task.assign'))::uuid[])
  );

create policy task_updates_read on hr.task_updates for select to authenticated
  using (task_id in (select id from hr.tasks));

revoke all on hr.tasks, hr.task_updates from anon, authenticated;
grant select on hr.tasks, hr.task_updates, hr.v_tasks, hr.v_task_updates to authenticated;
-- status, assigner and branch are never written directly
grant insert (title, details, assigned_to, decision_id, priority, due_on) on hr.tasks to authenticated;
grant update (title, details, assigned_to, decision_id, priority, due_on) on hr.tasks to authenticated;

revoke all on function hr.update_task(uuid, text, hr.task_status) from public, anon;
grant execute on function hr.update_task(uuid, text, hr.task_status) to authenticated, service_role;

grant all on hr.tasks, hr.task_updates, hr.v_tasks, hr.v_task_updates to service_role;
