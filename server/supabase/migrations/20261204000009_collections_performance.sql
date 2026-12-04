-- =====================================================================
-- Collections (sprint plan M7, Sprint 12) and vendor performance (M5).
--
-- Expected collection = a daily report's accounted sales. Actual collection
-- = money a branch manager or finance actually received for that report,
-- in cash and GCash, possibly in parts. The balance shows what is still
-- owed (short) or received beyond it (over). Collections are never edited;
-- settlements and statements come next sprint.
--
-- Vendor performance looks past sales volume: how often they report, how
-- much of what they carry they sell, damage, and how much has been collected.
-- =====================================================================

create sequence core.collection_ref_seq;

create table core.collections (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text not null unique default core.format_ref('COL', nextval('core.collection_ref_seq')),
  report_id   uuid not null references core.vendor_reports (id),
  location_id uuid not null references core.inventory_locations (id),  -- the report's outlet, for access rules
  received_on date not null,
  cash        numeric(12, 2) not null default 0 check (cash >= 0),
  gcash       numeric(12, 2) not null default 0 check (gcash >= 0),
  note        text,
  received_by uuid not null references hr.employees (id),
  created_at  timestamptz not null default clock_timestamp(),
  constraint collections_some_money check (cash + gcash > 0)
);
create index collections_report_idx      on core.collections (report_id);
create index collections_location_idx    on core.collections (location_id, received_on);
create index collections_received_by_idx on core.collections (received_by);

create trigger collections_audit after insert or update or delete on core.collections for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('remittance.view',   'See expected and actual collections (company-wide, or for an assigned branch)'),
  ('remittance.record', 'Record money received from a vendor or kiosk against their daily report');

insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'remittance.view'), ('ceo', 'remittance.record'),
  ('coo', 'remittance.view'), ('coo', 'remittance.record'),
  ('branch_manager', 'remittance.view'), ('branch_manager', 'remittance.record'),
  ('finance_supervisor', 'remittance.view'), ('finance_supervisor', 'remittance.record'),
  ('finance_staff', 'remittance.view'), ('finance_staff', 'remittance.record'),
  ('head_of_vendors', 'remittance.view')
) as p (role_code, code) on p.role_code = r.code;

-- ---------------------------------------------------------------------
-- Record money received for a daily report.
-- ---------------------------------------------------------------------
create function core.record_collection(
  p_report_id   uuid,
  p_cash        numeric,
  p_gcash       numeric,
  p_received_on date default null,
  p_note        text default null
)
returns core.collections
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_rep core.vendor_reports;
  v_loc core.inventory_locations;
  v_day date := coalesce(p_received_on, (core.manila_now())::date);
  v_col core.collections;
begin
  if v_me is null then
    raise exception 'Only active employees can record a collection' using errcode = '42501';
  end if;
  select * into v_rep from core.vendor_reports where id = p_report_id;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  select * into v_loc from core.inventory_locations where id = v_rep.location_id;
  if not hr.has_permission('remittance.record', v_loc.branch_id) then
    raise exception 'You are not allowed to record collections for %', v_loc.name using errcode = '42501';
  end if;
  if v_day > (core.manila_now())::date then
    raise exception 'The date can''t be in the future';
  end if;
  if v_day < v_rep.report_date then
    raise exception 'Money can''t be received before the day it was earned';
  end if;
  if coalesce(p_cash, 0) < 0 or coalesce(p_gcash, 0) < 0 or coalesce(p_cash, 0) + coalesce(p_gcash, 0) <= 0 then
    raise exception 'Enter the cash or GCash received';
  end if;

  insert into core.collections (report_id, location_id, received_on, cash, gcash, note, received_by)
  values (v_rep.id, v_rep.location_id, v_day, round(coalesce(p_cash, 0), 2), round(coalesce(p_gcash, 0), 2), nullif(btrim(p_note), ''), v_me)
  returning * into v_col;
  return v_col;
end;
$$;

