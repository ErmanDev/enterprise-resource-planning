-- =====================================================================
-- Employee ID photos smoke test: who adds, who opens, what is logged.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/id_photos_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as hr      from auth.users where email = 'hr@demo.local' \gset
select id as manager from auth.users where email = 'valencia.manager@demo.local' \gset
select id as vendor  from auth.users where email = 'vendor@demo.local' \gset
select id as driver  from auth.users where email = 'delivery.driver@demo.local' \gset
select set_config('test.emp', (select e.id::text from hr.employees e where e.auth_user_id = :'vendor'), false);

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
create function pg_temp.s(k text) returns text language sql as $$ select current_setting('test.' || k) $$;
grant execute on all functions in schema pg_temp to authenticated;

-- 1. HR adds the vendor's National ID with a front photo
select pg_temp.as_user(:'hr');
set role authenticated;
do $$
declare v_id uuid; v_cert uuid; v_gov uuid;
begin
  insert into hr.employee_documents (employee_id, doc_type, doc_number)
  values (pg_temp.s('emp')::uuid, 'national_id', '1234567890123456') returning id into v_id;
  perform set_config('test.doc', v_id::text, false);
  perform set_config('test.front', v_id || '/front-1.jpg', false);

  if not pg_temp.refused(format('select hr.attach_id_photo(%L, ''front'', %L)', v_id, pg_temp.s('front'))) then
    raise exception 'FAIL: a photo that was never uploaded can''t be attached';
  end if;
  insert into storage.objects (bucket_id, name) values ('employee-ids', pg_temp.s('front'));
  perform hr.attach_id_photo(v_id, 'front', pg_temp.s('front'));
  if not pg_temp.refused(format('select hr.attach_id_photo(%L, ''side'', %L)', v_id, pg_temp.s('front'))) then
    raise exception 'FAIL: only front or back';
  end if;
  if not pg_temp.refused(format('update hr.employee_documents set file_path = ''x'' where id = %L', v_id)) then
    raise exception 'FAIL: the path is only set by attach_id_photo';
  end if;

  insert into hr.employee_documents (employee_id, doc_type) values (pg_temp.s('emp')::uuid, 'contract') returning id into v_cert;
  insert into hr.employee_documents (employee_id, doc_type, doc_number, notes)
  values (pg_temp.s('emp')::uuid, 'government_id', '34-1234567-8', 'SSS / UMID ID') returning id into v_gov;
  perform set_config('test.gov', v_gov::text, false);
  insert into hr.employee_documents (employee_id, doc_type, doc_number) values (pg_temp.s('emp')::uuid, 'drivers_license', 'K01-TEST');
  if not pg_temp.refused(format('insert into storage.objects (bucket_id, name) values (''employee-ids'', %L)', v_cert || '/front.jpg')) then
    raise exception 'FAIL: photos are for IDs only';
  end if;

  -- 2. HR can't read it without opening it, and opening needs a reason
  if exists (select 1 from storage.objects where bucket_id = 'employee-ids' and name = pg_temp.s('front')) then
    raise exception 'FAIL: no photo before it is opened';
  end if;
  if not pg_temp.refused(format('select * from hr.open_id_photos(%L)', v_id)) then
    raise exception 'FAIL: someone else''s ID needs a reason';
  end if;
  if (select doc_number from hr.open_id_photos(v_id, 'SSS filing')) <> '1234567890123456' then
    raise exception 'FAIL: opening gives the number';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'employee-ids' and name = pg_temp.s('front')) then
    raise exception 'FAIL: readable after opening';
  end if;

  -- 3. A replaced photo can't be opened any more
  insert into storage.objects (bucket_id, name) values ('employee-ids', v_id || '/front-2.jpg');
  perform hr.attach_id_photo(v_id, 'front', v_id || '/front-2.jpg');
  if exists (select 1 from storage.objects where name = pg_temp.s('front')) then
    raise exception 'FAIL: the old photo is closed';
  end if;
end $$;
reset role;

