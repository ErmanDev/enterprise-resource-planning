-- =====================================================================
-- IBMS foundation: core configuration, HR (employees, roles, approvals),
-- restricted HR data, and audit trail.
--
-- Design rules (see repo README):
--   * nothing is hard-coded: branches, roles, permissions are rows
--   * employees and requests are never deleted (no DELETE grants)
--   * every FK and every filtered column is indexed
--   * access rules are enforced here with RLS + column-level grants
-- =====================================================================

create schema if not exists core;
create schema if not exists hr;
create schema if not exists audit;

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
create type hr.employee_status as enum ('pending', 'active', 'suspended', 'deactivated', 'rejected');
create type hr.employment_type as enum ('regular', 'probationary', 'contractual', 'commission_based', 'part_time');
create type hr.role_tier       as enum ('executive', 'department_head', 'staff', 'system');
create type hr.request_type    as enum ('new_account', 'role_grant', 'role_revoke', 'branch_transfer',
                                        'suspension', 'reactivation', 'deactivation');
create type hr.request_status  as enum ('pending', 'approved', 'rejected', 'cancelled');
create type hr.document_type   as enum ('government_id', 'health_certificate', 'drivers_license', 'contract',
                                        'nda', 'accountability_form', 'training_certificate', 'other');
create type hr.pay_basis       as enum ('daily', 'monthly', 'commission', 'per_piece');

-- ---------------------------------------------------------------------
-- Human-readable reference numbers: EMP-0001, BR-0001, REQ-0001 ...
-- ---------------------------------------------------------------------
create table core.ref_counters (
  prefix     text primary key,
  last_value bigint not null default 0
);

