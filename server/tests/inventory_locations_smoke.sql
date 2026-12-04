-- =====================================================================
-- Inventory locations smoke test. Run against the seeded local DB
-- (npx supabase db reset && pnpm seed:demo), as the demo CEO and Valencia manager:
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/inventory_locations_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

select id as ceo from auth.users where email = 'ceo@demo.local' \gset
select id as mgr from auth.users where email = 'valencia.manager@demo.local' \gset
select id as valencia from core.branches where name = 'Valencia' \gset
select id as kibawe from core.branches where name = 'Kibawe' \gset
select id as ana from hr.employees where first_name = 'Ana' and last_name = 'Lopez' \gset
select id as ella from hr.employees where first_name = 'Ella' and last_name = 'Garcia' \gset
select set_config('test.valencia', :'valencia', false), set_config('test.kibawe', :'kibawe', false),
       set_config('test.ana', :'ana', false), set_config('test.ella', :'ella', false);

-- 1. CEO: central locations, refusals of bad shapes
select set_config('request.jwt.claims', json_build_object('sub', :'ceo', 'role', 'authenticated')::text, false);
set role authenticated;

insert into core.inventory_locations (name, kind) values ('Test cold room', 'warehouse')
returning id as loc, ref_no as loc_ref \gset
\echo Location created: :loc_ref
select set_config('test.loc', :'loc', false);

do $$ begin
  begin
    insert into core.inventory_locations (name, kind) values ('  test COLD room ', 'cooking');
    raise exception 'FAIL: duplicate location name should be refused';
  exception when unique_violation then null;
  end;
  begin
    insert into core.inventory_locations (name, kind) values ('Floating kiosk', 'kiosk');
    raise exception 'FAIL: a kiosk needs a branch';
  exception when check_violation then null;
  end;
  begin
    insert into core.inventory_locations (name, kind, branch_id) values ('Nobody', 'vendor', current_setting('test.valencia')::uuid);
    raise exception 'FAIL: a vendor location needs the vendor';
  exception when check_violation then null;
  end;
  begin
    -- Ella is still pending approval
    insert into core.inventory_locations (name, kind, branch_id, employee_id)
    values ('Ella route', 'vendor', current_setting('test.valencia')::uuid, current_setting('test.ella')::uuid);
    raise exception 'FAIL: a pending employee should not get a vendor location';
  exception when others then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  begin
    -- Ana already has the seeded vendor location
    insert into core.inventory_locations (name, kind, branch_id, employee_id)
    values ('Ana second bag', 'vendor', current_setting('test.valencia')::uuid, current_setting('test.ana')::uuid);
    raise exception 'FAIL: one open location per vendor';
  exception when unique_violation then null;
  end;
  begin
    update core.inventory_locations set kind = 'cooking' where id = current_setting('test.loc')::uuid;
    raise exception 'FAIL: kind must not change';
  exception when insufficient_privilege then null;
  end;
  begin
    update core.inventory_locations set branch_id = current_setting('test.valencia')::uuid where id = current_setting('test.loc')::uuid;
    raise exception 'FAIL: branch must not change';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from core.inventory_locations where id = current_setting('test.loc')::uuid;
    raise exception 'FAIL: locations must not be deletable';
  exception when insufficient_privilege then null;
  end;
end $$;

update core.inventory_locations set name = 'Test cold room A', is_active = false where id = :'loc';
reset role;

-- 2. Valencia manager: own branch yes, other branches and central no
select set_config('request.jwt.claims', json_build_object('sub', :'mgr', 'role', 'authenticated')::text, false);
set role authenticated;

insert into core.inventory_locations (name, kind, branch_id) values ('Valencia terminal kiosk', 'kiosk', :'valencia');

do $$ begin
  if (select count(*) from core.v_inventory_locations) < 10 then
    raise exception 'FAIL: staff should see every location';
  end if;
  if (select vendor_name from core.v_inventory_locations where employee_id = current_setting('test.ana')::uuid) <> 'Ana Lopez' then
    raise exception 'FAIL: vendor location should show the vendor name';
  end if;
  begin
    insert into core.inventory_locations (name, kind, branch_id) values ('Kibawe kiosk', 'kiosk', current_setting('test.kibawe')::uuid);
    raise exception 'FAIL: manager should not add locations in another branch';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into core.inventory_locations (name, kind) values ('Manager warehouse', 'warehouse');
    raise exception 'FAIL: manager should not add central locations';
  exception when insufficient_privilege then null;
  end;
  update core.inventory_locations set name = 'Hacked' where name = 'Main warehouse';
  if exists (select 1 from core.inventory_locations where name = 'Hacked') then
    raise exception 'FAIL: manager should not rename central locations';
  end if;
end $$;
reset role;

-- 3. Every change is in the audit log
do $$ begin
  if (select count(*) from audit.activity_log where table_name = 'inventory_locations'
        and record_id = current_setting('test.loc')) <> 2 then
    raise exception 'FAIL: add and edit should both be audited';
  end if;
end $$;

\echo ALL INVENTORY LOCATION SMOKE CHECKS PASSED
rollback;
