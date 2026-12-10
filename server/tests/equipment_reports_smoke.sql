-- =====================================================================
-- Equipment reports and announcements smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/equipment_reports_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo    from auth.users where email = 'ceo@demo.local' \gset
select id as coo    from auth.users where email = 'coo@demo.local' \gset
select id as hro    from auth.users where email = 'hr@demo.local' \gset
select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as vendor from auth.users where email = 'vendor@demo.local' \gset
select id as kiosk  from auth.users where email = 'kiosk.attendant@demo.local' \gset
select id as fin    from auth.users where email = 'finance.staff@demo.local' \gset
select id as driver from auth.users where email = 'delivery.driver@demo.local' \gset
select set_config('test.valencia', (select id::text from core.branches where name = 'Valencia'), false),
       set_config('test.kalilangan', (select id::text from core.branches where name = 'Kalilangan'), false),
       set_config('test.fin', (select id::text from core.departments where code = 'FIN'), false),
       set_config('test.icebox', (select id::text from core.equipment where name = 'Ice box, 100 L'), false),
       set_config('test.incubator', (select id::text from core.equipment where name = 'Incubator No. 1'), false),
       set_config('test.scale', (select id::text from core.equipment where name = 'Weighing scale'), false),
       set_config('test.trays', (select id::text from core.supplies where name = 'Egg trays'), false);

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
create function pg_temp.s(k text) returns uuid language sql as $$ select current_setting('test.' || k)::uuid $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. A Valencia vendor reports the ice box: it needs repair, and they see their report
select pg_temp.as_user(:'vendor');
set role authenticated;
do $$
declare r record;
begin
  if not exists (select 1 from core.my_report_items() where id = pg_temp.s('icebox'))
     or not exists (select 1 from core.my_report_items() where id = pg_temp.s('trays'))
     or exists (select 1 from core.my_report_items() where id = pg_temp.s('incubator')) then
    raise exception 'FAIL: a Valencia vendor can report Valencia''s ice box and trays, not head office''s incubator';
  end if;
  perform set_config('test.r1', (core.report_equipment_problem('defective', 'replacement', pg_temp.s('icebox'), null, 'The lid doesn''t close; ice melts by noon')).id::text, false);
  select * into r from core.v_equipment_reports where id = pg_temp.s('r1');
  if r.ref_no !~ '^EQR-\d{4,}$' or r.equipment_name <> 'Ice box, 100 L' or r.status <> 'open' or not r.is_mine or r.can_resolve or r.can_decide then
    raise exception 'FAIL: EQR number, ice box named for the vendor, open, theirs, nothing to act on; got %', r;
  end if;
  if not pg_temp.refused(format('select core.report_equipment_problem(''damaged'', ''repair'', %L, null, ''x'')', pg_temp.s('incubator'))) then
    raise exception 'FAIL: a vendor can''t report head office''s incubator';
  end if;
  if not pg_temp.refused('select core.report_equipment_problem(''damaged'', ''none'', null, null, ''  '')') then
    raise exception 'FAIL: a report says what is wrong';
  end if;
  if not pg_temp.refused(format('select core.report_equipment_problem(''insufficient'', ''repair'', null, %L, ''x'')', pg_temp.s('trays'))) then
    raise exception 'FAIL: supplies aren''t repaired';
  end if;
  perform set_config('test.r2', (core.report_equipment_problem('insufficient', 'supplies', null, pg_temp.s('trays'), 'Down to 30 trays, need 100 more')).id::text, false);
end $$;
reset role;
do $$ begin
  if (select condition from core.equipment where id = pg_temp.s('icebox')) <> 'needs_repair' then
    raise exception 'FAIL: a defective ice box is marked needs repair';
  end if;
end $$;

-- 2. Kalilangan doesn't see Valencia's reports
select pg_temp.as_user(:'kiosk');
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_equipment_reports where branch_name = 'Valencia') then
    raise exception 'FAIL: the Kalilangan kiosk doesn''t see Valencia''s reports';
  end if;
end $$;
reset role;

