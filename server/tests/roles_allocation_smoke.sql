-- =====================================================================
-- Additional requirements smoke test: the acceptance checklist.
-- Run against the seeded local DB (npx supabase db reset && pnpm seed:demo):
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/roles_allocation_smoke.sql
-- Everything runs inside one transaction and is rolled back at the end.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

create temp table ids (k text primary key, id uuid);
insert into ids select split_part(email, '@', 1), id from auth.users;
insert into ids select 'r:' || code, id from hr.roles;
insert into ids select 'emp:' || split_part(u.email, '@', 1), e.id from hr.employees e join auth.users u on u.id = e.auth_user_id;
insert into ids values
  ('warehouse', (select id from core.inventory_locations where name = 'Main warehouse')),
  ('cookarea', (select id from core.inventory_locations where name = 'Cooking area')),
  ('valstore', (select id from core.inventory_locations where name = 'Valencia store')),
  ('kalstore', (select id from core.inventory_locations where name = 'Kalilangan store')),
  ('mario', (select id from core.inventory_locations where name = 'Mario Castro (vendor)')),
  ('ana', (select id from core.inventory_locations where name = 'Ana Lopez (vendor)')),
  ('balut', (select id from core.products where name = 'Cooked balut')),
  ('penoy', (select id from core.products where name = 'Penoy')),
  ('raw', (select id from core.products where name = 'Raw balut'));
grant select on ids to authenticated;

create function pg_temp.id(p text) returns uuid language sql stable as $$ select id from ids where k = p $$;
create function pg_temp.today() returns date language sql stable as $$ select (core.manila_now())::date $$;
create function pg_temp.as_user(p text, p_session uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p), 'role', 'authenticated', 'session_id', p_session)::text, true)
$$;
create function pg_temp.refused(sql text, p_like text default '%') returns boolean language plpgsql as $$
begin
  execute sql;
  return false;
exception when others then
  if sqlerrm not ilike p_like then raise exception 'Refused for another reason: %', sqlerrm; end if;
  return true;
end $$;
create function pg_temp.qty(loc text, product text) returns integer language sql security definer as $$
  select coalesce((select qty from core.stock_balances where location_id = pg_temp.id(loc) and product_id = pg_temp.id(product)), 0)
$$;
create function pg_temp.lines(balut integer, penoy integer, key text default 'qty') returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('product_id', pg_temp.id(p), key, q)) from (values ('balut', balut), ('penoy', penoy)) x (p, q) where q is not null
$$;
create function pg_temp.total() returns bigint language sql security definer as $$ select sum(qty) from core.stock_balances $$;
grant execute on all functions in schema pg_temp to authenticated;

-- ---------------------------------------------------------------------
-- 1. One account, two roles: choose, switch, nothing from the other role
-- ---------------------------------------------------------------------
do $$
declare
  s1 uuid := gen_random_uuid();
  s2 uuid := gen_random_uuid();
