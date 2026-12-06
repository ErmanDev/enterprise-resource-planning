-- =====================================================================
-- Expenses (sprint plan M8, Sprint 23): expenses with receipts and
-- approvals.
--
-- Anyone who records expenses for a branch (or head office) submits one
-- with its date, category, amount, description and who was paid. It is
-- documented by a receipt (photo or PDF in the private "receipts" bucket,
-- under <expense id>/) or a reason why there is none. An approver other
-- than the submitter approves or rejects it (a rejection needs a reason).
-- The submitter can cancel it while it waits. Nothing is deleted.
-- Categories are kept in a table so finance can add new ones.
-- =====================================================================

create type core.expense_status as enum ('pending', 'approved', 'rejected', 'cancelled');
create sequence core.expense_ref_seq;

create table core.expense_categories (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (btrim(name) <> ''),
  is_active  boolean not null default true,
  created_at timestamptz not null default clock_timestamp()
);
create unique index expense_categories_name_key on core.expense_categories (lower(btrim(name)));
create trigger expense_categories_audit after insert or update or delete on core.expense_categories for each row execute function audit.log_change();
insert into core.expense_categories (name) values
  ('Labor'), ('Electricity'), ('Water'), ('Firewood or cooking fuel'), ('Vinegar'), ('Chili'), ('Transportation'), ('Fuel'),
  ('Maintenance'), ('Rent'), ('Packaging'), ('Delivery'), ('Equipment purchases'), ('Other operating expenses');

create table core.expenses (
  id                uuid primary key default gen_random_uuid(),
  ref_no            text not null unique,
  spent_on          date not null,
  category_id       uuid not null references core.expense_categories (id),
  branch_id         uuid references core.branches (id),   -- null = head office
  amount            numeric(12, 2) not null check (amount > 0),
  description       text not null check (btrim(description) <> ''),
  payee             text,
  paid_with         text not null check (paid_with in ('cash', 'gcash', 'bank')),
  receipt_path      text,
  no_receipt_reason text,
  status            core.expense_status not null default 'pending',
  created_by        uuid not null references hr.employees (id),
  created_at        timestamptz not null default clock_timestamp(),
  decided_by        uuid references hr.employees (id),
  decided_at        timestamptz,
  decision_note     text
);
create index expenses_day_idx        on core.expenses (spent_on desc, ref_no desc);
create index expenses_status_idx     on core.expenses (status, spent_on);
create index expenses_branch_day_idx on core.expenses (branch_id, spent_on);
create index expenses_category_idx   on core.expenses (category_id, spent_on);
create index expenses_created_by_idx on core.expenses (created_by);
create index expenses_decided_by_idx on core.expenses (decided_by);
create trigger expenses_audit after insert or update or delete on core.expenses for each row execute function audit.log_change();

-- ---------------------------------------------------------------------
-- Permissions. expense.record and expense.approve can be branch-scoped
-- (a branch manager records for their branch); expense.view company-wide
-- sees everything.
-- ---------------------------------------------------------------------
insert into hr.permissions (code, description) values
  ('expense.record', 'Record expenses for a branch or head office'),
  ('expense.approve', 'Approve or reject expenses; manage expense categories'),
  ('expense.view', 'See every expense');
insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'expense.record'), ('ceo', 'expense.approve'), ('ceo', 'expense.view'),
  ('coo', 'expense.record'), ('coo', 'expense.approve'), ('coo', 'expense.view'),
  ('finance_supervisor', 'expense.record'), ('finance_supervisor', 'expense.approve'), ('finance_supervisor', 'expense.view'),
  ('finance_staff', 'expense.record'), ('finance_staff', 'expense.view'),
  ('branch_manager', 'expense.record'),
  ('warehouse_supervisor', 'expense.record'),
  ('production_supervisor', 'expense.record'),
  ('procurement_supervisor', 'expense.record')
) as p (role_code, code) on p.role_code = r.code;

alter table core.expense_categories enable row level security;
create policy expense_categories_read on core.expense_categories for select to authenticated
  using ((select core.holds_anywhere('expense.record')) or (select core.holds_anywhere('expense.view')) or (select core.holds_anywhere('expense.approve')));
create policy expense_categories_add on core.expense_categories for insert to authenticated with check ((select hr.has_permission('expense.approve')));
create policy expense_categories_edit on core.expense_categories for update to authenticated
  using ((select hr.has_permission('expense.approve'))) with check ((select hr.has_permission('expense.approve')));