-- 3. The Valencia manager handles supplies but waits for approval on the replacement
select pg_temp.as_user(:'mgr');
set role authenticated;
do $$
declare r record;
begin
  select * into r from core.v_equipment_reports where id = pg_temp.s('r1');
  if r.can_resolve or r.can_decide or r.reported_by_name <> 'Mario Castro' then
    raise exception 'FAIL: the manager sees Mario''s report but can''t resolve a replacement before approval; got %', r;
  end if;
  if not pg_temp.refused(format('select core.resolve_equipment_report(%L, ''Bought a new one'')', pg_temp.s('r1'))) then
    raise exception 'FAIL: a replacement waits for approval';
  end if;
  if not pg_temp.refused(format('select core.decide_equipment_request(%L, true)', pg_temp.s('r1'))) then
    raise exception 'FAIL: a branch manager doesn''t approve replacements';
  end if;
  perform core.resolve_equipment_report(pg_temp.s('r2'), '100 trays sent from the warehouse');
  if (select status from core.v_equipment_reports where id = pg_temp.s('r2')) <> 'resolved' then
    raise exception 'FAIL: the manager resolves the supplies request directly';
  end if;
  if not pg_temp.refused(format('select core.resolve_equipment_report(%L, ''again'')', pg_temp.s('r2'))) then
    raise exception 'FAIL: a resolved report stays resolved';
  end if;
end $$;
reset role;

-- 4. The COO approves; the manager records the replacement
select pg_temp.as_user(:'coo');
set role authenticated;
do $$ begin
  if (select equipment_requests_to_decide from core.my_attention()) < 1 then
    raise exception 'FAIL: the COO sees a request to decide';
  end if;
  if not pg_temp.refused(format('select core.decide_equipment_request(%L, false, null)', pg_temp.s('r1'))) then
    raise exception 'FAIL: turning a request down needs a reason';
  end if;
  perform core.decide_equipment_request(pg_temp.s('r1'), true, 'Buy the same 100 L model');
end $$;
reset role;
select pg_temp.as_user(:'mgr');
set role authenticated;
do $$
declare r record;
begin
  perform core.resolve_equipment_report(pg_temp.s('r1'), 'New ice box bought at Gaisano', 'good', 4200);
  select * into r from core.v_equipment_reports where id = pg_temp.s('r1');
  if (r.status, r.decided_by_name, r.resolution_cost, r.equipment_condition) is distinct from ('resolved', 'Rosa Aquino', 4200.00, 'good') then
    raise exception 'FAIL: approved by Rosa, replaced for ₱4,200, ice box good again; got %', r;
  end if;
end $$;
reset role;

-- 5. A driver at Valencia (no equipment rights) can still report; finance can't resolve
select pg_temp.as_user(:'driver');
set role authenticated;
do $$ begin
  perform set_config('test.r3', (core.report_equipment_problem('damaged', 'repair', pg_temp.s('scale'), null, 'Dropped it; the display cracked')).id::text, false);
  if (select count(*) from core.v_equipment_reports) <> 1 then
    raise exception 'FAIL: the driver sees only their own report';
  end if;
end $$;
reset role;
select pg_temp.as_user(:'fin');
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.resolve_equipment_report(%L, ''fixed'')', pg_temp.s('r3'))) then
    raise exception 'FAIL: finance staff don''t resolve equipment reports';
  end if;
end $$;
reset role;
select pg_temp.as_user(:'coo');
set role authenticated;
do $$ begin
  if not pg_temp.refused(format('select core.decide_equipment_request(%L, true)', pg_temp.s('r3')))
     or (select can_decide from core.v_equipment_reports where id = pg_temp.s('r3')) then
    raise exception 'FAIL: only replacements wait for the CEO or COO; the branch handles repairs';
  end if;
end $$;
reset role;

-- 6. Announcements: the CEO to everyone, the Valencia manager to Valencia, HR to finance
select pg_temp.as_user(:'ceo');
set role authenticated;
do $$ begin
  perform set_config('test.a1', (core.post_announcement('instruction', 'New price from Monday', 'Raw balut goes to ₱20 from Monday.')).id::text, false);
end $$;
reset role;
select pg_temp.as_user(:'mgr');
set role authenticated;
do $$ begin
  perform set_config('test.a2', (core.post_announcement('recognition', 'Thank you, Mario', 'Best sales this week.', pg_temp.s('valencia'))).id::text, false);
  if not pg_temp.refused(format('select core.post_announcement(''announcement'', ''x'', ''y'', %L)', pg_temp.s('kalilangan'))) then
    raise exception 'FAIL: the Valencia manager posts to Valencia only';
  end if;
  if not pg_temp.refused('select core.post_announcement(''announcement'', ''x'', ''y'')') then
    raise exception 'FAIL: the Valencia manager doesn''t post to everyone';
  end if;
