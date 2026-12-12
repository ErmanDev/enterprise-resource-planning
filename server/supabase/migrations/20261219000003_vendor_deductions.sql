-- =====================================================================
-- Vendor deductions and the final expected remittance (management's pilot
-- feedback, section 5).
--
--   accounted quantity = opening + received − left − approved damage − approved returns
--   expected sales     = accounted quantity × price, balut and penoy separately
--   final expected     = expected sales − approved salary deductions − approved other deductions
--   difference         = money received − final expected
--
-- A vendor enters deductions (salaries or other) on the phone, each with an
-- amount and a reason, and a photo if there is one. Nothing comes off until
-- management approves it, and every deduction stays listed by itself.
--
-- Damage and returns are never a money deduction: they are already out of
-- the accounted quantity. Management checks them per report; what they don't
-- accept is charged to the vendor at the day's price.
-- =====================================================================

insert into hr.permissions (code, description) values
  ('deduction.approve', 'Approve or reject the deductions vendors enter');
insert into hr.role_permissions (role_id, permission_code)
select id, 'deduction.approve' from hr.roles where code in ('ceo', 'coo', 'finance_supervisor');

create sequence core.vendor_deduction_ref_seq;
create table core.vendor_deductions (
  id              uuid primary key default gen_random_uuid(),
  ref_no          text not null unique default core.format_ref('DED', nextval('core.vendor_deduction_ref_seq')),
  location_id     uuid not null references core.inventory_locations (id),
  deduct_on       date not null,       -- the day whose remittance it comes off
  category        text not null check (category in ('salary', 'other')),
  amount          numeric(12, 2) not null check (amount > 0),
  description     text not null check (btrim(description) <> ''),
  attachment_path text,
  status          core.expense_status not null default 'pending',
  created_by      uuid not null references hr.employees (id),
  created_at      timestamptz not null default clock_timestamp(),
  decided_by      uuid references hr.employees (id),
  decided_at      timestamptz,
  decision_note   text
);
create index vendor_deductions_location_day_idx on core.vendor_deductions (location_id, deduct_on);
create index vendor_deductions_day_idx          on core.vendor_deductions (deduct_on desc, created_at desc);
create index vendor_deductions_pending_idx      on core.vendor_deductions (deduct_on) where status = 'pending';
create index vendor_deductions_created_by_idx   on core.vendor_deductions (created_by);
create index vendor_deductions_decided_by_idx   on core.vendor_deductions (decided_by);
create trigger vendor_deductions_audit after insert or update or delete on core.vendor_deductions for each row execute function audit.log_change();

alter table core.vendor_deductions enable row level security;
create policy vendor_deductions_read on core.vendor_deductions for select to authenticated
  using (created_by = (select hr.current_employee_id())
         or location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]));

