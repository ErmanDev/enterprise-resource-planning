-- =====================================================================
-- Messages show up at once, without refreshing.
--
-- Each employee has a private Realtime topic, inbox:<employee id>. When a
-- message is saved, every member of the conversation gets a ping there and
-- their app loads the new message. The ping has no message text: what a
-- person can read is still decided by the row policies on core.messages.
-- =====================================================================

create function core.ping_members()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- realtime.send() never fails the insert: without a ping the app still finds the message on its next check.
  perform realtime.send(jsonb_build_object('conversation_id', new.conversation_id), 'message', 'inbox:' || m.employee_id, true)
  from core.conversation_members m
  where m.conversation_id = new.conversation_id;
  return null;
end;
$$;
revoke all on function core.ping_members() from public, anon, authenticated;

create trigger messages_ping after insert on core.messages
  for each row execute function core.ping_members();

-- Staff listen to their own topic only. No insert policy: apps can't send pings themselves.
create policy inbox_listen on realtime.messages for select to authenticated
  using (extension = 'broadcast' and (select realtime.topic()) = 'inbox:' || (select hr.current_employee_id()));
