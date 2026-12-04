-- =====================================================================
-- Suppliers smoke test. Run against the seeded local DB
-- (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/suppliers_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo       from auth.users where email = 'ceo@demo.local' \gset
select id as proc      from auth.users where email = 'procurement.supervisor@demo.local' \gset
select id as collector from auth.users where email = 'egg.collector@demo.local' \gset
select id as mgr       from auth.users where email = 'valencia.manager@demo.local' \gset
select id as vendor    from auth.users where email = 'vendor@demo.local' \gset

-- 1. CEO adds a supplier; bad shapes are refused
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;

insert into core.suppliers (name, contact_person, mobile, province, egg_source)
values ('Test duck farm', 'Nora Test', '09171234567', 'Bukidnon', 'Own duck farm')
returning id as sup, ref_no as sup_ref \gset
\echo Supplier created: :sup_ref
select set_config('test.sup', :'sup', false);

do $$ begin
  begin
    insert into core.suppliers (name) values ('  TEST duck FARM ');
    raise exception 'FAIL: duplicate supplier name should be refused';
  exception when unique_violation then null;
  end;
  begin
    insert into core.suppliers (name, mobile) values ('Bad number farm', '12-34');
    raise exception 'FAIL: malformed mobile should be refused';
  exception when check_violation then null;
  end;
  begin
    delete from core.suppliers where id = current_setting('test.sup')::uuid;
    raise exception 'FAIL: suppliers must not be deletable';
  exception when insufficient_privilege then null;
  end;
  begin
    update core.suppliers set ref_no = 'SUP-9999' where id = current_setting('test.sup')::uuid;
    raise exception 'FAIL: reference number must not change';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 2. Procurement supervisor edits and deactivates
select set_config('request.jwt.claims', json_build_object('sub', :'proc', 'role', 'authenticated')::text, false);
set role authenticated;
update core.suppliers set delivery_schedule = 'Tue and Fri mornings', is_active = false where id = :'sup';
do $$ begin
  if (select delivery_schedule from core.suppliers where id = current_setting('test.sup')::uuid) is distinct from 'Tue and Fri mornings' then
    raise exception 'FAIL: procurement supervisor should be able to edit';
  end if;
end $$;
reset role;

-- 3. Egg collector reads but can't change; branch manager and vendor see nothing
select set_config('request.jwt.claims', json_build_object('sub', :'collector', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if not exists (select 1 from core.suppliers where id = current_setting('test.sup')::uuid) then
    raise exception 'FAIL: egg collector should see suppliers';
  end if;
  begin
    insert into core.suppliers (name) values ('Collector farm');
    raise exception 'FAIL: egg collector should not add suppliers';
  exception when insufficient_privilege then null;
  end;
  update core.suppliers set notes = 'changed' where id = current_setting('test.sup')::uuid;
  if (select notes from core.suppliers where id = current_setting('test.sup')::uuid) is not null then
    raise exception 'FAIL: egg collector should not edit suppliers';
  end if;
end $$;
reset role;

select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.suppliers) then raise exception 'FAIL: branch manager should not see suppliers'; end if;
end $$;
reset role;

select set_config('request.jwt.claims', json_build_object('sub', :'vendor', 'role', 'authenticated')::text, false);
set role authenticated;
do $$ begin
  if exists (select 1 from core.suppliers) then raise exception 'FAIL: vendor should not see suppliers'; end if;
end $$;
reset role;

-- 4. Add and both edits are in the audit log
do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'suppliers'
        and record_id = current_setting('test.sup')) <> 2 then
    raise exception 'FAIL: add and edit should be audited';
  end if;
end $$;

\echo ALL SUPPLIER SMOKE CHECKS PASSED
rollback;