begin
  perform pg_temp.as_user('two.roles', s1);
  if (select count(*) from hr.my_roles()) <> 2 or exists (select 1 from hr.my_roles() where is_chosen) then
    raise exception 'FAIL: Nina has two roles and none is chosen yet';
  end if;
  if exists (select 1 from hr.my_permissions()) or hr.has_permission('stock.view') then
    raise exception 'FAIL: several roles and none chosen gives no permissions';
  end if;

  perform hr.set_active_role(pg_temp.id('r:production_supervisor'));
  if not hr.has_permission('production.manage') or not hr.has_permission('logistics.dispatch') or hr.has_permission('vendor.allocate') or hr.has_permission('vendor.manage') then
    raise exception 'FAIL: as Production Supervisor only that role''s permissions apply';
  end if;
  if not pg_temp.refused(format('select core.update_outlet(%L, ''x'', null)', pg_temp.id('mario'))) then
    raise exception 'FAIL: the Head of Vendors'' functions are closed while working as Production Supervisor';
  end if;

  -- Switch, same sign-in
  perform hr.set_active_role(pg_temp.id('r:head_of_vendors'));
  if not hr.has_permission('vendor.allocate') or hr.has_permission('production.manage') or hr.has_permission('logistics.dispatch') then
    raise exception 'FAIL: after switching only Head of Vendors permissions apply';
  end if;
  if not pg_temp.refused(format('select hr.set_active_role(%L)', pg_temp.id('r:ceo')), '%isn''t assigned%') then
    raise exception 'FAIL: a role that isn''t assigned can''t be chosen';
  end if;
  if hr.active_role_name() <> 'Head of Vendors' then raise exception 'FAIL: a refused switch changes nothing'; end if;

  -- Another sign-in (the phone) chooses for itself
  perform pg_temp.as_user('two.roles', s2);
  if hr.active_role_id() is not null then raise exception 'FAIL: each sign-in chooses its own role'; end if;

  -- Both switches are in the activity log, under the employee
  if (select count(*) from audit.activity_log where table_name = 'active_roles' and occurred_at >= now() and record_id = pg_temp.id('emp:two.roles')::text) <> 2 then
    raise exception 'FAIL: choosing and switching are logged';
  end if;

  -- A role taken away stops working at once, also when it was the chosen one
  perform pg_temp.as_user('two.roles', s1);
  begin
    update hr.employee_roles set revoked_at = now() where employee_id = pg_temp.id('emp:two.roles') and role_id = pg_temp.id('r:head_of_vendors');
    if hr.active_role_name() <> 'Production / Incubation Supervisor' or hr.has_permission('vendor.allocate') then
      raise exception 'FAIL: with one role left, that role applies; got %', hr.active_role_name();
    end if;
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;

  -- One role: nothing to choose
  perform pg_temp.as_user('production.supervisor', gen_random_uuid());
  if hr.active_role_name() <> 'Production / Incubation Supervisor' then raise exception 'FAIL: one role applies by itself'; end if;

  -- Someone who is also a vendor: their own stock is out of reach in another role
  insert into hr.employee_roles (employee_id, role_id) values (pg_temp.id('emp:vendor'), pg_temp.id('r:egg_collector'));
  perform pg_temp.as_user('vendor', s2);
  perform hr.set_active_role(pg_temp.id('r:egg_collector'));
  if core.can_receive_at(pg_temp.id('mario')) or not pg_temp.refused(format('select core.submit_deduction(%L, %L, ''other'', 10, ''x'')', pg_temp.id('mario'), pg_temp.today()), '%own vendor stock%') then
    raise exception 'FAIL: vendor work needs the Vendor role to be the active one';
  end if;
  perform hr.set_active_role(pg_temp.id('r:vendor'));
  if not core.can_receive_at(pg_temp.id('mario')) then raise exception 'FAIL: as Vendor, own stock is back'; end if;
  delete from hr.employee_roles where employee_id = pg_temp.id('emp:vendor') and role_id = pg_temp.id('r:egg_collector');
end $$;

-- An offline change is applied and recorded in the role it was made in, even after a switch
select pg_temp.as_user('two.roles', '00000000-0000-4000-8000-000000000001');
set role authenticated;
do $$
declare op uuid := gen_random_uuid(); r jsonb;
begin
  perform hr.set_active_role(pg_temp.id('r:production_supervisor'));
  if not pg_temp.refused(format('select core.run_once(%L, ''hr.clock_in'', ''{}'', %L)', gen_random_uuid(), pg_temp.id('r:ceo')), '%no longer have the role%') then
    raise exception 'FAIL: a change can''t name a role the person doesn''t have';
  end if;
  r := core.run_once(op, 'core.allocate_to_vendor',
       jsonb_build_object('p_from_location_id', pg_temp.id('valstore'), 'p_to_location_id', pg_temp.id('mario'), 'p_lines', pg_temp.lines(1, null)), pg_temp.id('r:head_of_vendors'));
  if r -> 'result' ->> 'created_role' <> 'Head of Vendors' then raise exception 'FAIL: recorded under the role it was made in; got %', r; end if;
  perform core.cancel_delivery((r -> 'result' ->> 'id')::uuid, 'Test only');
