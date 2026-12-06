-- =====================================================================
-- Branch daily report (sprint plan M4, Sprint 18).
--
-- At closing the branch manager closes the store's day: the system takes a
-- snapshot of the day's stock (opening, in, sold, damaged, ending) and the
-- counter sales (cash and GCash after refunds); the manager enters the cash
-- actually counted and any concerns. Short or over = counted − expected
-- cash. One report per store per day; reports are never edited.
-- =====================================================================

create sequence core.branch_report_ref_seq;

create table core.branch_reports (
  id            uuid primary key default gen_random_uuid(),
  ref_no        text not null unique default core.format_ref('BDR', nextval('core.branch_report_ref_seq')),
  location_id   uuid not null references core.inventory_locations (id),
  report_date   date not null,
  sales         integer not null,           -- counter sales that day
  sales_total   numeric(12, 2) not null,     -- gross
  refunded      numeric(12, 2) not null,
  cash_expected numeric(12, 2) not null,     -- cash sales − cash refunds
  gcash         numeric(12, 2) not null,     -- GCash sales − GCash refunds
  cash_counted  numeric(12, 2) not null check (cash_counted >= 0),
  stock         jsonb not null,              -- the day's stock summary per product, as it was at closing
  concerns      text,
  created_by    uuid not null references hr.employees (id),
  created_at    timestamptz not null default clock_timestamp(),
  unique (location_id, report_date)
);
create index branch_reports_date_idx       on core.branch_reports (report_date desc, ref_no desc);
create index branch_reports_created_by_idx on core.branch_reports (created_by);
create trigger branch_reports_audit after insert or update or delete on core.branch_reports for each row execute function audit.log_change();

create function core.submit_branch_report(p_location_id uuid, p_day date, p_cash_counted numeric, p_concerns text default null)
returns core.branch_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_loc core.inventory_locations;
  v_tot record;
  v_row core.branch_reports;
begin
  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active or v_loc.kind <> 'branch_store' then
    raise exception 'Daily reports are for an open branch store';
  end if;
  if v_me is null or not hr.has_permission('sales.record', v_loc.branch_id) then
    raise exception 'You are not allowed to close the day at %', v_loc.name using errcode = '42501';
  end if;
  if p_day is null or p_day > (core.manila_now())::date or p_day < (core.manila_now())::date - 7 then
    raise exception 'The report is for today or a day in the last week';
  end if;
  if p_cash_counted is null or p_cash_counted < 0 then
    raise exception 'Enter the cash counted at closing';
  end if;
  if exists (select 1 from core.branch_reports where location_id = p_location_id and report_date = p_day) then
    raise exception '% already has a report for %', v_loc.name, to_char(p_day, 'Mon DD, YYYY');
  end if;

  select * into v_tot from core.sales_day_totals(p_day, p_location_id);
  insert into core.branch_reports (location_id, report_date, sales, sales_total, refunded, cash_expected, gcash, cash_counted, stock, concerns, created_by)
  values (p_location_id, p_day, v_tot.sales, v_tot.total, v_tot.refunded, v_tot.cash, v_tot.gcash, round(p_cash_counted, 2),
          coalesce((select jsonb_agg(to_jsonb(s) - 'product_id' - 'unit' order by s.product_name) from core.stock_day_summary(p_location_id, p_day) s), '[]'),
          nullif(btrim(p_concerns), ''), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

create view core.v_branch_reports with (security_invoker = true) as
select r.id, r.ref_no, r.report_date, r.created_at, r.location_id, l.name as location_name, l.branch_id, b.name as branch_name,
       r.sales, r.sales_total, r.refunded, r.cash_expected, r.gcash, r.cash_counted,
       r.cash_counted - r.cash_expected as cash_diff, r.stock, r.concerns, n.full_name as closed_by
from core.branch_reports r
join core.inventory_locations l on l.id = r.location_id
left join core.branches b on b.id = l.branch_id
left join hr.v_staff_names n on n.id = r.created_by;

alter table core.branch_reports enable row level security;
create policy branch_reports_read on core.branch_reports for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('sales.view'))::uuid[]));
revoke all on core.branch_reports, core.v_branch_reports from anon, authenticated;
grant select on core.branch_reports, core.v_branch_reports to authenticated;
grant all on core.branch_reports, core.v_branch_reports to service_role;
grant usage on sequence core.branch_report_ref_seq to service_role;

revoke all on function core.submit_branch_report(uuid, date, numeric, text) from public, anon;
grant execute on function core.submit_branch_report(uuid, date, numeric, text) to authenticated, service_role;