-- ---------------------------------------------------------------------
-- Enter, attach, cancel, decide
-- ---------------------------------------------------------------------
create function core.submit_deduction(p_location_id uuid, p_day date, p_category text, p_amount numeric, p_description text)
returns core.vendor_deductions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.vendor_deductions;
begin
  if v_me is null or not exists (
    select 1 from core.inventory_locations l
    where l.id = p_location_id and l.is_active and l.kind in ('vendor', 'kiosk') and coalesce(l.employee_id, l.attendant_id) = v_me
  ) then
    raise exception 'You can only enter deductions for your own vendor stock or kiosk' using errcode = '42501';
  end if;
  if p_day is null or p_day > (core.manila_now())::date or p_day < (core.manila_now())::date - 7 then
    raise exception 'A deduction is for today or a day in the last week';
  end if;
  if p_category is null or p_category not in ('salary', 'other') then
    raise exception 'Choose Salaries or Others';
  end if;
  if p_amount is null or round(p_amount, 2) <= 0 then
    raise exception 'Enter an amount more than zero';
  end if;
  if nullif(btrim(p_description), '') is null then
    raise exception 'Say what the deduction is for';
  end if;
  insert into core.vendor_deductions (location_id, deduct_on, category, amount, description, created_by)
  values (p_location_id, p_day, p_category, round(p_amount, 2), btrim(p_description), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

create function core.attach_deduction_photo(p_deduction_id uuid, p_path text)
returns core.vendor_deductions
language plpgsql
security definer
set search_path = ''
as $$
declare v_row core.vendor_deductions;
begin
  select * into v_row from core.vendor_deductions where id = p_deduction_id for update;
  if not found or v_row.created_by is distinct from hr.current_employee_id() then
    raise exception 'Only the person who entered the deduction attaches its photo' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then
    raise exception '% is already %', v_row.ref_no, v_row.status;
  end if;
  if p_path is null or split_part(p_path, '/', 1) <> p_deduction_id::text
     or not exists (select 1 from storage.objects where bucket_id = 'deduction-photos' and name = p_path) then
    raise exception 'Upload the photo first';
  end if;
  update core.vendor_deductions set attachment_path = p_path where id = p_deduction_id returning * into v_row;
  return v_row;
end;
$$;

create function core.cancel_deduction(p_deduction_id uuid)
returns core.vendor_deductions
language plpgsql
security definer
set search_path = ''
as $$
declare v_row core.vendor_deductions;
begin
  update core.vendor_deductions set status = 'cancelled'
  where id = p_deduction_id and created_by = hr.current_employee_id() and status = 'pending'
  returning * into v_row;
  if not found then
    raise exception 'Only your own deduction that is still waiting can be cancelled';
  end if;
  return v_row;
end;
$$;

create function core.decide_deduction(p_deduction_id uuid, p_approve boolean, p_note text default null)
returns core.vendor_deductions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.vendor_deductions;
begin
  select * into v_row from core.vendor_deductions where id = p_deduction_id for update;
  if not found then
    raise exception 'Deduction not found';
  end if;
  if v_me is null or not hr.has_permission('deduction.approve', (select branch_id from core.inventory_locations where id = v_row.location_id)) then
    raise exception 'You are not allowed to approve deductions' using errcode = '42501';
  end if;
  if v_row.created_by = v_me then
    raise exception 'Someone else must decide on your own deduction' using errcode = '42501';
  end if;
  if v_row.status <> 'pending' then
    raise exception '% is already %', v_row.ref_no, v_row.status;
  end if;
  if p_approve is null then
    raise exception 'Approve or reject';
  end if;
  if not p_approve and nullif(btrim(p_note), '') is null then
    raise exception 'Give a reason for rejecting';
  end if;
  update core.vendor_deductions
  set status = case when p_approve then 'approved'::core.expense_status else 'rejected'::core.expense_status end,
      decided_by = v_me, decided_at = clock_timestamp(), decision_note = nullif(btrim(p_note), '')
  where id = p_deduction_id
  returning * into v_row;
  return v_row;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('deduction-photos', 'deduction-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
create policy deduction_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'deduction-photos' and exists (select 1 from core.vendor_deductions d where d.id::text = (storage.foldername(name))[1]));
create policy deduction_photos_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'deduction-photos' and exists (
    select 1 from core.vendor_deductions d
    where d.id::text = (storage.foldername(name))[1] and d.created_by = (select hr.current_employee_id()) and d.status = 'pending'));

create view core.v_deductions with (security_invoker = true) as
select d.id, d.ref_no, d.deduct_on, d.category, d.amount, d.description, d.attachment_path, d.status, d.created_at,
       d.location_id, l.name as location_name, l.kind as location_kind, l.branch_id, coalesce(b.name, 'Central') as branch_name,
       n.full_name as entered_by, dn.full_name as decided_by, d.decided_at, d.decision_note,
       d.status = 'pending' and d.created_by is distinct from hr.current_employee_id()
         and hr.has_permission('deduction.approve', l.branch_id) as can_decide
from core.vendor_deductions d
join core.inventory_locations l on l.id = d.location_id
left join core.branches b on b.id = l.branch_id
left join hr.v_staff_names n on n.id = d.created_by
left join hr.v_staff_names dn on dn.id = d.decided_by;