end $$;
reset role;
select set_config('ibms.active_role', '', true) is not null as role_setting_cleared \gset

-- ---------------------------------------------------------------------
-- 2. Head of Vendors allocates balut and penoy to two vendors
-- ---------------------------------------------------------------------
select pg_temp.as_user('two.roles', '00000000-0000-4000-8000-000000000001');
set role authenticated;
do $$
declare
  store_b int := pg_temp.qty('valstore', 'balut'); store_p int := pg_temp.qty('valstore', 'penoy');
  mario_b int := pg_temp.qty('mario', 'balut');    mario_p int := pg_temp.qty('mario', 'penoy');
  ana_b int := pg_temp.qty('ana', 'balut');        ana_p int := pg_temp.qty('ana', 'penoy');
  v_all bigint := pg_temp.total();
  a core.dispatches; b core.dispatches; v record;
begin
  perform hr.set_active_role(pg_temp.id('r:head_of_vendors'));
  a := core.allocate_to_vendor(pg_temp.id('valstore'), pg_temp.id('mario'), pg_temp.lines(12, 5), 'Evening stock');
  b := core.allocate_to_vendor(pg_temp.id('valstore'), pg_temp.id('ana'), pg_temp.lines(8, 3));
  if a.status <> 'dispatched' or a.category <> 'vendor' or a.dispatched_role <> 'Head of Vendors' or a.dispatched_at is null then
    raise exception 'FAIL: an allocation records when, by whom and in which role; got %', a;
  end if;
  if (pg_temp.qty('valstore', 'balut'), pg_temp.qty('valstore', 'penoy')) is distinct from (store_b - 20, store_p - 8) then
    raise exception 'FAIL: both allocations leave the issuing store';
  end if;
  if (pg_temp.qty('mario', 'balut'), pg_temp.qty('ana', 'balut')) is distinct from (mario_b, ana_b) then
    raise exception 'FAIL: nothing joins a vendor''s stock before they confirm';
  end if;
  select * into v from core.stock_accountability(pg_temp.today(), pg_temp.today(), '{vendor}', pg_temp.id('mario'), true) where product_name = 'Penoy';
  if v.unconfirmed is distinct from 5 then raise exception 'FAIL: accountability shows 5 penoy not confirmed; got %', v; end if;
  if not pg_temp.refused(format('select core.receive_delivery(%L, %L)', a.id, pg_temp.lines(12, 5, 'received'))) then
    raise exception 'FAIL: the issuer can''t confirm for the vendor';
  end if;
  if not pg_temp.refused(format('select core.allocate_to_vendor(%L, %L, %L)', pg_temp.id('valstore'), pg_temp.id('ana'), pg_temp.lines(100000, null)), '%Not enough%') then
    raise exception 'FAIL: more than is on hand can''t be allocated';
  end if;
  if not pg_temp.refused(format('select core.allocate_to_vendor(%L, %L, %L)', pg_temp.id('warehouse'), pg_temp.id('kalstore'), pg_temp.lines(1, null))) then
    raise exception 'FAIL: allocations go to vendors and kiosks only';
  end if;
  -- The Head of Vendors sends to vendors, not to branches
  if not pg_temp.refused(format('select core.assign_delivery(%L, %L, null, %L, %L)', pg_temp.id('cookarea'), pg_temp.id('valstore'), pg_temp.today(), pg_temp.lines(1, null)), '%not allowed%') then
    raise exception 'FAIL: dispatching to a branch isn''t the Head of Vendors'' job';
  end if;

  perform pg_temp.as_user('vendor');   -- Mario confirms all of it
  a := core.receive_delivery(a.id, pg_temp.lines(12, 5, 'received'));
  if a.received_role <> 'Vendor' or a.received_at is null then raise exception 'FAIL: the confirmation is recorded; got %', a; end if;
  if not pg_temp.refused(format('select core.receive_delivery(%L, %L)', b.id, pg_temp.lines(8, 3, 'received'))) then
    raise exception 'FAIL: a vendor can''t confirm another vendor''s stock';
  end if;
  perform pg_temp.as_user('valencia.manager');   -- Ana has no phone login: her branch manager counts, one balut short
  if not pg_temp.refused(format('select core.receive_delivery(%L, %L)', b.id, pg_temp.lines(7, 3, 'received')), '%short%') then
    raise exception 'FAIL: a short count needs a reason';
  end if;
  perform core.receive_delivery(b.id, pg_temp.lines(7, 3, 'received'), 'One cracked on the way');
  if (pg_temp.qty('mario', 'balut'), pg_temp.qty('mario', 'penoy'), pg_temp.qty('ana', 'balut'), pg_temp.qty('ana', 'penoy'))
     is distinct from (mario_b + 12, mario_p + 5, ana_b + 7, ana_p + 3) then
    raise exception 'FAIL: each vendor''s stock goes up by what was confirmed';
  end if;
  if pg_temp.total() <> v_all - 1 then raise exception 'FAIL: only the cracked one is gone from the books'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------
