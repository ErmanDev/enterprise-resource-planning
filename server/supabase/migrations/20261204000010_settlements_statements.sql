-- =====================================================================
-- Shortages, settlements and vendor statements (sprint plan M7, Sprint 13).
--
-- A report that stays short or over after the money is counted is settled
-- by a finance supervisor, with a reason, in one of four ways:
--   shortage: deduction (taken from the vendor's pay) or write_off (the company absorbs it)
--   excess:   refund (handed back) or kept (the company keeps it)
-- Settlements are never edited. A statement lists, per vendor or kiosk, every
-- report, payment and settlement with a running balance, ready to print.
-- =====================================================================

create type core.settlement_kind as enum ('deduction', 'write_off', 'refund', 'kept');

create sequence core.settlement_ref_seq;

create table core.settlements (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text not null unique default core.format_ref('SET', nextval('core.settlement_ref_seq')),
  report_id   uuid not null references core.vendor_reports (id),
  location_id uuid not null references core.inventory_locations (id),  -- the report's outlet, for access rules
  kind        core.settlement_kind not null,
  amount      numeric(12, 2) not null check (amount > 0),
  reason      text not null check (btrim(reason) <> ''),
  settled_on  date not null,
  settled_by  uuid not null references hr.employees (id),
  created_at  timestamptz not null default clock_timestamp()
);
create index settlements_report_idx     on core.settlements (report_id);
create index settlements_location_idx   on core.settlements (location_id, settled_on);
create index settlements_settled_by_idx on core.settlements (settled_by);

create trigger settlements_audit after insert or update or delete on core.settlements for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('remittance.settle', 'Close a shortage or excess: pay deduction, write-off, refund or keep');

insert into hr.role_permissions (role_id, permission_code)
select r.id, 'remittance.settle' from hr.roles r where r.code in ('ceo', 'coo', 'finance_supervisor');

-- How much a settlement takes off what the outlet owes (negative for excess).
create function core.settlement_effect(p_kind core.settlement_kind, p_amount numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_kind in ('deduction', 'write_off') then p_amount else -p_amount end
$$;

-- ---------------------------------------------------------------------
-- Expected vs actual, now with settlements (new columns last).
-- ---------------------------------------------------------------------
create or replace view core.v_collections with (security_invoker = true) as
select r.id as report_id, r.ref_no as report_ref, r.report_date, r.location_id,
       l.name as location_name, l.kind as location_kind, l.branch_id, coalesce(br.name, 'Central') as branch_name,
       coalesce(s.full_name, l.name) as reported_by,
       r.accounted_value as expected,
       r.cash_sales + r.gcash_sales as declared,
       coalesce(c.cash, 0) as collected_cash,
       coalesce(c.gcash, 0) as collected_gcash,
       coalesce(c.cash, 0) + coalesce(c.gcash, 0) as collected,
       r.accounted_value - coalesce(c.cash, 0) - coalesce(c.gcash, 0) - coalesce(st.effect, 0) as balance,
       case
         when coalesce(c.cash, 0) + coalesce(c.gcash, 0) = 0 and st.effect is null and r.accounted_value > 0 then 'unpaid'
         when r.accounted_value - coalesce(c.cash, 0) - coalesce(c.gcash, 0) - coalesce(st.effect, 0) > 0 then 'short'
         when r.accounted_value - coalesce(c.cash, 0) - coalesce(c.gcash, 0) - coalesce(st.effect, 0) < 0 then 'over'
         else 'settled'
       end as status,
       coalesce(c.payments, '[]') as payments,
       coalesce(st.settlements, '[]') as settlements
from core.vendor_reports r
join core.inventory_locations l on l.id = r.location_id
left join core.branches br on br.id = l.branch_id
left join hr.v_staff_names s on s.id = r.created_by
left join lateral (
  select sum(cc.cash) as cash, sum(cc.gcash) as gcash,
         jsonb_agg(jsonb_build_object('ref_no', cc.ref_no, 'received_on', cc.received_on, 'cash', cc.cash, 'gcash', cc.gcash,
                                      'note', cc.note, 'received_by', rb.full_name) order by cc.created_at) as payments
  from core.collections cc
  left join hr.v_staff_names rb on rb.id = cc.received_by
  where cc.report_id = r.id
) c on true
left join lateral (
  select sum(core.settlement_effect(ss.kind, ss.amount)) as effect,
         jsonb_agg(jsonb_build_object('ref_no', ss.ref_no, 'kind', ss.kind, 'amount', ss.amount, 'reason', ss.reason,
                                      'settled_on', ss.settled_on, 'settled_by', sb.full_name) order by ss.created_at) as settlements
  from core.settlements ss
  left join hr.v_staff_names sb on sb.id = ss.settled_by
  where ss.report_id = r.id
) st on true
where r.location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]);

-- ---------------------------------------------------------------------
-- Settle what is left on a report.
-- ---------------------------------------------------------------------
create function core.settle_collection(
  p_report_id uuid,
  p_kind      core.settlement_kind,
  p_amount    numeric,
  p_reason    text
)
returns core.settlements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := hr.current_employee_id();
  v_rep     core.vendor_reports;
  v_loc     core.inventory_locations;
  v_balance numeric;
  v_set     core.settlements;