-- ---------------------------------------------------------------------
-- Damage and returns on a daily report: checked by management.
-- Null = not checked yet (what the vendor reported stands until then).
-- ---------------------------------------------------------------------
alter table core.vendor_report_lines
  add column damaged_ok  integer,
  add column returned_ok integer,
  add constraint vendor_report_lines_damaged_ok  check (damaged_ok between 0 and damaged),
  add constraint vendor_report_lines_returned_ok check (returned_ok between 0 and returned);
-- The accounted quantity: sold, plus damage and returns that were not accepted.
alter table core.vendor_report_lines
  add column charged integer generated always as
    (sold + damaged - coalesce(damaged_ok, damaged) + returned - coalesce(returned_ok, returned)) stored;
alter table core.vendor_reports
  add column reviewed_by uuid references hr.employees (id),
  add column reviewed_at timestamptz,
  add column review_note text;
create index vendor_reports_reviewed_by_idx on core.vendor_reports (reviewed_by);
create trigger vendor_report_lines_audit after update or delete on core.vendor_report_lines
  for each row execute function audit.log_change('', 'report_id');

-- p_lines: [{"product_id", "damaged_ok", "returned_ok"}]; products left out are accepted as reported.
create function core.review_vendor_report(p_report_id uuid, p_lines jsonb default '[]', p_note text default null)
returns core.vendor_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_rep   core.vendor_reports;
  v_loc   core.inventory_locations;
  v_store uuid;
  v_mov   core.stock_movements;
  v_less  record;
begin
  select * into v_rep from core.vendor_reports where id = p_report_id for update;
  if not found then
    raise exception 'Report not found';
  end if;
  select * into v_loc from core.inventory_locations where id = v_rep.location_id;
  if v_me is null or not hr.has_permission('vendor.manage', v_loc.branch_id) then
    raise exception 'You are not allowed to check damage and returns for %', v_loc.name using errcode = '42501';
  end if;
  if v_rep.created_by = v_me then
    raise exception 'Someone else must check your own report' using errcode = '42501';
  end if;
  if v_rep.reviewed_at is not null then
    raise exception '% was already checked', v_rep.ref_no;
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_lines, '[]')) x
    left join core.vendor_report_lines l on l.report_id = v_rep.id and l.product_id = (x ->> 'product_id')::uuid
    where l.report_id is null
       or coalesce((x ->> 'damaged_ok')::integer, l.damaged) not between 0 and l.damaged
       or coalesce((x ->> 'returned_ok')::integer, l.returned) not between 0 and l.returned
  ) then
    raise exception 'Accepted damage and returns are between 0 and what was reported';
  end if;

  update core.vendor_report_lines l
  set damaged_ok  = coalesce((x.o ->> 'damaged_ok')::integer, l.damaged),
      returned_ok = coalesce((x.o ->> 'returned_ok')::integer, l.returned)
  from (select l2.product_id,
               (select e from jsonb_array_elements(coalesce(p_lines, '[]')) e where (e ->> 'product_id')::uuid = l2.product_id limit 1) as o
        from core.vendor_report_lines l2 where l2.report_id = v_rep.id) x
  where l.report_id = v_rep.id and l.product_id = x.product_id;

  if exists (select 1 from core.vendor_report_lines where report_id = v_rep.id and (damaged_ok < damaged or returned_ok < returned))
     and nullif(btrim(p_note), '') is null then
    raise exception 'Say why some damage or returns are not accepted';
  end if;

  -- Returns that never reached the store: the report added them to its stock, so take them off again.
  if exists (select 1 from core.vendor_report_lines where report_id = v_rep.id and returned_ok < returned) then
    select m.to_location_id into v_store from core.stock_movements m
    where m.kind = 'return' and m.occurred_on = v_rep.report_date and m.from_location_id = v_rep.location_id
      and m.note = 'Vendor report ' || v_rep.ref_no;
    perform 1 from core.stock_balances where location_id = v_store order by product_id for update;
    select p.name, coalesce(b.qty, 0) as have, l.returned - l.returned_ok as need into v_less
    from core.vendor_report_lines l
    join core.products p on p.id = l.product_id
    left join core.stock_balances b on b.location_id = v_store and b.product_id = l.product_id
    where l.report_id = v_rep.id and l.returned_ok < l.returned and coalesce(b.qty, 0) < l.returned - l.returned_ok
    limit 1;
    if found then
      raise exception 'The store has only % % left, so % can''t be taken off. Count the store''s stock first.', v_less.have, v_less.name, v_less.need;
    end if;
    insert into core.stock_movements (kind, occurred_on, note, created_by)
    values ('adjustment', (core.manila_now())::date, 'Returns not received, vendor report ' || v_rep.ref_no, v_me) returning * into v_mov;
    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    select v_mov.id, v_store, product_id, returned_ok - returned, v_mov.occurred_on
    from core.vendor_report_lines where report_id = v_rep.id and returned_ok < returned order by product_id;
  end if;

  update core.vendor_reports
  set accounted_value = (select coalesce(sum(charged * coalesce(unit_price, 0)), 0) from core.vendor_report_lines where report_id = v_rep.id),
      reviewed_by = v_me, reviewed_at = clock_timestamp(), review_note = nullif(btrim(p_note), '')
  where id = v_rep.id
  returning * into v_rep;
  return v_rep;