-- 3. Production Supervisor: every type, the right location goes down, and
--    cancelled or rejected dispatches take nothing
-- ---------------------------------------------------------------------
insert into core.product_prices (product_id, channel, price, effective_from, created_by)
values (pg_temp.id('balut'), 'wholesale', 17, pg_temp.today() - 1, pg_temp.id('emp:ceo'));
do $$ begin   -- 500 cooked balut to work with, and an order waiting to be released
  perform pg_temp.as_user('warehouse.supervisor');
  perform core.record_stock('adjustment', pg_temp.id('cookarea'), pg_temp.today(),
    jsonb_build_array(jsonb_build_object('product_id', pg_temp.id('balut'), 'qty', 500 - pg_temp.qty('cookarea', 'balut'))), 'Test stock');
  insert into ids values ('order', (core.create_wholesale_order((select id from core.wholesale_customers where name = 'Maramag Market Resellers'),
                                    pg_temp.id('cookarea'), pg_temp.today(), pg_temp.lines(60, null))).id);
end $$;

select pg_temp.as_user('production.supervisor');
set role authenticated;
do $$
declare
  t0 record; t record; d core.dispatches; v_all bigint;
  v_wh int := pg_temp.qty('warehouse', 'penoy');
  one jsonb := pg_temp.lines(10, null);
