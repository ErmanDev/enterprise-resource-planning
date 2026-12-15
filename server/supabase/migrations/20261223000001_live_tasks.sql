-- =====================================================================
-- Tasks show up at once on the assignee's phone, without refreshing.
--
-- Same private topic as messages, inbox:<employee id> (see live_messages,
-- which also has the policy that lets staff listen to their own only). The
-- ping holds no task details: what a person can read is still decided by the
-- row policies on hr.tasks.
-- =====================================================================

create function hr.ping_assignee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- realtime.send() never fails the save: without a ping the app still finds the task on its next check.
  perform realtime.send(jsonb_build_object('task_id', new.id), 'task', 'inbox:' || new.assigned_to, true);
  if tg_op = 'UPDATE' and new.assigned_to is distinct from old.assigned_to then
    -- Given to someone else: it leaves the first person's list.
    perform realtime.send(jsonb_build_object('task_id', new.id), 'task', 'inbox:' || old.assigned_to, true);
  end if;
  return null;
end;
$$;
revoke all on function hr.ping_assignee() from public, anon, authenticated;

create trigger tasks_ping after insert or update on hr.tasks
  for each row execute function hr.ping_assignee();
