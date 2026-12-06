-- =====================================================================
-- Expenses smoke test: submit, receipts, approve / reject, who sees what.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/expenses_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as mgr    from auth.users where email = 'valencia.manager@demo.local' \gset
select id as finsup from auth.users where email = 'finance.supervisor@demo.local' \gset
select id as fin    from auth.users where email = 'finance.staff@demo.local' \gset
select id as whsup  from auth.users where email = 'warehouse.supervisor@demo.local' \gset
select id as driver from auth.users where email = 'delivery.driver@demo.local' \gset
select id as valencia from core.branches where name = 'Valencia' \gset
select id as kalilangan from core.branches where name = 'Kalilangan' \gset
select id as fuel from core.expense_categories where name = 'Firewood or cooking fuel' \gset
select id as power from core.expense_categories where name = 'Electricity' \gset
select set_config('test.valencia', :'valencia', false), set_config('test.kalilangan', :'kalilangan', false),
       set_config('test.fuel', :'fuel', false), set_config('test.power', :'power', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.today() returns date language sql as $$ select (core.manila_now())::date $$;
create function pg_temp.expense(ref text) returns uuid language sql security definer as $$ select id from core.expenses where ref_no = ref $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. The Valencia manager records two expenses for Valencia
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare e core.expenses;
begin
  if not pg_temp.refused(format('select core.submit_expense(pg_temp.today(), %L, %L, 100, ''x'', null, ''cash'')', current_setting('test.fuel'), current_setting('test.kalilangan'))) then
    raise exception 'FAIL: the Valencia manager doesn''t record for Kalilangan';
  end if;
  if not pg_temp.refused(format('select core.submit_expense(pg_temp.today(), %L, null, 100, ''x'', null, ''cash'')', current_setting('test.fuel'))) then
    raise exception 'FAIL: the Valencia manager doesn''t record for head office';
  end if;
  if not pg_temp.refused(format('select core.submit_expense(pg_temp.today() + 1, %L, %L, 100, ''x'', null, ''cash'')', current_setting('test.fuel'), current_setting('test.valencia'))) then
    raise exception 'FAIL: no future dates';
  end if;
  if not pg_temp.refused(format('select core.submit_expense(pg_temp.today(), %L, %L, 0, ''x'', null, ''cash'')', current_setting('test.fuel'), current_setting('test.valencia'))) then
    raise exception 'FAIL: amount must be more than zero';
  end if;
  e := core.submit_expense(pg_temp.today(), current_setting('test.fuel')::uuid, current_setting('test.valencia')::uuid, 450, 'Firewood for the pot', 'Market stall', 'cash');
  if e.ref_no !~ '^EXP-\d{4,}$' or e.status <> 'pending' then
    raise exception 'FAIL: an EXP number, waiting; got %', e;
  end if;
  perform set_config('test.e1', e.id::text, false);
  -- A receipt: upload into its folder, then attach
  insert into storage.objects (bucket_id, name) values ('receipts', e.id || '/firewood.jpg');
  if not pg_temp.refused(format('insert into storage.objects (bucket_id, name) values (''receipts'', ''%s/x.jpg'')', gen_random_uuid())) then
    raise exception 'FAIL: uploads go into the folder of your own expense';
  end if;
  if not pg_temp.refused(format('select core.attach_receipt(%L, %L)', e.id, e.id || '/missing.jpg')) then
    raise exception 'FAIL: attach only a file that was uploaded';
  end if;
  e := core.attach_receipt(e.id, e.id || '/firewood.jpg');
  if e.receipt_path is null then
    raise exception 'FAIL: the receipt is attached';
  end if;
  e := core.submit_expense(pg_temp.today() - 1, current_setting('test.fuel')::uuid, current_setting('test.valencia')::uuid, 300, 'More firewood', null, 'cash');
  perform set_config('test.e2', e.id::text, false);
  if not pg_temp.refused(format('select core.decide_expense(%L, true)', e.id)) then
    raise exception 'FAIL: a branch manager doesn''t approve';
  end if;
end $$;
reset role;

-- 2. Finance supervisor decides
select set_config('request.jwt.claims', json_build_object('sub', :'finsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  e core.expenses;
  v record;
begin
  select * into v from core.v_expenses where id = current_setting('test.e1')::uuid;
  if not v.can_decide or v.branch_name <> 'Valencia' or v.recorded_by <> 'Pedro Reyes' then
    raise exception 'FAIL: finance supervisor can decide Pedro''s Valencia expense; got %', v;
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'receipts' and name = current_setting('test.e1') || '/firewood.jpg') then
    raise exception 'FAIL: the approver can open the receipt';
  end if;
  if not pg_temp.refused(format('select core.decide_expense(%L, true)', current_setting('test.e2'))) then
    raise exception 'FAIL: no receipt and no reason: can''t be approved yet';
  end if;
  if not pg_temp.refused(format('select core.decide_expense(%L, false)', current_setting('test.e2'))) then
    raise exception 'FAIL: rejecting needs a reason';
  end if;
  e := core.decide_expense(current_setting('test.e1')::uuid, true);
  if e.status <> 'approved' then
    raise exception 'FAIL: approved';
  end if;
  e := core.decide_expense(current_setting('test.e2')::uuid, false, 'Same firewood as EXP above');
  if e.status <> 'rejected' then
    raise exception 'FAIL: rejected';
  end if;
  if not pg_temp.refused(format('select core.decide_expense(%L, false, ''x'')', current_setting('test.e1'))) then
    raise exception 'FAIL: decided once';
  end if;
  -- Their own expense goes to someone else
  e := core.submit_expense(pg_temp.today(), current_setting('test.power')::uuid, null, 3250, 'November electricity', 'BUSECO', 'bank', 'Bill to follow');
  perform set_config('test.e3', e.id::text, false);
  if not pg_temp.refused(format('select core.decide_expense(%L, true)', e.id)) then
    raise exception 'FAIL: nobody approves their own expense';
  end if;
  if (select approved from core.expense_totals(pg_temp.today() - 1, pg_temp.today()) where branch_name = 'Valencia' and category_name = 'Firewood or cooking fuel') < 450 then
    raise exception 'FAIL: Valencia''s approved firewood counts ₱450';
  end if;
end $$;
reset role;

-- 3. Who sees what
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not exists (select 1 from core.v_expenses where id = current_setting('test.e3')::uuid) then
    raise exception 'FAIL: finance staff see every expense';
  end if;
  if not pg_temp.refused(format('select core.decide_expense(%L, true)', current_setting('test.e3'))) then
    raise exception 'FAIL: finance staff don''t approve';
  end if;
  if not pg_temp.refused(format('select core.cancel_expense(%L)', current_setting('test.e3'))) then
    raise exception 'FAIL: only the submitter cancels';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_expenses where id = current_setting('test.e3')::uuid) then
    raise exception 'FAIL: the Valencia manager doesn''t see head-office expenses';
  end if;
  if (select count(*) from core.v_expenses where id in (current_setting('test.e1')::uuid, current_setting('test.e2')::uuid)) <> 2 then
    raise exception 'FAIL: the Valencia manager sees Valencia''s expenses';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'driver', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_expenses) or exists (select 1 from storage.objects where bucket_id = 'receipts') then
    raise exception 'FAIL: a driver sees no expenses or receipts';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'finsup', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare e core.expenses;
begin
  e := core.cancel_expense(current_setting('test.e3')::uuid);
  if e.status <> 'cancelled' then
    raise exception 'FAIL: the submitter cancels a waiting expense';
  end if;
  insert into core.expense_categories (name) values ('Ice');
  if not pg_temp.refused('insert into core.expense_categories (name) values ('' ice '')') then
    raise exception 'FAIL: category names are unique';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'expenses') < 6 then
    raise exception 'FAIL: expenses are audited';
  end if;
end $$;

\echo ALL EXPENSE SMOKE CHECKS PASSED
rollback;