begin
  select * into t0 from core.dispatch_totals(pg_temp.today(), pg_temp.today()) where product_name = 'Cooked balut';

  -- Prepared, not released
  d := core.assign_delivery(pg_temp.id('cookarea'), pg_temp.id('valstore'), null, pg_temp.today(), one);
  if d.created_role <> 'Production / Incubation Supervisor' or pg_temp.qty('cookarea', 'balut') <> 500 then raise exception 'FAIL: a prepared dispatch takes nothing yet'; end if;
  perform core.cancel_delivery(d.id, 'Wrong branch');
  if pg_temp.qty('cookarea', 'balut') <> 500 then raise exception 'FAIL: cancelling a prepared dispatch changes no stock'; end if;

  -- Wholesale, through the order
  if (select lines -> 0 ->> 'qty' from core.orders_to_dispatch() where id = pg_temp.id('order')) <> '60' then raise exception 'FAIL: the order waits at the dispatch desk'; end if;
  perform core.deliver_wholesale_order(pg_temp.id('order'), 'Ben Cruz');
  if pg_temp.qty('cookarea', 'balut') <> 440 then raise exception 'FAIL: wholesale takes 60'; end if;
  -- Retail, outside the company
  d := core.assign_delivery(pg_temp.id('cookarea'), null, null, pg_temp.today(), pg_temp.lines(40, null), 'Sari-sari store chain', null, 'Aling Nena', 'retail');
  d := core.dispatch_out(d.id);
  if pg_temp.qty('cookarea', 'balut') <> 400 or d.category <> 'retail' or d.status <> 'received' then raise exception 'FAIL: retail takes 40; got %', d; end if;
  -- Branch
  d := core.assign_delivery(pg_temp.id('cookarea'), pg_temp.id('valstore'), null, pg_temp.today(), pg_temp.lines(100, null));
  perform core.dispatch_out(d.id);
  -- Vendor
  d := core.assign_delivery(pg_temp.id('cookarea'), pg_temp.id('mario'), null, pg_temp.today(), pg_temp.lines(50, null));
  perform core.dispatch_out(d.id);
  if pg_temp.qty('cookarea', 'balut') <> 250 or pg_temp.qty('warehouse', 'penoy') <> v_wh then
    raise exception 'FAIL: 500 − 60 − 40 − 100 − 50 = 250, and only where it left from';
  end if;
  if not pg_temp.refused(format('select core.assign_delivery(%L, %L, null, %L, %L, null, null, null, ''retail'')', pg_temp.id('cookarea'), pg_temp.id('valstore'), pg_temp.today(), one), '%not a retail%') then
    raise exception 'FAIL: goods for a branch are a branch dispatch';
  end if;
  select * into t from core.dispatch_totals(pg_temp.today(), pg_temp.today()) where product_name = 'Cooked balut';
  if (t.wholesale - t0.wholesale, t.retail - t0.retail, t.branch - t0.branch, t.vendor - t0.vendor, t.on_hand) is distinct from (60, 40, 100, 50, t0.on_hand - 250) then
    raise exception 'FAIL: by type 60 / 40 / 100 / 50 and 250 fewer left; got % (before %)', t, t0;
  end if;

  -- Cancelled on the road: all of it comes back, the dispatch stays in the history, the totals leave it out
  v_all := pg_temp.total();
  d := core.assign_delivery(pg_temp.id('cookarea'), pg_temp.id('valstore'), null, pg_temp.today(), pg_temp.lines(30, null));
  perform core.dispatch_out(d.id);
  d := core.cancel_delivery(d.id, 'Truck broke down');
  if d.status <> 'cancelled' or pg_temp.qty('cookarea', 'balut') <> 250 or pg_temp.total() <> v_all then
    raise exception 'FAIL: a cancelled dispatch is back at the source';
  end if;
  if (select status || '/' || reason from core.v_dispatch_log where id = d.id) <> 'cancelled/Truck broke down' then raise exception 'FAIL: the cancellation stays visible'; end if;
  if not pg_temp.refused(format('select core.cancel_delivery(%L, ''again'')', d.id), '%already cancelled%') then raise exception 'FAIL: stock can''t come back twice'; end if;
  -- Handed to someone outside, recorded by mistake
  d := core.assign_delivery(pg_temp.id('cookarea'), null, null, pg_temp.today(), one, 'Donation', null, 'Barangay hall');
  perform core.dispatch_out(d.id);
  perform core.cancel_delivery(d.id, 'Entered twice');
  if pg_temp.qty('cookarea', 'balut') <> 250 then raise exception 'FAIL: the correction puts the 10 back'; end if;

  -- Rejected by the branch
  d := core.assign_delivery(pg_temp.id('cookarea'), pg_temp.id('valstore'), null, pg_temp.today(), pg_temp.lines(25, null));
  perform core.dispatch_out(d.id);
  if not pg_temp.refused(format('select core.reject_delivery(%L, ''x'')', d.id)) then raise exception 'FAIL: only the destination rejects'; end if;
  perform pg_temp.as_user('valencia.manager');
  if not pg_temp.refused(format('select core.reject_delivery(%L, '' '')', d.id), '%Say why%') then raise exception 'FAIL: rejecting needs a reason'; end if;
  d := core.reject_delivery(d.id, 'All cracked');
  if d.status <> 'rejected' or d.cancelled_role <> 'Branch Manager' or pg_temp.qty('cookarea', 'balut') <> 250 or pg_temp.total() <> v_all then
    raise exception 'FAIL: rejected goods are back at the source; got %', d;
  end if;
  if not pg_temp.refused(format('select core.receive_delivery(%L, %L)', d.id, pg_temp.lines(25, null, 'received'))) then raise exception 'FAIL: rejected is final'; end if;

  perform pg_temp.as_user('production.supervisor');
  if (select total from core.dispatch_totals(pg_temp.today(), pg_temp.today()) where product_name = 'Cooked balut') <> t.total then
    raise exception 'FAIL: cancelled and rejected dispatches aren''t counted as dispatched';
  end if;
  -- The dispatch desk doesn't open wholesale money
  if exists (select 1 from core.wholesale_orders) then raise exception 'FAIL: the Production Supervisor sees no wholesale amounts'; end if;