end;
$$;

-- ---------------------------------------------------------------------
-- The day's money, in one place. deduction_total, day_sales_split and
-- pos_total answer for any outlet, so only other functions may call them;
-- the apps go through outlet_day_money, which checks who is asking.
-- ---------------------------------------------------------------------
create function core.deduction_total(p_location_id uuid, p_day date, p_category text default null, p_status core.expense_status default 'approved')
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(amount), 0) from core.vendor_deductions
  where location_id = p_location_id and deduct_on = p_day and status = p_status and (p_category is null or category = p_category)
$$;

-- Expected sales of a vendor or kiosk on a day, before deductions: {"balut", "penoy", "other"}.
create function core.day_sales_split(p_location_id uuid, p_day date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'balut', coalesce(sum(x.amount) filter (where p.category in ('cooked_balut', 'raw_balut')), 0),
    'penoy', coalesce(sum(x.amount) filter (where p.category = 'penoy'), 0),
    'other', coalesce(sum(x.amount) filter (where p.category not in ('cooked_balut', 'raw_balut', 'penoy')), 0))
  from (
    select vl.product_id, vl.charged * coalesce(vl.unit_price, 0) as amount
    from core.vendor_reports r join core.vendor_report_lines vl on vl.report_id = r.id
    where r.location_id = p_location_id and r.report_date = p_day
    union all
    select sl.product_id, sl.amount
    from core.sales s join core.sale_lines sl on sl.sale_id = s.id
    where s.location_id = p_location_id and s.sold_on = p_day
    union all
    select rl.product_id, -rl.amount
    from core.sale_returns rt join core.sale_return_lines rl on rl.return_id = rt.id
    where rt.location_id = p_location_id and rt.returned_on = p_day
  ) x
  join core.products p on p.id = x.product_id
$$;