revoke all on core.expense_categories from anon, authenticated;
grant select on core.expense_categories to authenticated;
grant insert (name) on core.expense_categories to authenticated;
grant update (name, is_active) on core.expense_categories to authenticated;
grant all on core.expense_categories to service_role;

-- Who may see an expense: everyone with expense.view, the submitter, and
-- anyone who records or approves for that branch.
create function core.can_see_expense(p_branch_id uuid, p_created_by uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select hr.has_permission('expense.view')
      or p_created_by = hr.current_employee_id()
      or (p_branch_id is not null and (hr.has_permission('expense.record', p_branch_id) or hr.has_permission('expense.approve', p_branch_id)))
      or (p_branch_id is null and hr.has_permission('expense.approve'))
$$;

alter table core.expenses enable row level security;
create policy expenses_read on core.expenses for select to authenticated using (core.can_see_expense(branch_id, created_by));
revoke all on core.expenses from anon, authenticated;
grant select on core.expenses to authenticated;
grant all on core.expenses to service_role;
grant usage on sequence core.expense_ref_seq to service_role;

-- ---------------------------------------------------------------------
-- Receipts: a private bucket. Upload into <expense id>/ only for your own
-- expense while it waits; read when you can see the expense. No changes
-- or deletes.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

create policy receipts_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and exists (select 1 from core.expenses e where e.id::text = (storage.foldername(name))[1]));
create policy receipts_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and exists (
    select 1 from core.expenses e
    where e.id::text = (storage.foldername(name))[1] and e.created_by = (select hr.current_employee_id()) and e.status = 'pending'));

