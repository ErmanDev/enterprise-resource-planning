-- =====================================================================
-- Budgets (sprint plan M8, Sprint 25): a monthly budget per branch (or
-- head office) and expense category, against approved expenses.
--
-- Finance (expense.approve held company-wide) sets budgets; a month can
-- start as a copy of the month before. Whoever can see a branch's expenses
-- sees its budget. Budget vs actual counts approved expenses as spent and
-- shows what is still waiting for approval.
-- =====================================================================

create table core.budgets (
  id          uuid primary key default gen_random_uuid(),
  month       date not null check (extract(day from month) = 1),
  branch_id   uuid references core.branches (id),   -- null = head office
  category_id uuid not null references core.expense_categories (id),
  amount      numeric(12, 2) not null check (amount >= 0),
  updated_at  timestamptz not null default clock_timestamp()
);
create unique index budgets_key on core.budgets (month, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), category_id);
create index budgets_branch_idx on core.budgets (branch_id, month);
create index budgets_category_idx on core.budgets (category_id);
create trigger budgets_audit after insert or update or delete on core.budgets for each row execute function audit.log_change();

alter table core.budgets enable row level security;
create policy budgets_read on core.budgets for select to authenticated using (core.can_see_expense(branch_id, null));
revoke all on core.budgets from anon, authenticated;
grant select on core.budgets to authenticated;
grant all on core.budgets to service_role;

create function core.set_budget(p_month date, p_branch_id uuid, p_category_id uuid, p_amount numeric)
returns core.budgets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_row   core.budgets;
begin
  if hr.current_employee_id() is null or not hr.has_permission('expense.approve') then
    raise exception 'Only finance sets budgets' using errcode = '42501';
  end if;
  if p_month is null or v_month < date_trunc('month', (core.manila_now())::date - interval '1 month')::date then
    raise exception 'Budgets are set for last month, this month or later';
  end if;
  if p_branch_id is not null and not exists (select 1 from core.branches where id = p_branch_id) then
    raise exception 'Branch not found';
  end if;
  if not exists (select 1 from core.expense_categories where id = p_category_id) then
    raise exception 'Category not found';
  end if;
  if p_amount is null or p_amount < 0 then
    raise exception 'Enter an amount of zero or more';
  end if;
  insert into core.budgets (month, branch_id, category_id, amount)
  values (v_month, p_branch_id, p_category_id, round(p_amount, 2))
  on conflict (month, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), category_id)
  do update set amount = excluded.amount, updated_at = clock_timestamp()
  returning * into v_row;
  return v_row;
end;
$$;

-- Start a month from the month before (only categories not set yet). Returns how many were copied.
create function core.copy_budgets(p_month date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_n     integer;
begin
  if hr.current_employee_id() is null or not hr.has_permission('expense.approve') then
    raise exception 'Only finance sets budgets' using errcode = '42501';
  end if;
  insert into core.budgets (month, branch_id, category_id, amount)
  select v_month, b.branch_id, b.category_id, b.amount
  from core.budgets b
  where b.month = (v_month - interval '1 month')::date
  on conflict do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Budget vs actual for a month, per branch and category (as the caller: RLS
-- decides which branches). Rows with a budget or any spending.
create function core.budget_vs_actual(p_month date)
returns table (branch_id uuid, branch_name text, category_id uuid, category_name text, budget numeric, spent numeric, pending numeric)
language sql
stable
set search_path = ''
as $$
  with m as (select date_trunc('month', p_month)::date as first, (date_trunc('month', p_month) + interval '1 month - 1 day')::date as last),
  b as (
    select bu.branch_id, bu.category_id, bu.amount from core.budgets bu, m where bu.month = m.first
  ),
  e as (
    select ex.branch_id, ex.category_id,
           sum(ex.amount) filter (where ex.status = 'approved') as spent,
           sum(ex.amount) filter (where ex.status = 'pending') as pending
    from core.expenses ex, m
    where ex.spent_on between m.first and m.last and ex.status in ('approved', 'pending')
    group by ex.branch_id, ex.category_id
  ),
  k as (select b.branch_id, b.category_id from b union select e.branch_id, e.category_id from e)
  select k.branch_id, coalesce(br.name, 'Head office'), k.category_id, c.name,
         b.amount, coalesce(e.spent, 0), coalesce(e.pending, 0)
  from k
  join core.expense_categories c on c.id = k.category_id
  left join core.branches br on br.id = k.branch_id
  left join b on b.branch_id is not distinct from k.branch_id and b.category_id = k.category_id
  left join e on e.branch_id is not distinct from k.branch_id and e.category_id = k.category_id
  order by 2, 4
$$;

revoke all on function core.set_budget(date, uuid, uuid, numeric), core.copy_budgets(date), core.budget_vs_actual(date) from public, anon;
grant execute on function core.set_budget(date, uuid, uuid, numeric), core.copy_budgets(date), core.budget_vs_actual(date) to authenticated, service_role;