create function core.outlet_day_money(p_location_id uuid, p_day date)
returns table (pos numeric, salary numeric, other numeric, pending numeric, split jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select core.pos_total(l.id, p_day), core.deduction_total(l.id, p_day, 'salary'), core.deduction_total(l.id, p_day, 'other'),
         core.deduction_total(l.id, p_day, null, 'pending'), core.day_sales_split(l.id, p_day)
  from core.inventory_locations l
  where l.id = p_location_id and hr.has_permission('remittance.view', l.branch_id)
$$;

create function core.remittance_status(p_expected numeric, p_collected numeric, p_settled numeric)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_collected = 0 and p_settled is null and p_expected > 0 then 'unpaid'
    when p_expected - p_collected - coalesce(p_settled, 0) > 0 then 'short'
    when p_expected - p_collected - coalesce(p_settled, 0) < 0 then 'over'
    else 'settled'
  end
$$;

-- expected is now the final expected remittance (after approved deductions).
create or replace view core.v_collections with (security_invoker = true) as
select r.id as report_id, r.ref_no as report_ref, r.report_date,
       r.location_id, l.name as location_name, l.kind as location_kind, l.branch_id, coalesce(br.name, 'Central') as branch_name,
       coalesce(s.full_name, l.name) as reported_by,
       d.expected::numeric(12, 2) as expected,
       r.cash_sales + r.gcash_sales + m.pos as declared,
       coalesce(c.cash, 0::numeric) as collected_cash,
       coalesce(c.gcash, 0::numeric) as collected_gcash,
       coalesce(c.cash, 0::numeric) + coalesce(c.gcash, 0::numeric) as collected,
       d.expected - coalesce(c.cash, 0::numeric) - coalesce(c.gcash, 0::numeric) - coalesce(st.effect, 0::numeric) as balance,
       core.remittance_status(d.expected, coalesce(c.cash, 0::numeric) + coalesce(c.gcash, 0::numeric), st.effect) as status,
       coalesce(c.payments, '[]'::jsonb) as payments,
       coalesce(st.settlements, '[]'::jsonb) as settlements,
       (r.accounted_value + m.pos)::numeric(12, 2) as sales,
       m.split as sales_split,
       m.salary as salary_deductions,
       m.other as other_deductions,
       m.pending as pending_deductions,
       r.reviewed_at is null and exists (select 1 from core.vendor_report_lines vl where vl.report_id = r.id and vl.damaged + vl.returned > 0) as review_pending
from core.vendor_reports r
join core.inventory_locations l on l.id = r.location_id
left join core.branches br on br.id = l.branch_id
left join hr.v_staff_names s on s.id = r.created_by
cross join lateral core.outlet_day_money(r.location_id, r.report_date) m
cross join lateral (select r.accounted_value + m.pos - m.salary - m.other as expected) d
left join lateral (
  select sum(cc.cash) as cash, sum(cc.gcash) as gcash,
         jsonb_agg(jsonb_build_object('ref_no', cc.ref_no, 'received_on', cc.received_on, 'cash', cc.cash, 'gcash', cc.gcash, 'note', cc.note,
                                      'received_by', rb.full_name) order by cc.created_at) as payments
  from core.collections cc
  left join hr.v_staff_names rb on rb.id = cc.received_by
  where cc.report_id = r.id
) c on true
left join lateral (
  select sum(core.settlement_effect(ss.kind, ss.amount)) as effect,
         jsonb_agg(jsonb_build_object('ref_no', ss.ref_no, 'kind', ss.kind, 'amount', ss.amount, 'reason', ss.reason, 'settled_on', ss.settled_on,
                                      'settled_by', sb.full_name) order by ss.created_at) as settlements
  from core.settlements ss
  left join hr.v_staff_names sb on sb.id = ss.settled_by
  where ss.report_id = r.id
) st on true
where r.location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]);

-- The daily reports list shows what was accepted.
create or replace view core.v_vendor_reports with (security_invoker = true) as
select r.id, r.ref_no, r.location_id, l.name as location_name, l.kind as location_kind,
       coalesce(s.full_name, l.name) as reported_by, l.branch_id, coalesce(br.name, 'Central') as branch_name,
       r.report_date, r.cash_sales, r.gcash_sales, r.accounted_value,
       r.cash_sales + r.gcash_sales - r.accounted_value as difference,
       r.concerns, r.created_at,
       (select jsonb_agg(jsonb_build_object(
                 'product_id', vl.product_id, 'product', p.name, 'category', p.category, 'opening', vl.opening, 'received', vl.received,
                 'other_changes', vl.other_changes, 'returned', vl.returned, 'damaged', vl.damaged, 'ending', vl.ending, 'sold', vl.sold,
                 'unit_price', vl.unit_price, 'damaged_ok', vl.damaged_ok, 'returned_ok', vl.returned_ok, 'charged', vl.charged)
               order by p.name)
        from core.vendor_report_lines vl join core.products p on p.id = vl.product_id
        where vl.report_id = r.id) as lines,
       r.reviewed_at is null and exists (select 1 from core.vendor_report_lines vl where vl.report_id = r.id and vl.damaged + vl.returned > 0) as review_pending,
       rn.full_name as reviewed_by, r.review_note,
       r.created_by is distinct from hr.current_employee_id() and hr.has_permission('vendor.manage', l.branch_id) as can_review