end $$;
reset role;
select pg_temp.as_user(:'hro');
set role authenticated;
do $$ begin
  perform set_config('test.a3', (core.post_announcement('announcement', 'Payroll cut-off', 'Send timesheets by Friday.', null, pg_temp.s('fin'))).id::text, false);
end $$;
reset role;

select pg_temp.as_user(:'vendor');
set role authenticated;
do $$
declare a record;
begin
  if (select count(*) from core.v_announcements where id in (pg_temp.s('a1'), pg_temp.s('a2'))) <> 2 or exists (select 1 from core.v_announcements where id = pg_temp.s('a3')) then
    raise exception 'FAIL: the vendor sees the company and Valencia announcements, not finance''s';
  end if;
  select * into a from core.v_announcements where id = pg_temp.s('a1');
  if a.ref_no !~ '^ANN-\d{4,}$' or a.audience <> 'Everyone' or not a.for_me or a.acknowledged_at is not null or a.ack_count is not null or a.posted_by_name <> 'Juan Dela Cruz' then
    raise exception 'FAIL: ANN number, for everyone, not yet acknowledged, no counts for the vendor; got %', a;
  end if;
  if (select announcements_to_ack from core.my_attention()) < 2 then
    raise exception 'FAIL: the vendor has two announcements to acknowledge';
  end if;
  perform core.acknowledge_announcement(pg_temp.s('a1'));
  perform core.acknowledge_announcement(pg_temp.s('a1'));   -- twice is fine
  if (select acknowledged_at from core.v_announcements where id = pg_temp.s('a1')) is null then
    raise exception 'FAIL: acknowledged';
  end if;
  if exists (select 1 from core.announcement_not_acknowledged(pg_temp.s('a1'))) then
    raise exception 'FAIL: the vendor doesn''t see who else acknowledged';
  end if;
  if not pg_temp.refused(format('select core.acknowledge_announcement(%L)', pg_temp.s('a3'))) then
    raise exception 'FAIL: the vendor can''t acknowledge finance''s announcement';
  end if;
end $$;
reset role;

select pg_temp.as_user(:'kiosk');
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_announcements where id = pg_temp.s('a2')) then
    raise exception 'FAIL: Kalilangan doesn''t see Valencia''s announcement';
  end if;
end $$;
reset role;
select pg_temp.as_user(:'fin');
set role authenticated;
do $$ begin
  if not exists (select 1 from core.v_announcements where id = pg_temp.s('a3') and for_me) then
    raise exception 'FAIL: finance staff see the finance announcement';
  end if;
end $$;
reset role;

select pg_temp.as_user(:'ceo');
set role authenticated;
do $$
declare a record;
begin
  select * into a from core.v_announcements where id = pg_temp.s('a1');
  if a.ack_count <> 2 or a.audience_size < 10 then
    raise exception 'FAIL: the CEO (posting counts) and Mario acknowledged; got %', a;
  end if;
  if not exists (select 1 from core.announcement_not_acknowledged(pg_temp.s('a1')) where full_name = 'Pedro Reyes')
     or exists (select 1 from core.announcement_not_acknowledged(pg_temp.s('a1')) where full_name = 'Mario Castro') then
    raise exception 'FAIL: Pedro still to acknowledge, Mario done';
  end if;
  -- Valencia's thank-you: the CEO follows it too
  select * into a from core.v_announcements where id = pg_temp.s('a2');
  if a.audience <> 'Valencia' or a.ack_count <> 1 or a.for_me then
    raise exception 'FAIL: Valencia''s announcement (Pedro read his own), followed by the CEO, not addressed to him; got %', a;
  end if;
end $$;
reset role;
select pg_temp.as_user(:'driver');
set role authenticated;
do $$ begin
  if not pg_temp.refused('select core.post_announcement(''announcement'', ''x'', ''y'')') then
    raise exception 'FAIL: a driver doesn''t post announcements';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name in ('equipment_reports', 'announcements')) < 6 then
    raise exception 'FAIL: reports and announcements are audited';
  end if;
end $$;

\echo ALL EQUIPMENT REPORT AND ANNOUNCEMENT SMOKE CHECKS PASSED
rollback;