-- ---------------------------------------------------------------------
-- Expected vs actual, per daily report (security_invoker: RLS decides).
-- ---------------------------------------------------------------------
create view core.v_collections with (security_invoker = true) as
select r.id as report_id, r.ref_no as report_ref, r.report_date, r.location_id,
       l.name as location_name, l.kind as location_kind, l.branch_id, coalesce(br.name, 'Central') as branch_name,
       coalesce(s.full_name, l.name) as reported_by,
       r.accounted_value as expected,
       r.cash_sales + r.gcash_sales as declared,
       coalesce(c.cash, 0) as collected_cash,
       coalesce(c.gcash, 0) as collected_gcash,
       coalesce(c.cash, 0) + coalesce(c.gcash, 0) as collected,
       r.accounted_value - coalesce(c.cash, 0) - coalesce(c.gcash, 0) as balance,
       case
         when coalesce(c.cash, 0) + coalesce(c.gcash, 0) = 0 and r.accounted_value > 0 then 'unpaid'
         when r.accounted_value - coalesce(c.cash, 0) - coalesce(c.gcash, 0) > 0 then 'short'
         when r.accounted_value - coalesce(c.cash, 0) - coalesce(c.gcash, 0) < 0 then 'over'
         else 'settled'
       end as status,
       coalesce(c.payments, '[]') as payments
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
where r.location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]);

-- ---------------------------------------------------------------------
-- Vendor performance over a period, per vendor or kiosk (runs as the caller).
-- ---------------------------------------------------------------------
create function core.vendor_performance(p_from date, p_to date)
returns table (
  location_id uuid,
  days_out    integer,   -- days stock was issued to them or they reported
  reports     integer,
  available   integer,   -- opening + received, summed over reported days
  sold        integer,
  damaged     integer,
  returned    integer,
  accounted   numeric,
  collected   numeric,
  concerns    integer
)
language sql
stable
set search_path = ''
as $$
  with outlets as (
    select id from core.inventory_locations where kind in ('vendor', 'kiosk')
  ),
  r as (
    select vr.id, vr.location_id, vr.report_date, vr.accounted_value, vr.concerns
    from core.vendor_reports vr
    where vr.report_date between p_from and p_to
  ),
  lines as (
    select r.location_id, sum(l.opening + l.received) as available, sum(l.sold) as sold,
           sum(l.damaged) as damaged, sum(l.returned) as returned
    from r join core.vendor_report_lines l on l.report_id = r.id
    group by r.location_id
  ),
  money as (
    select r.location_id, sum(c.cash + c.gcash) as collected
    from r join core.collections c on c.report_id = r.id
    group by r.location_id
  ),
  days as (
    select x.location_id, count(distinct x.day) as n
    from (
      select sl.location_id, sl.occurred_on as day
      from outlets o
      join core.stock_movement_lines sl on sl.location_id = o.id and sl.occurred_on between p_from and p_to and sl.qty > 0
      union
      select r.location_id, r.report_date from r
    ) x
    group by x.location_id
  )
  select o.id,
         coalesce(d.n, 0)::integer,
         (select count(*) from r where r.location_id = o.id)::integer,
         coalesce(ln.available, 0)::integer, coalesce(ln.sold, 0)::integer,
         coalesce(ln.damaged, 0)::integer, coalesce(ln.returned, 0)::integer,
         coalesce((select sum(r.accounted_value) from r where r.location_id = o.id), 0),
         coalesce(m.collected, 0),
         (select count(*) from r where r.location_id = o.id and r.concerns is not null)::integer
  from outlets o
  left join days d on d.location_id = o.id
  left join lines ln on ln.location_id = o.id
  left join money m on m.location_id = o.id
  where d.n is not null
$$;

alter table core.collections enable row level security;
create policy collections_read on core.collections for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('remittance.view'))::uuid[]));

revoke all on core.collections, core.v_collections from anon, authenticated;
grant select on core.collections, core.v_collections to authenticated;
grant all on core.collections, core.v_collections to service_role;
grant usage on sequence core.collection_ref_seq to service_role;

revoke all on function core.record_collection(uuid, numeric, numeric, date, text), core.vendor_performance(date, date) from public, anon;
grant execute on function core.record_collection(uuid, numeric, numeric, date, text), core.vendor_performance(date, date) to authenticated, service_role;