-- ---------------------------------------------------------------------
-- Submit
-- ---------------------------------------------------------------------
create function core.submit_expense(
  p_spent_on          date,
  p_category_id       uuid,
  p_branch_id         uuid,
  p_amount            numeric,
  p_description       text,
  p_payee             text,
  p_paid_with         text,
  p_no_receipt_reason text default null
)
returns core.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.expenses;
begin
  if v_me is null or not hr.has_permission('expense.record', p_branch_id) then
    raise exception 'You are not allowed to record expenses for %',
      coalesce((select name from core.branches where id = p_branch_id), 'head office') using errcode = '42501';
  end if;
  if p_branch_id is not null and not exists (select 1 from core.branches where id = p_branch_id and is_active) then
    raise exception 'Branch not found or closed';
  end if;
  if not exists (select 1 from core.expense_categories where id = p_category_id and is_active) then
    raise exception 'Choose a category';
  end if;
  if p_spent_on is null or p_spent_on > (core.manila_now())::date then
    raise exception 'The expense date can''t be in the future';
  end if;
  if p_spent_on < (core.manila_now())::date - 60 then
    raise exception 'Expenses older than 60 days can''t be added. Ask finance.';
  end if;
  if p_amount is null or round(p_amount, 2) <= 0 then
    raise exception 'Enter an amount more than zero';
  end if;
  if nullif(btrim(p_description), '') is null then
    raise exception 'Say what the expense was for';
  end if;
  if p_paid_with is null or p_paid_with not in ('cash', 'gcash', 'bank') then
    raise exception 'Choose cash, GCash or bank';
  end if;

  insert into core.expenses (ref_no, spent_on, category_id, branch_id, amount, description, payee, paid_with, no_receipt_reason, created_by)
  values (core.format_ref('EXP', nextval('core.expense_ref_seq')), p_spent_on, p_category_id, p_branch_id, round(p_amount, 2),
          btrim(p_description), nullif(btrim(p_payee), ''), p_paid_with, nullif(btrim(p_no_receipt_reason), ''), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

-- After uploading the file to receipts/<expense id>/...
create function core.attach_receipt(p_expense_id uuid, p_path text)
returns core.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.expenses;
begin
  select * into v_row from core.expenses where id = p_expense_id for update;
  if not found or v_row.created_by is distinct from v_me then
    raise exception 'Only the person who recorded the expense attaches its receipt' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then
    raise exception '% is already %', v_row.ref_no, v_row.status;
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> p_expense_id::text
     or not exists (select 1 from storage.objects where bucket_id = 'receipts' and name = p_path) then
    raise exception 'Upload the receipt first';
  end if;
  update core.expenses set receipt_path = p_path where id = p_expense_id returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Approve or reject; cancel your own while it waits
-- ---------------------------------------------------------------------
create function core.decide_expense(p_expense_id uuid, p_approve boolean, p_note text default null)
returns core.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.expenses;
begin
  select * into v_row from core.expenses where id = p_expense_id for update;
  if not found then
    raise exception 'Expense not found';
  end if;
  if v_me is null or not hr.has_permission('expense.approve', v_row.branch_id) then
    raise exception 'You are not allowed to approve expenses' using errcode = '42501';
  end if;
  if v_row.created_by = v_me then
    raise exception 'Someone else must decide on your own expense' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then
    raise exception '% is already %', v_row.ref_no, v_row.status;
  end if;
  if not p_approve and nullif(btrim(p_note), '') is null then
    raise exception 'Give a reason for rejecting';
  end if;
  if p_approve and v_row.receipt_path is null and v_row.no_receipt_reason is null then
    raise exception 'Attach the receipt or say why there is none before approving';
  end if;
  update core.expenses
  set status = case when p_approve then 'approved'::core.expense_status else 'rejected'::core.expense_status end,
      decided_by = v_me, decided_at = now(), decision_note = nullif(btrim(p_note), '')
  where id = p_expense_id
  returning * into v_row;
  return v_row;
end;
$$;

create function core.cancel_expense(p_expense_id uuid)
returns core.expenses
language plpgsql
security definer
set search_path = ''
as $$
declare v_row core.expenses;
begin
  update core.expenses set status = 'cancelled'
  where id = p_expense_id and created_by = hr.current_employee_id() and status = 'pending'
  returning * into v_row;
  if not found then
    raise exception 'Only your own expense that is still waiting can be cancelled';
  end if;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Views and totals (as the caller)
-- ---------------------------------------------------------------------
create view core.v_expenses with (security_invoker = true) as
select e.id, e.ref_no, e.spent_on, e.category_id, c.name as category_name, e.branch_id, coalesce(b.name, 'Head office') as branch_name,
       e.amount, e.description, e.payee, e.paid_with, e.receipt_path, e.no_receipt_reason, e.status,
       e.created_by, cb.full_name as recorded_by, e.created_at,
       db.full_name as decided_by, e.decided_at, e.decision_note,
       e.created_by = hr.current_employee_id() as is_mine,
       e.status = 'pending' and e.created_by is distinct from hr.current_employee_id()
         and hr.has_permission('expense.approve', e.branch_id) as can_decide
from core.expenses e
join core.expense_categories c on c.id = e.category_id
left join core.branches b on b.id = e.branch_id
left join hr.v_staff_names cb on cb.id = e.created_by
left join hr.v_staff_names db on db.id = e.decided_by;
revoke all on core.v_expenses from anon, authenticated;
grant select on core.v_expenses to authenticated;
grant all on core.v_expenses to service_role;

-- Approved and waiting totals for a period, per branch and category.
create function core.expense_totals(p_from date, p_to date)
returns table (branch_id uuid, branch_name text, category_name text, approved numeric, pending numeric, pending_count integer)
language sql
stable
set search_path = ''
as $$
  select e.branch_id, coalesce(b.name, 'Head office'), c.name,
         coalesce(sum(e.amount) filter (where e.status = 'approved'), 0),
         coalesce(sum(e.amount) filter (where e.status = 'pending'), 0),
         (count(*) filter (where e.status = 'pending'))::integer
  from core.expenses e
  join core.expense_categories c on c.id = e.category_id
  left join core.branches b on b.id = e.branch_id
  where e.spent_on between p_from and p_to and e.status in ('approved', 'pending')
  group by e.branch_id, b.name, c.name
  order by 2, 3
$$;

revoke all on function core.can_see_expense(uuid, uuid), core.submit_expense(date, uuid, uuid, numeric, text, text, text, text),
                       core.attach_receipt(uuid, text), core.decide_expense(uuid, boolean, text), core.cancel_expense(uuid),
                       core.expense_totals(date, date) from public, anon;
grant execute on function core.can_see_expense(uuid, uuid), core.submit_expense(date, uuid, uuid, numeric, text, text, text, text),
                          core.attach_receipt(uuid, text), core.decide_expense(uuid, boolean, text), core.cancel_expense(uuid),
                          core.expense_totals(date, date) to authenticated, service_role;