end $$;
reset role;

-- ---------------------------------------------------------------------
-- 4. Branch transfer: both inventories reconcile
-- ---------------------------------------------------------------------
select pg_temp.as_user('valencia.manager');
set role authenticated;
do $$
declare
  v_b int := pg_temp.qty('valstore', 'balut'); k_b int := pg_temp.qty('kalstore', 'balut'); d core.dispatches; v record;
begin
  if not pg_temp.refused(format('select core.record_stock(''transfer'', %L, %L, %L, null, %L)', pg_temp.id('valstore'), pg_temp.today(), pg_temp.lines(5, null), pg_temp.id('kalstore')), '%confirmed there%') then
    raise exception 'FAIL: stock can''t be put in another branch without its confirmation';
  end if;
  if not pg_temp.refused(format('select core.assign_delivery(%L, %L, null, %L, %L)', pg_temp.id('kalstore'), pg_temp.id('valstore'), pg_temp.today(), pg_temp.lines(1, null)), '%not allowed%') then
    raise exception 'FAIL: a branch manager sends from their own branch only';
  end if;
  d := core.assign_delivery(pg_temp.id('valstore'), pg_temp.id('kalstore'), null, pg_temp.today(), pg_temp.lines(15, null), 'Kalilangan ran low');
  perform core.dispatch_out(d.id);
  if not pg_temp.refused(format('select core.receive_delivery(%L, %L)', d.id, pg_temp.lines(15, null, 'received'))) then raise exception 'FAIL: the sender can''t confirm'; end if;
  perform pg_temp.as_user('ceo');   -- for Kalilangan, which has no manager login in the demo
  perform core.receive_delivery(d.id, pg_temp.lines(15, null, 'received'));
  if (pg_temp.qty('valstore', 'balut'), pg_temp.qty('kalstore', 'balut')) is distinct from (v_b - 15, k_b + 15) then
    raise exception 'FAIL: 15 fewer in Valencia and 15 more in Kalilangan';
  end if;
  -- Accountability adds up for every store, vendor and kiosk, and matches the stock on hand
  for v in select a.*, coalesce((select qty from core.stock_balances b where b.location_id = a.location_id and b.product_id = a.product_id), 0) as on_hand
           from core.stock_accountability(pg_temp.today() - 5, pg_temp.today(), '{branch_store,vendor,kiosk}') a loop
    if v.beginning + v.received + v.returned_in - v.sold - v.damaged - v.returned_out - v.sent_out + v.count_difference <> v.ending or v.ending <> v.on_hand then
      raise exception 'FAIL: doesn''t add up: %', v;
    end if;
  end loop;
  select * into v from core.stock_accountability(pg_temp.today(), pg_temp.today(), '{branch_store}', pg_temp.id('valstore'), true) where product_name = 'Cooked balut';
  if v.count_difference is distinct from -2 then raise exception 'FAIL: the two missing at the count show as a shortage; got %', v; end if;
  perform pg_temp.as_user('valencia.manager');
  if exists (select 1 from core.stock_accountability(pg_temp.today(), pg_temp.today(), '{branch_store}') where location_id = pg_temp.id('kalstore')) then
    raise exception 'FAIL: a branch manager sees their own branch';
  end if;
