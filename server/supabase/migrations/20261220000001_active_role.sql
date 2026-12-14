-- =====================================================================
-- One account, several roles, one role at a time
-- (management's additional requirements, sections 2.1 and 2.5).
--
-- After signing in, someone with several roles chooses the one they work
-- as. The choice belongs to that sign-in (the session id inside the login
-- token), so the office PC and the phone can each have their own. Every
-- permission check goes through hr.active_role_id(), so only the chosen
-- role's permissions apply, whatever the app shows.
--
--   one role             -> always that role, nothing to choose
--   several, none chosen -> no permissions until one is chosen
--
-- A change saved offline carries the role it was made in (run_once's
-- p_role_id), so it is judged and recorded under that role even if it is
-- sent after a switch.
--
-- The activity log records the role the person was acting in.
-- =====================================================================

create or replace function pg_temp.patch(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare
  v_src text := replace(pg_get_functiondef(p_fn), E'\r', '');
  v_old text := replace(p_old, E'\r', '');
begin
  if strpos(v_src, v_old) = 0 then
    raise exception 'Nothing to patch in %', p_fn;
  end if;
  execute replace(v_src, v_old, replace(p_new, E'\r', ''));
end $$;

-- Used by the next migration; a new enum value can't be used in the file that adds it.
alter type core.dispatch_status add value 'rejected';

-- ---------------------------------------------------------------------
-- The chosen role of each sign-in
-- ---------------------------------------------------------------------
create table hr.active_roles (
  session_id  uuid primary key,          -- the login token's session
  employee_id uuid not null references hr.employees (id),
  role_id     uuid not null references hr.roles (id),
  chosen_at   timestamptz not null default clock_timestamp()
);
create index active_roles_employee_idx on hr.active_roles (employee_id);
create index active_roles_role_idx on hr.active_roles (role_id);
alter table hr.active_roles enable row level security;   -- no policies: only the functions below touch it

create function hr.session_key()
returns uuid
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(auth.jwt() ->> 'session_id', '')::uuid, auth.uid())
$$;

-- Null: not an active employee, or several roles and none chosen yet.
create function hr.active_role_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  with held as materialized (
    select distinct er.role_id
    from hr.employee_roles er
    join hr.roles r on r.id = er.role_id and r.is_active
    where er.employee_id = hr.current_employee_id() and er.revoked_at is null
  )
  select coalesce(
    -- set by core.run_once for a change that was made in this role
    (select h.role_id from held h where h.role_id = nullif(current_setting('ibms.active_role', true), '')::uuid),
    (select a.role_id from hr.active_roles a join held h on h.role_id = a.role_id
     where a.session_id = hr.session_key() and a.employee_id = hr.current_employee_id()),
    (select min(h.role_id::text)::uuid from held h having count(*) = 1)
  )
$$;

create function hr.active_role_name()
returns text
language sql
stable
security definer
set search_path = ''
as $$ select r.name from hr.roles r where r.id = hr.active_role_id() $$;

-- For what belongs to a person rather than a permission (a vendor's own stock, a kiosk).
create function hr.acting_as(p_role_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select exists (select 1 from hr.roles r where r.id = hr.active_role_id() and r.code = p_role_code) $$;

-- The roles I can choose from, for the role picker.
create function hr.my_roles()
returns table (role_id uuid, code text, name text, description text, branches text, is_chosen boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.code, r.name, r.description,
         case when bool_or(er.branch_id is null) then null else string_agg(b.name, ', ' order by b.name) end,
         r.id is not distinct from (select hr.active_role_id())
  from hr.employee_roles er
  join hr.roles r on r.id = er.role_id and r.is_active
  left join core.branches b on b.id = er.branch_id
  where er.employee_id = hr.current_employee_id() and er.revoked_at is null
  group by r.id, r.code, r.name, r.description
  order by r.name
$$;

create function hr.set_active_role(p_role_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_me uuid := hr.current_employee_id();
begin
  if v_me is null or not exists (
    select 1 from hr.employee_roles er join hr.roles r on r.id = er.role_id and r.is_active
    where er.employee_id = v_me and er.role_id = p_role_id and er.revoked_at is null
  ) then
    raise exception 'That role isn''t assigned to you' using errcode = '42501';
  end if;
  -- Forget this person's sign-ins that are over.
  delete from hr.active_roles a
  where a.employee_id = v_me and a.session_id <> hr.session_key()
    and not exists (select 1 from auth.sessions s where s.id = a.session_id);
  insert into hr.active_roles as a (session_id, employee_id, role_id) values (hr.session_key(), v_me, p_role_id)
  on conflict (session_id) do update set employee_id = excluded.employee_id, role_id = excluded.role_id, chosen_at = clock_timestamp()
  where (a.employee_id, a.role_id) is distinct from (excluded.employee_id, excluded.role_id);   -- choosing the same role again changes (and logs) nothing
end $$;

revoke all on function hr.session_key(), hr.active_role_id(), hr.active_role_name(), hr.acting_as(text), hr.my_roles(), hr.set_active_role(uuid) from public, anon;
grant execute on function hr.session_key(), hr.active_role_id(), hr.active_role_name(), hr.acting_as(text), hr.my_roles(), hr.set_active_role(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Permission checks look at the chosen role only
-- ---------------------------------------------------------------------
do $$
declare f regprocedure;
begin
  foreach f in array array['hr.has_permission(text,uuid)', 'hr.permitted_branch_ids(text)', 'hr.my_permissions()']::regprocedure[] loop
    perform pg_temp.patch(f, 'er.revoked_at is null', 'er.revoked_at is null and er.role_id = (select hr.active_role_id())');
  end loop;
end $$;

-- A vendor's own stock and a kiosk's till belong to the Vendor and Kiosk
-- Attendant roles: they are out of reach while working as something else.
create function core.my_outlet_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(l.id), '{}')
  from core.inventory_locations l
  where (l.employee_id = hr.current_employee_id() and (select hr.acting_as('vendor')))
     or (l.attendant_id = hr.current_employee_id() and (select hr.acting_as('kiosk_attendant')))
$$;
revoke all on function core.my_outlet_ids() from public, anon;
grant execute on function core.my_outlet_ids() to authenticated, service_role;

select pg_temp.patch('core.permitted_location_ids(text)',
  'and (l.employee_id = hr.current_employee_id() or l.attendant_id = hr.current_employee_id())',
  'and l.id = any ((select core.my_outlet_ids())::uuid[])');
select pg_temp.patch('core.can_receive_at(uuid)',
  'or l.attendant_id = hr.current_employee_id()
           or (l.kind = ''vendor'' and l.employee_id = hr.current_employee_id())',
  'or l.id = any (core.my_outlet_ids())');
select pg_temp.patch('core.submit_vendor_report(uuid,uuid,date,jsonb,numeric,numeric,text)',
  'or v_me is distinct from coalesce(v_loc.employee_id, v_loc.attendant_id)',
  'or v_loc.id <> all (core.my_outlet_ids())');
select pg_temp.patch('core.submit_deduction(uuid,date,text,numeric,text)',
  'and coalesce(l.employee_id, l.attendant_id) = v_me',
  'and l.id = any (core.my_outlet_ids())');
select pg_temp.patch('core.my_remittance(date,date)',
  'and coalesce(l.employee_id, l.attendant_id) = hr.current_employee_id()',
  'and l.id = any ((select core.my_outlet_ids())::uuid[])');
select pg_temp.patch('core.record_sale(uuid,uuid,jsonb,numeric,numeric,timestamptz)',
  'v_loc.attendant_id = v_me', 'v_loc.id = any (core.my_outlet_ids())');
select pg_temp.patch('core.record_return(uuid,uuid,jsonb,numeric,numeric,text)',
  'v_loc.attendant_id = v_me', 'v_loc.id = any (core.my_outlet_ids())');
select pg_temp.patch('core.confirm_dropoff(uuid,text)',
  'or v_d.driver_id is distinct from hr.current_employee_id()',
  'or v_d.driver_id is distinct from hr.current_employee_id() or not hr.acting_as(''delivery_driver'')');

-- ---------------------------------------------------------------------
-- The activity log: the role in use, and every switch
-- ---------------------------------------------------------------------
select pg_temp.patch('audit.log_change()',
  '(select string_agg(distinct r.name, '', '' order by r.name) from hr.employee_roles er join hr.roles r on r.id = er.role_id
      where er.employee_id = hr.current_employee_id() and er.revoked_at is null)',
  'hr.active_role_name()');
comment on column audit.activity_log.actor_roles is 'The role the person was acting in. Before 2026-12-20: every role they held.';

create trigger active_roles_audit after insert or update on hr.active_roles
  for each row execute function audit.log_change('plain', 'employee_id');

-- ---------------------------------------------------------------------
-- Offline changes are applied in the role they were made in
-- ---------------------------------------------------------------------
do $$
declare v text := replace(pg_get_functiondef('core.run_once(uuid,text,jsonb)'::regprocedure), E'\r', '');
begin
  v := replace(v, 'p_args jsonb DEFAULT ''{}''::jsonb)', 'p_args jsonb DEFAULT ''{}''::jsonb, p_role_id uuid DEFAULT NULL::uuid)');
  v := replace(v, '''core.receive_delivery'',', '''core.receive_delivery'', ''core.reject_delivery'', ''core.allocate_to_vendor'',');
  v := replace(v, '  select * into v_prev from core.client_ops where op_id = p_op_id;
  if found then',
'  select * into v_prev from core.client_ops where op_id = p_op_id;
  if not found and p_role_id is not null then
    if not exists (select 1 from hr.my_roles() r where r.role_id = p_role_id) then
      raise exception ''You no longer have the role this was saved in'' using errcode = ''42501'';
    end if;
    perform set_config(''ibms.active_role'', p_role_id::text, true);   -- until the end of this request
  end if;
  if v_prev.op_id is not null then');
  if v not like '%p_role_id uuid DEFAULT%' or v not like '%core.reject_delivery%' or v not like '%ibms.active_role%' then
    raise exception 'run_once not patched';
  end if;
  execute v;
end $$;
drop function core.run_once(uuid, text, jsonb);
revoke all on function core.run_once(uuid, text, jsonb, uuid) from public, anon;
grant execute on function core.run_once(uuid, text, jsonb, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- A technical administrator can reset passwords. Without this, resetting the
-- CEO's password and signing in with it would hand over every approval.
-- ---------------------------------------------------------------------
select pg_temp.patch('hr.login_target(uuid)',
  '  if v_emp.status <> ''active'' then',
  '  if not hr.has_permission(''hr.role.manage'') and exists (
    select 1 from hr.employee_roles er join hr.role_permissions rp on rp.role_id = er.role_id
    where er.employee_id = v_emp.id and er.revoked_at is null
      and rp.permission_code in (''hr.role.manage'', ''hr.request.approve'', ''expense.approve'', ''deduction.approve'', ''remittance.settle'',
                                 ''asset.approve'', ''procurement.price'', ''product.price.manage'', ''costing.view'', ''profit.view'')
  ) then
    raise exception ''% can approve money matters or see restricted figures, so only management (the CEO) can manage their login'', v_emp.first_name using errcode = ''42501'';
  end if;
  if v_emp.status <> ''active'' then');