create function core.next_ref(p_prefix text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v bigint;
begin
  insert into core.ref_counters as c (prefix, last_value)
  values (p_prefix, 1)
  on conflict (prefix) do update set last_value = c.last_value + 1
  returning c.last_value into v;
  return p_prefix || '-' || lpad(v::text, greatest(4, length(v::text)), '0');
end;
$$;

-- =====================================================================
-- CORE: business units, branches, departments
-- =====================================================================
create table core.business_units (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  name       text not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table core.branches (
  id               uuid primary key default gen_random_uuid(),
  ref_no           text not null unique,
  business_unit_id uuid not null references core.business_units (id),
  name             text not null,
  town             text,
  province         text,
  address          text,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (business_unit_id, name)
);
create index branches_business_unit_idx on core.branches (business_unit_id);

create table core.departments (
  id               uuid primary key default gen_random_uuid(),
  business_unit_id uuid not null references core.business_units (id),
  code             text not null,
  name             text not null,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (business_unit_id, code)
);
create index departments_business_unit_idx on core.departments (business_unit_id);

-- =====================================================================
-- HR: roles and permissions
-- =====================================================================
create table hr.permissions (
  code        text primary key,           -- e.g. 'hr.request.approve'
  description text not null
);

create table hr.roles (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,       -- e.g. 'ceo', 'branch_manager'
  name        text not null,
  tier        hr.role_tier not null,
  description text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table hr.role_permissions (
  role_id         uuid not null references hr.roles (id),
  permission_code text not null references hr.permissions (code),
  primary key (role_id, permission_code)
);
create index role_permissions_permission_idx on hr.role_permissions (permission_code);

-- =====================================================================
-- HR: employees (non-sensitive profile)
-- =====================================================================
create table hr.employees (
  id                      uuid primary key default gen_random_uuid(),
  ref_no                  text not null unique,
  auth_user_id            uuid unique references auth.users (id) on delete set null,
  business_unit_id        uuid not null references core.business_units (id),
  branch_id               uuid references core.branches (id),      -- null = head office
  department_id           uuid references core.departments (id),
  supervisor_id           uuid references hr.employees (id),
  first_name              text not null,
  middle_name             text,
  last_name               text not null,
  suffix                  text,
  nickname                text,
  photo_path              text,
  mobile                  text not null,
  email                   text,
  position_title          text not null,
  employment_type         hr.employment_type not null,
  date_hired              date,
  date_separated          date,
  separation_reason       text,
  status                  hr.employee_status not null default 'pending',
  privacy_consent_version text,
  privacy_consent_at      timestamptz,
  approved_at             timestamptz,
  approved_by             uuid references hr.employees (id),
  created_at              timestamptz not null default now(),
  created_by              uuid references hr.employees (id),
  updated_at              timestamptz not null default now(),
  updated_by              uuid references hr.employees (id),
  constraint employees_mobile_format check (mobile ~ '^\+?[0-9]{10,13}$'),
  constraint employees_separation_after_hire
    check (date_separated is null or date_hired is null or date_separated >= date_hired),
  constraint employees_not_own_supervisor check (supervisor_id is null or supervisor_id <> id)
);
create index employees_business_unit_idx on hr.employees (business_unit_id);
create index employees_branch_idx        on hr.employees (branch_id);
create index employees_department_idx    on hr.employees (department_id);
create index employees_supervisor_idx    on hr.employees (supervisor_id);
create index employees_status_idx        on hr.employees (status);
create index employees_name_idx          on hr.employees (last_name, first_name);
create index employees_approved_by_idx   on hr.employees (approved_by);
create index employees_created_by_idx    on hr.employees (created_by);
create index employees_updated_by_idx    on hr.employees (updated_by);

-- =====================================================================
-- HR: restricted data (RA 10173). No direct grants to app users:
-- read via hr.get_employee_sensitive() (logged), write via
-- hr.upsert_employee_sensitive().
-- =====================================================================
create table hr.employee_sensitive (
  employee_id                    uuid primary key references hr.employees (id),
  birth_date                     date,
  sex                            text,
  home_address                   text,
  barangay                       text,
  town                           text,
  province                       text,
  emergency_contact_name         text,
  emergency_contact_relationship text,
  emergency_contact_mobile       text,
  gov_id_type                    text,
  gov_id_number                  text,
  gov_id_photo_path              text,
  tin                            text,
  sss_no                         text,
  philhealth_no                  text,
  pagibig_no                     text,
  pay_basis                      hr.pay_basis,
  pay_rate                       numeric(12, 2) check (pay_rate is null or pay_rate >= 0),
  payout_method                  text,
  payout_account                 text,
  updated_at                     timestamptz not null default now(),
  updated_by                     uuid references hr.employees (id)
);
create index employee_sensitive_updated_by_idx on hr.employee_sensitive (updated_by);

-- =====================================================================
-- HR: role assignments (scoped by branch; null branch = all branches)
-- =====================================================================
create table hr.employee_roles (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references hr.employees (id),
  role_id     uuid not null references hr.roles (id),
  branch_id   uuid references core.branches (id),
  granted_at  timestamptz not null default now(),
  granted_by  uuid references hr.employees (id),
  revoked_at  timestamptz,
  revoked_by  uuid references hr.employees (id),
  request_id  uuid
);
create unique index employee_roles_one_active_idx
  on hr.employee_roles (employee_id, role_id, branch_id) nulls not distinct
  where revoked_at is null;
create index employee_roles_active_employee_idx on hr.employee_roles (employee_id) where revoked_at is null;
create index employee_roles_role_idx       on hr.employee_roles (role_id);
create index employee_roles_branch_idx     on hr.employee_roles (branch_id);
create index employee_roles_granted_by_idx on hr.employee_roles (granted_by);
create index employee_roles_revoked_by_idx on hr.employee_roles (revoked_by);
create index employee_roles_request_idx    on hr.employee_roles (request_id);

-- =====================================================================
-- HR: change requests (the approval workflow)
-- =====================================================================
create table hr.change_requests (
  id            uuid primary key default gen_random_uuid(),
  ref_no        text not null unique,
  employee_id   uuid not null references hr.employees (id),
  request_type  hr.request_type not null,
  payload       jsonb not null default '{}'::jsonb,
  reason        text,
  status        hr.request_status not null default 'pending',
  requested_by  uuid not null references hr.employees (id),
  requested_at  timestamptz not null default now(),
  decided_by    uuid references hr.employees (id),
  decided_at    timestamptz,
  decision_note text,
  constraint change_requests_decided_consistency check ((status = 'pending') = (decided_at is null))
);
create index change_requests_pending_idx      on hr.change_requests (requested_at) where status = 'pending';
create index change_requests_employee_idx     on hr.change_requests (employee_id, requested_at desc);
create index change_requests_requested_by_idx on hr.change_requests (requested_by);
create index change_requests_decided_by_idx   on hr.change_requests (decided_by);
create unique index change_requests_one_pending_new_account_idx
  on hr.change_requests (employee_id)
  where request_type = 'new_account' and status = 'pending';

alter table hr.employee_roles
  add constraint employee_roles_request_fk foreign key (request_id) references hr.change_requests (id);

-- =====================================================================
-- HR: documents (health certificates, licenses, contracts ...)
-- =====================================================================
create table hr.employee_documents (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text not null unique,
  employee_id uuid not null references hr.employees (id),
  doc_type    hr.document_type not null,
  doc_number  text,
  issued_on   date,
  expires_on  date,
  file_path   text,
  notes       text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid references hr.employees (id),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references hr.employees (id),
  constraint employee_documents_expiry_after_issue
    check (expires_on is null or issued_on is null or expires_on >= issued_on)
);
create index employee_documents_employee_idx   on hr.employee_documents (employee_id, doc_type);
create index employee_documents_expiry_idx     on hr.employee_documents (expires_on)
  where is_active and expires_on is not null;
create index employee_documents_created_by_idx on hr.employee_documents (created_by);
create index employee_documents_updated_by_idx on hr.employee_documents (updated_by);

-- =====================================================================
-- AUDIT
-- =====================================================================
create table audit.activity_log (
  id                bigint generated always as identity primary key,
  occurred_at       timestamptz not null default now(),
  actor_employee_id uuid,
  actor_auth_id     uuid,
  table_schema      text not null,
  table_name        text not null,
  record_id         text,
  action            text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data          jsonb,
  new_data          jsonb,
  changed_columns   text[]
);
create index activity_log_record_idx      on audit.activity_log (table_name, record_id);
create index activity_log_actor_idx       on audit.activity_log (actor_employee_id, occurred_at desc);
create index activity_log_occurred_brin   on audit.activity_log using brin (occurred_at);

create table audit.sensitive_access_log (
  id                 bigint generated always as identity primary key,
  occurred_at        timestamptz not null default now(),
  viewer_employee_id uuid not null,
  employee_id        uuid not null,
  purpose            text
);
create index sensitive_access_employee_idx on audit.sensitive_access_log (employee_id, occurred_at desc);
create index sensitive_access_viewer_idx   on audit.sensitive_access_log (viewer_employee_id, occurred_at desc);

-- =====================================================================
-- Identity and permission helpers
-- =====================================================================

-- The signed-in user's employee id, only while the employee is ACTIVE.
create function hr.current_employee_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id
  from hr.employees e
  where e.auth_user_id = auth.uid()
    and e.status = 'active'
$$;

-- True when the user holds the permission company-wide (unscoped
-- assignment), or scoped to p_branch_id.
create function hr.has_permission(p_permission text, p_branch_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from hr.employee_roles er
    join hr.roles r             on r.id = er.role_id and r.is_active
    join hr.role_permissions rp on rp.role_id = r.id
    where er.employee_id = hr.current_employee_id()
      and er.revoked_at is null
      and rp.permission_code = p_permission
      and (er.branch_id is null or er.branch_id = p_branch_id)
  )
$$;

-- Branches where the user holds the permission through a branch-scoped
-- assignment. Used in RLS as `branch_id = any(...)` so the array is
-- computed once per query, not once per row.
create function hr.permitted_branch_ids(p_permission text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct er.branch_id), '{}')
  from hr.employee_roles er
  join hr.roles r             on r.id = er.role_id and r.is_active
  join hr.role_permissions rp on rp.role_id = r.id
  where er.employee_id = hr.current_employee_id()
    and er.revoked_at is null
    and er.branch_id is not null
    and rp.permission_code = p_permission
$$;

-- All permission codes of the signed-in user (for showing/hiding UI).
create function hr.my_permissions()
returns table (permission_code text, branch_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct rp.permission_code, er.branch_id
  from hr.employee_roles er
  join hr.roles r             on r.id = er.role_id and r.is_active
  join hr.role_permissions rp on rp.role_id = r.id
  where er.employee_id = hr.current_employee_id()
    and er.revoked_at is null
$$;

-- =====================================================================
-- Generic triggers
-- =====================================================================

-- Assigns ref_no from the prefix given as the trigger argument.
create function core.assign_ref_no()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  return jsonb_populate_record(new, jsonb_build_object('ref_no', core.next_ref(tg_argv[0])));
end;
$$;

-- Sets updated_at / updated_by / created_by when those columns exist.
create function core.stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emp   uuid := hr.current_employee_id();
  v_patch jsonb := jsonb_build_object('updated_at', now());
begin
  if v_emp is not null then
    v_patch := v_patch || jsonb_build_object('updated_by', v_emp);
    if tg_op = 'INSERT' and (to_jsonb(new) ->> 'created_by') is null then
      v_patch := v_patch || jsonb_build_object('created_by', v_emp);
    end if;
  end if;
  return jsonb_populate_record(new, v_patch);
end;
$$;

-- Writes every change to audit.activity_log.
--   tg_argv[0] = 'redact' -> store only changed column names, not values
--   tg_argv[1] = primary-key column name (default 'id')
create function audit.log_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old     jsonb;
  v_new     jsonb;
  v_changed text[];
  v_redact  boolean := coalesce(tg_argv[0] = 'redact', false);
  v_pk      text    := coalesce(tg_argv[1], 'id');
begin
  if tg_op in ('UPDATE', 'DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_new := to_jsonb(new); end if;

  if tg_op = 'UPDATE' then
    select array_agg(n.key order by n.key) into v_changed
    from jsonb_each(v_new) n
    where n.value is distinct from (v_old -> n.key)
      and n.key not in ('updated_at', 'updated_by');
    if v_changed is null then
      return new;  -- nothing meaningful changed
    end if;
  elsif tg_op = 'INSERT' then
    select array_agg(n.key order by n.key) into v_changed
    from jsonb_each(v_new) n
    where n.value <> 'null'::jsonb;
  end if;

  insert into audit.activity_log
    (actor_employee_id, actor_auth_id, table_schema, table_name, record_id,
     action, old_data, new_data, changed_columns)
  values
    (hr.current_employee_id(), auth.uid(), tg_table_schema, tg_table_name,
     coalesce(v_new, v_old) ->> v_pk, tg_op,
     case when v_redact then null else v_old end,
     case when v_redact then null else v_new end,
     v_changed);

  return coalesce(new, old);
end;
$$;

-- ref_no triggers
create trigger branches_ref_no           before insert on core.branches            for each row execute function core.assign_ref_no('BR');
create trigger employees_ref_no          before insert on hr.employees             for each row execute function core.assign_ref_no('EMP');
create trigger change_requests_ref_no    before insert on hr.change_requests       for each row execute function core.assign_ref_no('REQ');
create trigger employee_documents_ref_no before insert on hr.employee_documents    for each row execute function core.assign_ref_no('DOC');

-- stamp triggers
create trigger business_units_stamp     before insert or update on core.business_units     for each row execute function core.stamp();
create trigger branches_stamp           before insert or update on core.branches           for each row execute function core.stamp();
create trigger departments_stamp        before insert or update on core.departments        for each row execute function core.stamp();
create trigger roles_stamp              before insert or update on hr.roles                for each row execute function core.stamp();
create trigger employees_stamp          before insert or update on hr.employees            for each row execute function core.stamp();
create trigger employee_sensitive_stamp before insert or update on hr.employee_sensitive   for each row execute function core.stamp();
create trigger employee_documents_stamp before insert or update on hr.employee_documents   for each row execute function core.stamp();

-- audit triggers
create trigger business_units_audit     after insert or update or delete on core.business_units     for each row execute function audit.log_change();
create trigger branches_audit           after insert or update or delete on core.branches           for each row execute function audit.log_change();
create trigger departments_audit        after insert or update or delete on core.departments        for each row execute function audit.log_change();
create trigger roles_audit              after insert or update or delete on hr.roles                for each row execute function audit.log_change();
create trigger role_permissions_audit   after insert or update or delete on hr.role_permissions     for each row execute function audit.log_change('plain', 'role_id');
create trigger employees_audit          after insert or update or delete on hr.employees            for each row execute function audit.log_change();
create trigger employee_sensitive_audit after insert or update or delete on hr.employee_sensitive   for each row execute function audit.log_change('redact', 'employee_id');
create trigger employee_roles_audit     after insert or update or delete on hr.employee_roles       for each row execute function audit.log_change();
create trigger change_requests_audit    after insert or update or delete on hr.change_requests      for each row execute function audit.log_change();
create trigger employee_documents_audit after insert or update or delete on hr.employee_documents   for each row execute function audit.log_change();

-- Registering an employee automatically opens a new_account request.
create function hr.open_new_account_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := hr.current_employee_id();
begin
  if new.status = 'pending' and v_me is not null then
    insert into hr.change_requests (employee_id, request_type, reason, requested_by)
    values (new.id, 'new_account', 'New employee registration', v_me);
  end if;
  return new;
end;
$$;

create trigger employees_open_new_account_request
  after insert on hr.employees
  for each row execute function hr.open_new_account_request();

-- =====================================================================
-- Workflow functions
-- =====================================================================

-- Submit a change request for an existing employee.
-- Payloads:
--   role_grant      {"role_id": uuid, "branch_id": uuid|null}
--   role_revoke     {"employee_role_id": uuid}
--   branch_transfer {"branch_id": uuid}
--   deactivation    {"date_separated": date, "reason": text}
--   suspension / reactivation: {}
create function hr.submit_request(
  p_employee_id uuid,
  p_type        hr.request_type,
  p_payload     jsonb default '{}'::jsonb,
  p_reason      text default null
)
returns hr.change_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_emp hr.employees;
  v_req hr.change_requests;
begin
  if v_me is null then
    raise exception 'Only active employees can submit requests' using errcode = '42501';
  end if;

  select * into v_emp from hr.employees where id = p_employee_id;
  if not found then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;

  if not hr.has_permission('hr.request.submit', v_emp.branch_id) then
    raise exception 'You are not allowed to submit requests for this employee' using errcode = '42501';
  end if;

  if p_type = 'new_account' then
    raise exception 'new_account requests are opened automatically when an employee is registered';
  end if;

  if v_emp.status in ('pending', 'rejected') and p_type <> 'role_grant' then
    raise exception 'Employee % is %; only role grants are allowed', v_emp.ref_no, v_emp.status;
  end if;

  case p_type
    when 'role_grant' then
      if not exists (select 1 from hr.roles where id = (p_payload ->> 'role_id')::uuid and is_active) then
        raise exception 'Unknown or inactive role';
      end if;
      if (p_payload ->> 'branch_id') is not null
         and not exists (select 1 from core.branches where id = (p_payload ->> 'branch_id')::uuid and is_active) then
        raise exception 'Unknown or inactive branch';
      end if;
    when 'role_revoke' then
      if not exists (select 1 from hr.employee_roles
                     where id = (p_payload ->> 'employee_role_id')::uuid
                       and employee_id = p_employee_id and revoked_at is null) then
        raise exception 'Active role assignment not found for this employee';
      end if;
    when 'branch_transfer' then
      if not exists (select 1 from core.branches where id = (p_payload ->> 'branch_id')::uuid and is_active) then
        raise exception 'Unknown or inactive branch';
      end if;
    else
      null;
  end case;

  insert into hr.change_requests (employee_id, request_type, payload, reason, requested_by)
  values (p_employee_id, p_type, coalesce(p_payload, '{}'::jsonb), p_reason, v_me)
  returning * into v_req;

  return v_req;
end;
$$;

-- Approve or reject a pending request. Applies the change on approval.
create function hr.decide_request(
  p_request_id uuid,
  p_approve    boolean,
  p_note       text default null
)
returns hr.change_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_req hr.change_requests;
begin
  if v_me is null then
    raise exception 'Only active employees can decide requests' using errcode = '42501';
  end if;
  if not hr.has_permission('hr.request.approve') then
    raise exception 'You are not allowed to approve or reject requests' using errcode = '42501';
  end if;

  select * into v_req from hr.change_requests where id = p_request_id for update;
  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'Request % is already %', v_req.ref_no, v_req.status;
  end if;
  if v_req.employee_id = v_me then
    raise exception 'You cannot decide a request about yourself' using errcode = '42501';
  end if;
  if v_req.requested_by = v_me and not hr.has_permission('hr.request.approve_own') then
    raise exception 'You cannot approve your own request' using errcode = '42501';
  end if;

  if p_approve then
    case v_req.request_type
      when 'new_account' then
        update hr.employees
           set status = 'active', approved_at = now(), approved_by = v_me
         where id = v_req.employee_id and status = 'pending';
        if not found then raise exception 'Employee is no longer pending'; end if;

      when 'role_grant' then
        insert into hr.employee_roles (employee_id, role_id, branch_id, granted_by, request_id)
        values (v_req.employee_id,
                (v_req.payload ->> 'role_id')::uuid,
                (v_req.payload ->> 'branch_id')::uuid,
                v_me,
                v_req.id);

      when 'role_revoke' then
        update hr.employee_roles
           set revoked_at = now(), revoked_by = v_me
         where id = (v_req.payload ->> 'employee_role_id')::uuid
           and employee_id = v_req.employee_id
           and revoked_at is null;
        if not found then raise exception 'Role assignment not found or already revoked'; end if;

      when 'branch_transfer' then
        update hr.employees
           set branch_id = (v_req.payload ->> 'branch_id')::uuid
         where id = v_req.employee_id;

      when 'suspension' then
        update hr.employees set status = 'suspended'
         where id = v_req.employee_id and status = 'active';
        if not found then raise exception 'Only active employees can be suspended'; end if;

      when 'reactivation' then
        update hr.employees set status = 'active', date_separated = null, separation_reason = null
         where id = v_req.employee_id and status in ('suspended', 'deactivated');
        if not found then raise exception 'Only suspended or deactivated employees can be reactivated'; end if;

      when 'deactivation' then
        update hr.employees
           set status = 'deactivated',
               date_separated = coalesce((v_req.payload ->> 'date_separated')::date, current_date),
               separation_reason = v_req.payload ->> 'reason'
         where id = v_req.employee_id and status in ('active', 'suspended');
        if not found then raise exception 'Only active or suspended employees can be deactivated'; end if;
    end case;
  elsif v_req.request_type = 'new_account' then
    update hr.employees set status = 'rejected'
     where id = v_req.employee_id and status = 'pending';
  end if;

  update hr.change_requests
     set status        = case when p_approve then 'approved'::hr.request_status else 'rejected'::hr.request_status end,
         decided_by    = v_me,
         decided_at    = now(),
         decision_note = p_note
   where id = v_req.id
  returning * into v_req;

  return v_req;
end;
$$;

-- The requester can withdraw a pending request.
create function hr.cancel_request(p_request_id uuid, p_note text default null)
returns hr.change_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_req hr.change_requests;
begin
  update hr.change_requests
     set status = 'cancelled', decided_by = v_me, decided_at = now(), decision_note = p_note
   where id = p_request_id and status = 'pending' and requested_by = v_me
  returning * into v_req;
  if not found then
    raise exception 'Only the requester can cancel a pending request' using errcode = '42501';
  end if;
  return v_req;
end;
$$;

-- Read restricted HR data. Every read is logged; a purpose is required
-- when viewing someone else's record.
create function hr.get_employee_sensitive(p_employee_id uuid, p_purpose text default null)
returns setof hr.employee_sensitive
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := hr.current_employee_id();
begin
  if v_me is null then
    raise exception 'Only active employees can view HR records' using errcode = '42501';
  end if;
  if v_me <> p_employee_id then
    if not hr.has_permission('hr.sensitive.view') then
      raise exception 'You are not allowed to view restricted HR data' using errcode = '42501';
    end if;
    if coalesce(btrim(p_purpose), '') = '' then
      raise exception 'State a purpose to view restricted HR data';
    end if;
  end if;

  insert into audit.sensitive_access_log (viewer_employee_id, employee_id, purpose)
  values (v_me, p_employee_id, p_purpose);

  return query select * from hr.employee_sensitive where employee_id = p_employee_id;
end;
$$;

-- Create or update restricted HR data (partial updates allowed).
create function hr.upsert_employee_sensitive(p_employee_id uuid, p_data jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cur jsonb;
  v_row hr.employee_sensitive;
begin
  if not hr.has_permission('hr.sensitive.manage') then
    raise exception 'You are not allowed to edit restricted HR data' using errcode = '42501';
  end if;
  if not exists (select 1 from hr.employees where id = p_employee_id) then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;

  select to_jsonb(s) into v_cur from hr.employee_sensitive s where employee_id = p_employee_id;

  v_row := jsonb_populate_record(
    null::hr.employee_sensitive,
    coalesce(v_cur, '{}'::jsonb)
      || (p_data - 'employee_id' - 'updated_at' - 'updated_by')
      || jsonb_build_object('employee_id', p_employee_id)
  );

  insert into hr.employee_sensitive values (v_row.*)
  on conflict (employee_id) do update set
    birth_date                     = excluded.birth_date,
    sex                            = excluded.sex,
    home_address                   = excluded.home_address,
    barangay                       = excluded.barangay,
    town                           = excluded.town,
    province                       = excluded.province,
    emergency_contact_name         = excluded.emergency_contact_name,
    emergency_contact_relationship = excluded.emergency_contact_relationship,
    emergency_contact_mobile       = excluded.emergency_contact_mobile,
    gov_id_type                    = excluded.gov_id_type,
    gov_id_number                  = excluded.gov_id_number,
    gov_id_photo_path              = excluded.gov_id_photo_path,
    tin                            = excluded.tin,
    sss_no                         = excluded.sss_no,
    philhealth_no                  = excluded.philhealth_no,
    pagibig_no                     = excluded.pagibig_no,
    pay_basis                      = excluded.pay_basis,
    pay_rate                       = excluded.pay_rate,
    payout_method                  = excluded.payout_method,
    payout_account                 = excluded.payout_account;
end;
$$;

-- One-time setup: creates the first CEO. Service role / SQL editor only.
create function hr.bootstrap_ceo(
  p_auth_user_id       uuid,
  p_first_name         text,
  p_last_name          text,
  p_mobile             text,
  p_business_unit_code text default 'PB'
)
returns hr.employees
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_emp hr.employees;
begin
  if exists (select 1 from hr.employee_roles er
             join hr.roles r on r.id = er.role_id
             where r.code = 'ceo' and er.revoked_at is null) then
    raise exception 'A CEO already exists; use the approval workflow';
  end if;

  insert into hr.employees
    (auth_user_id, business_unit_id, first_name, last_name, mobile,
     position_title, employment_type, date_hired, status, approved_at)
  select p_auth_user_id, bu.id, p_first_name, p_last_name, p_mobile,
         'Chief Executive Officer', 'regular', current_date, 'active', now()
  from core.business_units bu
  where bu.code = p_business_unit_code
  returning * into v_emp;

  if v_emp.id is null then
    raise exception 'Business unit % not found', p_business_unit_code;
  end if;

  insert into hr.employee_roles (employee_id, role_id)
  select v_emp.id, r.id from hr.roles r where r.code = 'ceo';

  return v_emp;
end;
$$;

-- Links an approved employee to their login. Service role only
-- (called by the server after it sends the Supabase Auth invite).
create function hr.link_auth_user(p_employee_id uuid, p_auth_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update hr.employees set auth_user_id = p_auth_user_id
   where id = p_employee_id and status = 'active' and auth_user_id is null;
  if not found then
    raise exception 'Employee must be active and not yet linked to a login';
  end if;
end;
$$;

-- =====================================================================
-- Views for the CEO / HR screens (security_invoker => caller's RLS)
-- =====================================================================
create view hr.v_pending_requests with (security_invoker = true) as
select cr.id,
       cr.ref_no,
       cr.request_type,
       cr.payload,
       cr.reason,
       cr.requested_at,
       e.id        as employee_id,
       e.ref_no    as employee_ref_no,
       e.first_name || ' ' || e.last_name as employee_name,
       e.position_title,
       e.branch_id,
       b.name      as branch_name,
       rq.first_name || ' ' || rq.last_name as requested_by_name
from hr.change_requests cr
join hr.employees e   on e.id = cr.employee_id
join hr.employees rq  on rq.id = cr.requested_by
left join core.branches b on b.id = e.branch_id
where cr.status = 'pending';

create view hr.v_headcount with (security_invoker = true) as
select e.business_unit_id,
       e.branch_id,
       coalesce(b.name, 'Head office') as branch_name,
       e.status,
       count(*)::int as employees
from hr.employees e
left join core.branches b on b.id = e.branch_id
group by e.business_unit_id, e.branch_id, b.name, e.status;

create view hr.v_expiring_documents with (security_invoker = true) as
select d.id,
       d.ref_no,
       d.doc_type,
       d.doc_number,
       d.expires_on,
       d.expires_on - current_date as days_left,
       e.id     as employee_id,
       e.ref_no as employee_ref_no,
       e.first_name || ' ' || e.last_name as employee_name,
       e.branch_id
from hr.employee_documents d
join hr.employees e on e.id = d.employee_id
where d.is_active
  and d.expires_on is not null
  and d.expires_on <= current_date + 30
  and e.status = 'active';

-- =====================================================================
-- Row Level Security
-- =====================================================================
alter table core.ref_counters          enable row level security;
alter table core.business_units        enable row level security;
alter table core.branches              enable row level security;
alter table core.departments           enable row level security;
alter table hr.permissions             enable row level security;
alter table hr.roles                   enable row level security;
alter table hr.role_permissions        enable row level security;
alter table hr.employees               enable row level security;
alter table hr.employee_sensitive      enable row level security;
alter table hr.employee_roles          enable row level security;
alter table hr.change_requests         enable row level security;
alter table hr.employee_documents      enable row level security;
alter table audit.activity_log         enable row level security;
alter table audit.sensitive_access_log enable row level security;

-- core: any active employee can read; config managers can write
create policy business_units_read  on core.business_units for select to authenticated
  using ((select hr.current_employee_id()) is not null);
create policy business_units_write on core.business_units for insert to authenticated
  with check ((select hr.has_permission('core.config.manage')));
create policy business_units_edit  on core.business_units for update to authenticated
  using ((select hr.has_permission('core.config.manage')))
  with check ((select hr.has_permission('core.config.manage')));

create policy branches_read  on core.branches for select to authenticated
  using ((select hr.current_employee_id()) is not null);
create policy branches_write on core.branches for insert to authenticated
  with check ((select hr.has_permission('core.config.manage')));
create policy branches_edit  on core.branches for update to authenticated
  using ((select hr.has_permission('core.config.manage')))
  with check ((select hr.has_permission('core.config.manage')));

create policy departments_read  on core.departments for select to authenticated
  using ((select hr.current_employee_id()) is not null);
create policy departments_write on core.departments for insert to authenticated
  with check ((select hr.has_permission('core.config.manage')));
create policy departments_edit  on core.departments for update to authenticated
  using ((select hr.has_permission('core.config.manage')))
  with check ((select hr.has_permission('core.config.manage')));

-- roles and permissions: readable by active employees; CEO manages
create policy permissions_read on hr.permissions for select to authenticated
  using ((select hr.current_employee_id()) is not null);

create policy roles_read  on hr.roles for select to authenticated
  using ((select hr.current_employee_id()) is not null);
create policy roles_write on hr.roles for insert to authenticated
  with check ((select hr.has_permission('hr.role.manage')));
create policy roles_edit  on hr.roles for update to authenticated
  using ((select hr.has_permission('hr.role.manage')))
  with check ((select hr.has_permission('hr.role.manage')));

create policy role_permissions_read   on hr.role_permissions for select to authenticated
  using ((select hr.current_employee_id()) is not null);
create policy role_permissions_write  on hr.role_permissions for insert to authenticated
  with check ((select hr.has_permission('hr.role.manage')));
create policy role_permissions_delete on hr.role_permissions for delete to authenticated
  using ((select hr.has_permission('hr.role.manage')));

-- employees: self, supervisor, or holders of hr.employee.view
-- (company-wide or for the employee's branch)
create policy employees_read on hr.employees for select to authenticated
  using (
    auth_user_id = (select auth.uid())
    or supervisor_id = (select hr.current_employee_id())
    or (select hr.has_permission('hr.employee.view'))
    or branch_id = any ((select hr.permitted_branch_ids('hr.employee.view'))::uuid[])
  );

create policy employees_register on hr.employees for insert to authenticated
  with check (
    status = 'pending'
    and (
      (select hr.has_permission('hr.employee.create'))
      or branch_id = any ((select hr.permitted_branch_ids('hr.employee.create'))::uuid[])
    )
  );

create policy employees_edit on hr.employees for update to authenticated
  using (
    (select hr.has_permission('hr.employee.edit'))
    or branch_id = any ((select hr.permitted_branch_ids('hr.employee.edit'))::uuid[])
  )
  with check (
    (select hr.has_permission('hr.employee.edit'))
    or branch_id = any ((select hr.permitted_branch_ids('hr.employee.edit'))::uuid[])
  );

-- employee_sensitive: no policies => no direct access (use the functions)

-- role assignments: visible for employees you can see
create policy employee_roles_read on hr.employee_roles for select to authenticated
  using (employee_id in (select id from hr.employees));

-- change requests: requester, subject, or request viewers (for employees you can see)
create policy change_requests_read on hr.change_requests for select to authenticated
  using (
    requested_by = (select hr.current_employee_id())
    or employee_id = (select hr.current_employee_id())
    or (
      employee_id in (select id from hr.employees)
      and (
        (select hr.has_permission('hr.request.view'))
        or (select hr.has_permission('hr.request.approve'))
      )
    )
  );

-- documents: own, or document viewers (company-wide or branch)
create policy employee_documents_read on hr.employee_documents for select to authenticated
  using (
    employee_id = (select hr.current_employee_id())
    or (select hr.has_permission('hr.document.view'))
    or employee_id in (
      select e.id from hr.employees e
      where e.branch_id = any ((select hr.permitted_branch_ids('hr.document.view'))::uuid[])
    )
  );
create policy employee_documents_write on hr.employee_documents for insert to authenticated
  with check ((select hr.has_permission('hr.document.manage')));
create policy employee_documents_edit on hr.employee_documents for update to authenticated
  using ((select hr.has_permission('hr.document.manage')))
  with check ((select hr.has_permission('hr.document.manage')));

-- audit: auditors see everything; employees see who viewed their own data
create policy activity_log_read on audit.activity_log for select to authenticated
  using ((select hr.has_permission('audit.view')));

create policy sensitive_access_read on audit.sensitive_access_log for select to authenticated
  using (
    (select hr.has_permission('audit.view'))
    or employee_id = (select hr.current_employee_id())
  );

-- =====================================================================
-- Grants (column-level: workflow-controlled columns are not writable)
-- =====================================================================
revoke all on all tables    in schema core, hr, audit from anon, authenticated;
revoke all on all functions in schema core, hr, audit from public, anon;

grant usage on schema core, hr, audit to authenticated, service_role;

grant select on core.business_units, core.branches, core.departments to authenticated;
grant insert (code, name, is_active)                                           on core.business_units to authenticated;
grant update (name, is_active)                                                 on core.business_units to authenticated;
grant insert (business_unit_id, name, town, province, address, is_active)      on core.branches       to authenticated;
grant update (name, town, province, address, is_active)                        on core.branches       to authenticated;
grant insert (business_unit_id, code, name, is_active)                         on core.departments    to authenticated;
grant update (name, is_active)                                                 on core.departments    to authenticated;

grant select on hr.permissions, hr.roles, hr.role_permissions to authenticated;
grant insert (code, name, tier, description, is_active)                        on hr.roles            to authenticated;
grant update (name, description, is_active)                                    on hr.roles            to authenticated;
grant insert, delete                                                           on hr.role_permissions to authenticated;

grant select on hr.employees to authenticated;
grant insert (business_unit_id, branch_id, department_id, supervisor_id,
              first_name, middle_name, last_name, suffix, nickname, photo_path,
              mobile, email, position_title, employment_type, date_hired,
              privacy_consent_version, privacy_consent_at)
  on hr.employees to authenticated;
grant update (department_id, supervisor_id,
              first_name, middle_name, last_name, suffix, nickname, photo_path,
              mobile, email, position_title, employment_type, date_hired,
              privacy_consent_version, privacy_consent_at)
  on hr.employees to authenticated;

grant select on hr.employee_roles, hr.change_requests to authenticated;

grant select on hr.employee_documents to authenticated;
grant insert (employee_id, doc_type, doc_number, issued_on, expires_on, file_path, notes)
  on hr.employee_documents to authenticated;
grant update (doc_number, issued_on, expires_on, file_path, notes, is_active)
  on hr.employee_documents to authenticated;

grant select on audit.activity_log, audit.sensitive_access_log to authenticated;

grant select on hr.v_pending_requests, hr.v_headcount, hr.v_expiring_documents to authenticated;

grant execute on function
  hr.current_employee_id(),
  hr.has_permission(text, uuid),
  hr.permitted_branch_ids(text),
  hr.my_permissions(),
  hr.submit_request(uuid, hr.request_type, jsonb, text),
  hr.decide_request(uuid, boolean, text),
  hr.cancel_request(uuid, text),
  hr.get_employee_sensitive(uuid, text),
  hr.upsert_employee_sensitive(uuid, jsonb)
to authenticated;

-- service role (server-side jobs, admin scripts)
grant all on all tables    in schema core, hr, audit to service_role;
grant all on all sequences in schema core, hr, audit to service_role;
grant execute on all functions in schema core, hr, audit to service_role;