-- The audit trail knows it happened, not the number; the log has the reason
do $$ begin
  if not exists (select 1 from audit.activity_log where table_name = 'employee_documents' and record_id = pg_temp.s('doc')) then
    raise exception 'FAIL: the change is in the audit trail';
  end if;
  if exists (select 1 from audit.activity_log where record_id = pg_temp.s('doc') and (new_data is not null or old_data is not null)) then
    raise exception 'FAIL: the audit trail must not hold the National ID';
  end if;
  if not exists (select 1 from audit.activity_log where record_id = pg_temp.s('gov'))
     or exists (select 1 from audit.activity_log where record_id = pg_temp.s('gov') and (new_data is not null or old_data is not null)) then
    raise exception 'FAIL: a government ID is in the audit trail without its number';
  end if;
  if not exists (select 1 from audit.sensitive_access_log where document_id = pg_temp.s('doc')::uuid and purpose = 'National ID: SSS filing') then
    raise exception 'FAIL: the opening is logged with its reason';
  end if;
end $$;

-- 4. The branch manager (document viewer of Valencia) sees other documents, not the National ID or government IDs
select pg_temp.as_user(:'manager');
set role authenticated;
do $$ begin
  if exists (select 1 from hr.employee_documents where id = pg_temp.s('doc')::uuid) then
    raise exception 'FAIL: the manager must not see the National ID';
  end if;
  if exists (select 1 from hr.employee_documents where doc_type = 'government_id')
     or not pg_temp.refused(format('select * from hr.open_id_photos(%L, ''curious'')', pg_temp.s('gov'))) then
    raise exception 'FAIL: the manager must not see government IDs';
  end if;
  if not exists (select 1 from hr.employee_documents where employee_id = pg_temp.s('emp')::uuid and doc_number = 'K01-TEST') then
    raise exception 'FAIL: the manager still sees a driver''s license';
  end if;
  if not exists (select 1 from hr.employee_documents where employee_id = pg_temp.s('emp')::uuid and doc_type = 'contract') then
    raise exception 'FAIL: the manager still sees other documents of the branch';
  end if;
  if not pg_temp.refused(format('select * from hr.open_id_photos(%L, ''curious'')', pg_temp.s('doc'))) then
    raise exception 'FAIL: the manager can''t open it';
  end if;
  if not pg_temp.refused(format('insert into storage.objects (bucket_id, name) values (''employee-ids'', %L)', pg_temp.s('doc') || '/x.jpg')) then
    raise exception 'FAIL: the manager can''t add photos';
  end if;
end $$;
reset role;

-- 5. The employee opens their own without a reason; a colleague sees nothing
select pg_temp.as_user(:'vendor');
set role authenticated;
do $$ begin
  perform * from hr.open_id_photos(pg_temp.s('doc')::uuid);
  if (select doc_number from hr.employee_documents where id = pg_temp.s('gov')::uuid) is distinct from '34-1234567-8' then
    raise exception 'FAIL: the employee sees their own government ID';
  end if;
  if (select count(*) from storage.objects where bucket_id = 'employee-ids' and name like pg_temp.s('doc') || '/%') <> 1 then
    raise exception 'FAIL: the employee reads their own photo';
  end if;
end $$;
reset role;

select pg_temp.as_user(:'driver');
set role authenticated;
do $$ begin
  if exists (select 1 from storage.objects where bucket_id = 'employee-ids')
     or exists (select 1 from hr.employee_documents where id = pg_temp.s('doc')::uuid)
     or not pg_temp.refused(format('select * from hr.open_id_photos(%L, ''x'')', pg_temp.s('doc'))) then
    raise exception 'FAIL: a colleague sees nothing';
  end if;
end $$;
reset role;

-- 6. After 10 minutes it has to be opened (and logged) again
update audit.sensitive_access_log set occurred_at = now() - interval '11 minutes' where document_id = pg_temp.s('doc')::uuid;
select pg_temp.as_user(:'hr');
set role authenticated;
do $$ begin
  if exists (select 1 from storage.objects where bucket_id = 'employee-ids' and name like pg_temp.s('doc') || '/%') then
    raise exception 'FAIL: closed again after 10 minutes';
  end if;
end $$;
reset role;

select 'ID photos smoke test passed' as result;
rollback;