begin
  if v_me is null then
    raise exception 'Only active employees can settle' using errcode = '42501';
  end if;
  -- Locked so two people settling the same report can't both take the balance.
  select * into v_rep from core.vendor_reports where id = p_report_id for update;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  select * into v_loc from core.inventory_locations where id = v_rep.location_id;
  if not hr.has_permission('remittance.settle', v_loc.branch_id) then
    raise exception 'You are not allowed to settle collections for %', v_loc.name using errcode = '42501';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'Say why it is settled this way';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter the amount to settle';
  end if;

  v_balance := v_rep.accounted_value
    - coalesce((select sum(cash + gcash) from core.collections where report_id = v_rep.id), 0)
    - coalesce((select sum(core.settlement_effect(kind, amount)) from core.settlements where report_id = v_rep.id), 0);

  if p_kind in ('deduction', 'write_off') and v_balance <= 0 then
    raise exception 'Nothing is short on this report';
  end if;
  if p_kind in ('refund', 'kept') and v_balance >= 0 then
    raise exception 'Nothing was received beyond what was expected';
  end if;
  if round(p_amount, 2) > abs(v_balance) then
    raise exception 'Only % is left to settle', abs(v_balance);
  end if;

  insert into core.settlements (report_id, location_id, kind, amount, reason, settled_on, settled_by)
  values (v_rep.id, v_rep.location_id, p_kind, round(p_amount, 2), btrim(p_reason), (core.manila_now())::date, v_me)
  returning * into v_set;
  return v_set;
end;
$$;

-- ---------------------------------------------------------------------
-- A vendor or kiosk statement: opening balance, then every report (charge),
-- payment and settlement in the period with the running balance owed.
-- Runs as the caller, so it only covers what they may see.
-- ---------------------------------------------------------------------
create function core.outlet_statement(p_location_id uuid, p_from date, p_to date)
returns table (
  entry_date date,
  entry_kind text,     -- opening, report, payment, deduction, write_off, refund, kept
  ref_no     text,
  note       text,
  by_name    text,
  cash       numeric,
  gcash      numeric,
  charge     numeric,  -- adds to what they owe
  credit     numeric,  -- takes off what they owe
  balance    numeric
)
language sql
stable
set search_path = ''
as $$
  with entries as (
    select v.report_date as day, 0 as seq, 'report' as kind, v.report_ref as ref_no, null::text as note,
           v.reported_by as by_name, null::numeric as cash, null::numeric as gcash,
           v.expected as charge, 0::numeric as credit, v.report_date::timestamptz as at
    from core.v_collections v
    where v.location_id = p_location_id and v.report_date <= p_to
    union all
    select c.received_on, 1, 'payment', c.ref_no, c.note, n.full_name, c.cash, c.gcash, 0, c.cash + c.gcash, c.created_at
    from core.collections c
    left join hr.v_staff_names n on n.id = c.received_by
    where c.location_id = p_location_id and c.received_on <= p_to
    union all
    select s.settled_on, 2, s.kind::text, s.ref_no, s.reason, n.full_name, null, null,
           greatest(-core.settlement_effect(s.kind, s.amount), 0), greatest(core.settlement_effect(s.kind, s.amount), 0), s.created_at
    from core.settlements s
    left join hr.v_staff_names n on n.id = s.settled_by
    where s.location_id = p_location_id and s.settled_on <= p_to
  ),
  running as (
    select e.*, row_number() over w as n, sum(e.charge - e.credit) over (w rows between unbounded preceding and current row) as bal
    from entries e
    window w as (order by e.day, e.seq, e.at, e.ref_no)
  )
  select x.day, x.kind, x.ref_no, x.note, x.by_name, x.cash, x.gcash, x.charge, x.credit, x.bal
  from (
    select p_from as day, 'opening' as kind, null::text as ref_no, null::text as note, null::text as by_name,
           null::numeric as cash, null::numeric as gcash, null::numeric as charge, null::numeric as credit,
           coalesce((select sum(charge - credit) from entries where day < p_from), 0) as bal, 0::bigint as n
    union all
    select r.day, r.kind, r.ref_no, r.note, r.by_name, r.cash, r.gcash, r.charge, r.credit, r.bal, r.n
    from running r
    where r.day >= p_from
  ) x
  order by x.n
$$;

alter table core.settlements enable row level security;
create policy settlements_read on core.settlements for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]));

revoke all on core.settlements from anon, authenticated;
grant select on core.settlements to authenticated;
grant all on core.settlements to service_role;
grant usage on sequence core.settlement_ref_seq to service_role;

revoke all on function core.settle_collection(uuid, core.settlement_kind, numeric, text),
                       core.outlet_statement(uuid, date, date),
                       core.settlement_effect(core.settlement_kind, numeric) from public, anon;
grant execute on function core.settle_collection(uuid, core.settlement_kind, numeric, text),
                          core.outlet_statement(uuid, date, date),
                          core.settlement_effect(core.settlement_kind, numeric) to authenticated, service_role;
