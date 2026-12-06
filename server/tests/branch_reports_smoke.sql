-- =====================================================================
-- Branch daily report smoke test.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/branch_reports_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as mgr  from auth.users where email = 'valencia.manager@demo.local' \gset
select id as ceo  from auth.users where email = 'ceo@demo.local' \gset
select id as fin  from auth.users where email = 'finance.staff@demo.local' \gset
select id as kiosk from auth.users where email = 'kiosk.attendant@demo.local' \gset
select id as valstore from core.inventory_locations where name = 'Valencia store' \gset
select id as kalstore from core.inventory_locations where name = 'Kalilangan store' \gset
select id as kalkiosk from core.inventory_locations where name = 'Kalilangan public market kiosk' \gset
select set_config('test.valstore', :'valstore', false), set_config('test.kalstore', :'kalstore', false), set_config('test.kalkiosk', :'kalkiosk', false);

create function pg_temp.refused(sql text) returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  return true;
end $$;
create function pg_temp.today() returns date language sql as $$ select (core.manila_now())::date $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. The Valencia manager closes the day (seed: 3 sales ₱164, ₱18 refunded by GCash: cash ₱84, GCash ₱62)
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$
declare
  r core.branch_reports;
  v record;
begin
  r := core.submit_branch_report(current_setting('test.valstore')::uuid, pg_temp.today(), 80, 'Generator broke at 9 PM');
  if r.ref_no !~ '^BDR-\d{4,}$' or (r.sales, r.sales_total, r.refunded, r.cash_expected, r.gcash, r.cash_counted) is distinct from (3, 164.00, 18.00, 84.00, 62.00, 80.00) then
    raise exception 'FAIL: 3 sales, ₱164, ₱18 refunded, ₱84 cash expected, ₱62 GCash, ₱80 counted; got %', r;
  end if;
  select * into v from core.v_branch_reports where id = r.id;
  if v.cash_diff <> -4 or v.branch_name <> 'Valencia' then
    raise exception 'FAIL: ₱4 short at Valencia; got %', v;
  end if;
  if not exists (select 1 from jsonb_array_elements(v.stock) x where x ->> 'product_name' = 'Cooked balut' and (x ->> 'sold')::integer > 0) then
    raise exception 'FAIL: the report keeps the day''s stock, with cooked balut sold; got %', v.stock;
  end if;

  if not pg_temp.refused(format('select core.submit_branch_report(%L, %L, 80)', current_setting('test.valstore'), pg_temp.today())) then
    raise exception 'FAIL: one report per store per day';
  end if;
  if not pg_temp.refused(format('select core.submit_branch_report(%L, %L, 0)', current_setting('test.kalstore'), pg_temp.today())) then
    raise exception 'FAIL: the Valencia manager doesn''t close Kalilangan''s day';
  end if;
  if not pg_temp.refused(format('select core.submit_branch_report(%L, %L, 10)', current_setting('test.valstore'), pg_temp.today() + 1)) then
    raise exception 'FAIL: a report for tomorrow should be refused';
  end if;
  if not pg_temp.refused(format('select core.submit_branch_report(%L, %L, -1)', current_setting('test.valstore'), pg_temp.today() - 1)) then
    raise exception 'FAIL: negative cash should be refused';
  end if;
  -- A day with no sales still closes: nothing expected. (The seed closed yesterday already.)
  r := core.submit_branch_report(current_setting('test.valstore')::uuid, pg_temp.today() - 2, 0);
  if (r.sales, r.cash_expected) is distinct from (0, 0.00) then
    raise exception 'FAIL: two days ago had no counter sales; got %', r;
  end if;
end $$;
reset role;

-- 2. The CEO closes Kalilangan; a kiosk is not a store
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  perform core.submit_branch_report(current_setting('test.kalstore')::uuid, pg_temp.today(), 0);
  if not pg_temp.refused(format('select core.submit_branch_report(%L, %L, 0)', current_setting('test.kalkiosk'), pg_temp.today())) then
    raise exception 'FAIL: kiosks send a daily report from the phone, not this one';
  end if;
end $$;
reset role;

-- 3. Who sees which reports
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select count(*) from core.v_branch_reports) <> 3 or exists (select 1 from core.v_branch_reports where location_name = 'Kalilangan store') then
    raise exception 'FAIL: the Valencia manager sees Valencia''s three reports only';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'fin', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if (select count(*) from core.v_branch_reports) <> 4 then
    raise exception 'FAIL: finance sees every branch''s reports';
  end if;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', :'kiosk', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.v_branch_reports) then
    raise exception 'FAIL: a kiosk attendant sees no branch reports';
  end if;
  if not pg_temp.refused('update core.branch_reports set cash_counted = 1') then
    raise exception 'FAIL: reports must not be edited';
  end if;
end $$;
reset role;

do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'branch_reports' and action = 'INSERT') < 3 then
    raise exception 'FAIL: branch reports should be audited';
  end if;
end $$;

\echo ALL BRANCH REPORT SMOKE CHECKS PASSED
rollback;