end $$;
reset role;

-- ---------------------------------------------------------------------
-- 5. Audit trail, and what the technical administrator can't do
-- ---------------------------------------------------------------------
select pg_temp.as_user('ceo');
set role authenticated;
do $$
declare v record;
begin
  select * into v from hr.v_audit_trail where table_name = 'dispatches' and action = 'UPDATE' and new_data ->> 'status' = 'rejected' order by id desc limit 1;
  if v.actor_name <> 'Pedro Reyes' or v.active_role <> 'Branch Manager' or v.record_ref not like 'DSP-%' or v.occurred_at is null
     or v.old_data ->> 'status' <> 'dispatched' or v.lines -> 0 ->> 'qty' <> '25' then
    raise exception 'FAIL: who, role, when, record, before and after; got %', v;
  end if;
  if not exists (select 1 from hr.v_audit_trail where actor_name = 'Nina Flores' and active_role = 'Head of Vendors' and table_name = 'dispatches') then
    raise exception 'FAIL: Nina''s allocation is under the role she was using';
  end if;
end $$;
select pg_temp.as_user('system.admin');
do $$
begin
  if exists (select 1 from hr.v_audit_trail) then raise exception 'FAIL: the audit trail needs audit.view'; end if;
  if hr.has_permission('expense.approve') or hr.has_permission('deduction.approve') or hr.has_permission('remittance.settle') or hr.has_permission('asset.approve')
     or hr.has_permission('procurement.price') or hr.has_permission('costing.view') or hr.has_permission('profit.view') or hr.has_permission('hr.role.manage') then
    raise exception 'FAIL: the technical administrator has no financial authority by default';
  end if;
  if not pg_temp.refused(format('select core.set_supplier_price(%L, %L, 9, %L)', gen_random_uuid(), pg_temp.id('raw'), pg_temp.today()), '%not allowed%') then
    raise exception 'FAIL: procurement prices are closed to the technical administrator';
  end if;
  if exists (select 1 from core.expenses) or exists (select 1 from core.supplier_prices) or exists (select 1 from core.wholesale_orders) then
    raise exception 'FAIL: restricted financial records are hidden from the technical administrator';
  end if;
  -- and can't borrow the authority by resetting the password of someone who has it
  if not pg_temp.refused(format('select * from hr.login_target(%L)', pg_temp.id('emp:ceo')), '%only management%')
     or not pg_temp.refused(format('select * from hr.login_target(%L)', pg_temp.id('emp:finance.supervisor')), '%only management%') then
    raise exception 'FAIL: logins with financial authority are managed by the CEO';
  end if;
  perform hr.login_target(pg_temp.id('emp:cooking.staff'));   -- everyone else still works
end $$;
-- The CEO hands the authority over on purpose, and it works at once
select pg_temp.as_user('ceo');
insert into hr.role_permissions (role_id, permission_code) values (pg_temp.id('r:system_admin'), 'expense.approve');
select pg_temp.as_user('system.admin');
do $$ begin
  if not hr.has_permission('expense.approve') then raise exception 'FAIL: management can assign the authority separately'; end if;
end $$;
reset role;

\echo ALL ROLE, ALLOCATION AND DISPATCH SMOKE CHECKS PASSED
rollback;