from core.vendor_reports r
join core.inventory_locations l on l.id = r.location_id
left join core.branches br on br.id = l.branch_id
left join hr.v_staff_names s on s.id = r.created_by
left join hr.v_staff_names rn on rn.id = r.reviewed_by;

-- A vendor's (or kiosk attendant's) own remittances. Never anyone else's.
create function core.my_remittance(p_from date, p_to date)
returns table (
  report_id          uuid,
  report_ref         text,
  report_date        date,
  location_id        uuid,
  location_name      text,
  balut_sales        numeric,
  penoy_sales        numeric,
  other_sales        numeric,
  total_sales        numeric,
  salary_deductions  numeric,
  other_deductions   numeric,
  pending_deductions numeric,
  expected           numeric,
  paid               numeric,
  settled            numeric,
  balance            numeric,
  status             text,
  review_pending     boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.ref_no, r.report_date, l.id, l.name,
         (sp.s ->> 'balut')::numeric, (sp.s ->> 'penoy')::numeric, (sp.s ->> 'other')::numeric, x.sales,
         x.salary, x.other, core.deduction_total(l.id, r.report_date, null, 'pending'),
         x.sales - x.salary - x.other, x.paid, coalesce(x.settled, 0),
         x.sales - x.salary - x.other - x.paid - coalesce(x.settled, 0),
         core.remittance_status(x.sales - x.salary - x.other, x.paid, x.settled),
         r.reviewed_at is null and exists (select 1 from core.vendor_report_lines vl where vl.report_id = r.id and vl.damaged + vl.returned > 0)
  from core.inventory_locations l
  join core.vendor_reports r on r.location_id = l.id and r.report_date between p_from and p_to
  cross join lateral (select core.day_sales_split(l.id, r.report_date) as s) sp
  cross join lateral (
    select r.accounted_value + core.pos_total(l.id, r.report_date) as sales,
           core.deduction_total(l.id, r.report_date, 'salary') as salary,
           core.deduction_total(l.id, r.report_date, 'other') as other,
           (select coalesce(sum(c.cash + c.gcash), 0) from core.collections c where c.report_id = r.id) as paid,
           (select sum(core.settlement_effect(s.kind, s.amount)) from core.settlements s where s.report_id = r.id) as settled
  ) x
  where l.kind in ('vendor', 'kiosk') and coalesce(l.employee_id, l.attendant_id) = hr.current_employee_id()
  order by r.report_date desc, l.name
$$;

-- ---------------------------------------------------------------------
-- Everything else that works with the balance of a day
-- ---------------------------------------------------------------------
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

select pg_temp.patch('core.report_open_balance(uuid)', $q$core.pos_total(r.location_id, r.report_date)$q$,
  $q$core.pos_total(r.location_id, r.report_date) - core.deduction_total(r.location_id, r.report_date)$q$);
select pg_temp.patch('core.settle_collection(uuid, core.settlement_kind, numeric, text)', $q$core.pos_total(v_rep.location_id, v_rep.report_date)$q$,
  $q$core.pos_total(v_rep.location_id, v_rep.report_date) - core.deduction_total(v_rep.location_id, v_rep.report_date)$q$);

-- The statement charges the day's sales and lists each deduction on its own line.
select pg_temp.patch('core.outlet_statement(uuid, date, date)', $q$           v.expected as charge, 0::numeric as credit, v.report_date::timestamptz as at
    from core.v_collections v
    where v.location_id = p_location_id and v.report_date <= p_to$q$, $q$           v.sales as charge, 0::numeric as credit, v.report_date::timestamptz as at
    from core.v_collections v
    where v.location_id = p_location_id and v.report_date <= p_to
    union all
    select d.deduct_on, 1, d.category || '_deduction', d.ref_no, d.description, n.full_name, null, null, 0, d.amount, d.created_at
    from core.vendor_deductions d
    left join hr.v_staff_names n on n.id = d.created_by
    where d.location_id = p_location_id and d.deduct_on <= p_to and d.status = 'approved'
      -- Like the sales, a deduction counts once the day's report is in.
      and exists (select 1 from core.vendor_reports r where r.location_id = d.location_id and r.report_date = d.deduct_on)$q$);

-- Vendor performance: what was deducted (new column, so drop and recreate).
do $$
declare v_src text; v_new text;
begin
  v_src := replace(pg_get_functiondef('core.vendor_performance(date, date)'::regprocedure), E'\r', '');
  v_new := replace(replace(v_src, 'concerns integer)', 'concerns integer, deductions numeric)'),
    $q$(select count(*) from r where r.location_id = o.id and r.concerns is not null)::integer$q$,
    $q$(select count(*) from r where r.location_id = o.id and r.concerns is not null)::integer,
         coalesce((select sum(d.amount) from r join core.vendor_deductions d on d.location_id = r.location_id and d.deduct_on = r.report_date and d.status = 'approved'
                   where r.location_id = o.id), 0)$q$);
  if length(v_new) < length(v_src) + 200 then
    raise exception 'vendor_performance patch failed';
  end if;
  drop function core.vendor_performance(date, date);
  execute v_new;
end $$;

-- Profit: damage and returns that were charged are revenue; approved deductions are expenses of the branch.
-- The cost of refused damage is already in "stock lost"; a refused return's cost goes with the sale.
select pg_temp.patch('core.sales_with_cost(date, date)', $q$vl.sold, vl.sold, vl.sold * vl.unit_price$q$,
  $q$vl.charged, vl.sold + vl.returned - coalesce(vl.returned_ok, vl.returned), vl.charged * vl.unit_price$q$);
select pg_temp.patch('core.sales_with_cost(date, date)', $q$and vl.sold > 0$q$, $q$and vl.charged > 0$q$);
select pg_temp.patch('core.branch_profit(date, date)', $q$    from core.expenses e
    where e.status = 'approved' and e.spent_on between p_from and p_to and hr.has_permission('profit.view')$q$,
$q$    from (
      select x.branch_id, x.amount from core.expenses x where x.status = 'approved' and x.spent_on between p_from and p_to
      union all
      select l.branch_id, d.amount from core.vendor_deductions d join core.inventory_locations l on l.id = d.location_id
      where d.status = 'approved' and d.deduct_on between p_from and p_to
    ) e
    where hr.has_permission('profit.view')$q$);

-- Deductions can be entered without a connection.
select pg_temp.patch('core.run_once(uuid, text, jsonb)', $q$'core.submit_vendor_report',$q$, $q$'core.submit_vendor_report', 'core.submit_deduction',$q$);

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
revoke all on core.vendor_deductions, core.v_deductions from anon, authenticated;
grant select on core.vendor_deductions, core.v_deductions to authenticated;
grant all on core.vendor_deductions, core.v_deductions to service_role;
grant usage on sequence core.vendor_deduction_ref_seq to service_role;

revoke all on function core.submit_deduction(uuid, date, text, numeric, text), core.attach_deduction_photo(uuid, text), core.cancel_deduction(uuid),
                       core.decide_deduction(uuid, boolean, text), core.review_vendor_report(uuid, jsonb, text), core.outlet_day_money(uuid, date),
                       core.deduction_total(uuid, date, text, core.expense_status), core.day_sales_split(uuid, date), core.pos_total(uuid, date),
                       core.remittance_status(numeric, numeric, numeric), core.my_remittance(date, date), core.vendor_performance(date, date)
  from public, anon, authenticated;
grant execute on function core.submit_deduction(uuid, date, text, numeric, text), core.attach_deduction_photo(uuid, text), core.cancel_deduction(uuid),
                          core.decide_deduction(uuid, boolean, text), core.review_vendor_report(uuid, jsonb, text), core.outlet_day_money(uuid, date),
                          core.remittance_status(numeric, numeric, numeric), core.my_remittance(date, date), core.vendor_performance(date, date)
  to authenticated, service_role;
grant execute on function core.deduction_total(uuid, date, text, core.expense_status), core.day_sales_split(uuid, date) to service_role;
