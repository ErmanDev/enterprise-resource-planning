-- =====================================================================
-- Progress on a task reaches the person who assigned it at once.
--
-- Replaces live_tasks' ping, which told only the assignee. Now both people
-- get one ping per change: when the task is given or edited, and for every
-- update (started, finished, a note). Same private inbox topic; the ping
-- still holds no task details.
-- =====================================================================

drop trigger tasks_ping on hr.tasks;
drop function hr.ping_assignee();

create function hr.ping_task_people()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task   uuid;
  v_people uuid[];
begin
  if tg_table_name = 'task_updates' then
    select t.id, array[t.assigned_to, t.assigned_by] into v_task, v_people from hr.tasks t where t.id = new.task_id;
  else
    v_task := new.id;
    v_people := array[new.assigned_to, new.assigned_by];
    if tg_op = 'UPDATE' then
      v_people := v_people || old.assigned_to;   -- given to someone else: it leaves the first person's list
    end if;
  end if;
  -- realtime.send() never fails the save: without a ping the apps still find the change on their next check.
  perform realtime.send(jsonb_build_object('task_id', v_task), 'task', 'inbox:' || p.id, true)
  from (select distinct unnest(v_people) as id) p
  where p.id is not null;
  return null;
end;
$$;
revoke all on function hr.ping_task_people() from public, anon, authenticated;

-- A status change always writes a task update, so the task itself pings only for its other columns.
create trigger tasks_ping after insert or update of title, details, assigned_to, decision_id, priority, due_on on hr.tasks
  for each row execute function hr.ping_task_people();
create trigger task_updates_ping after insert on hr.task_updates
  for each row execute function hr.ping_task_people();
