-- =====================================================================
-- Vendor daily report and accounted sales (sprint plan M5, Sprint 11).
--
-- At the end of the day a vendor (or kiosk attendant) reports, per product,
-- what is left, what was damaged and what goes back to the branch store,
-- plus the cash and GCash taken. The system works out the rest:
--
--   opening + received + other changes − returned − damaged − ending = sold
--
-- "Sold" is the accounted sales quantity; at the day's retail price it is
-- the accounted sales value, which finance compares with the money later.
-- Saving the report posts the damage, the return to the branch store and the
-- sale to the stock ledger, so the vendor's stock on hand equals the count.
--
-- The phone may send a report more than once (offline, dropped connection):
-- each carries the phone's own id, and a resend returns the saved report.
-- =====================================================================

alter type core.movement_kind add value 'sale';

create sequence core.vendor_report_ref_seq;

create table core.vendor_reports (
  id              uuid primary key default gen_random_uuid(),
  ref_no          text not null unique default core.format_ref('VDR', nextval('core.vendor_report_ref_seq')),
  location_id     uuid not null references core.inventory_locations (id),
  report_date     date not null,
  cash_sales      numeric(12, 2) not null default 0 check (cash_sales >= 0),
  gcash_sales     numeric(12, 2) not null default 0 check (gcash_sales >= 0),
  accounted_value numeric(12, 2) not null,     -- sold × the day's price, all products
  concerns        text,
  client_id       uuid not null unique,         -- the phone's id for this report
  created_by      uuid not null references hr.employees (id),
  created_at      timestamptz not null default clock_timestamp(),
  unique (location_id, report_date)
);
create index vendor_reports_date_idx       on core.vendor_reports (report_date);
create index vendor_reports_created_by_idx on core.vendor_reports (created_by);

create table core.vendor_report_lines (
  report_id     uuid not null references core.vendor_reports (id),
  product_id    uuid not null references core.products (id),
  opening       integer not null,
  received      integer not null,
  other_changes integer not null,               -- anything else recorded that day (signed)
  returned      integer not null check (returned >= 0),
  damaged       integer not null check (damaged >= 0),
  ending        integer not null check (ending >= 0),
  sold          integer not null check (sold >= 0),
  unit_price    numeric(12, 2),                 -- the price that day; null if none was set
  primary key (report_id, product_id)
);
create index vendor_report_lines_product_idx on core.vendor_report_lines (product_id);

create trigger vendor_reports_audit after insert or update or delete on core.vendor_reports for each row execute function audit.log_change();

-- Day summary: sales count as stock going out (new column, so drop and recreate).
drop function core.stock_day_summary(uuid, date);
create function core.stock_day_summary(p_location_id uuid, p_day date)
returns table (
  product_id   uuid,
  product_name text,
  unit         text,
  start_qty    integer,
  received     integer,
  moved_in     integer,
  moved_out    integer,
  damaged      integer,
  adjusted     integer,
  count_fix    integer,
  sold         integer,
  end_qty      integer
)
language sql
stable
set search_path = ''
as $$
  with day as (
    select sl.product_id,
           sum(sl.qty) as net,
           sum(sl.qty) filter (where m.kind::text in ('opening', 'receipt')) as received,
           sum(sl.qty) filter (where m.kind::text in ('transfer', 'return') and sl.qty > 0) as moved_in,
           -sum(sl.qty) filter (where m.kind::text in ('transfer', 'return') and sl.qty < 0) as moved_out,
           -sum(sl.qty) filter (where m.kind::text = 'damage') as damaged,
           sum(sl.qty) filter (where m.kind::text = 'adjustment') as adjusted,
           sum(sl.qty) filter (where m.kind::text = 'count') as count_fix,
           -sum(sl.qty) filter (where m.kind::text = 'sale') as sold
    from core.stock_movement_lines sl
    join core.stock_movements m on m.id = sl.movement_id
    where sl.location_id = p_location_id and sl.occurred_on = p_day
    group by sl.product_id
  ),
  later as (
    select sl.product_id, sum(sl.qty) as net
    from core.stock_movement_lines sl
    where sl.location_id = p_location_id and sl.occurred_on > p_day
    group by sl.product_id
  ),
  per_product as (
    select b.product_id, p.name as product_name, p.unit,
           (b.qty - coalesce(lt.net, 0))::integer as end_qty,
           d.net, d.received, d.moved_in, d.moved_out, d.damaged, d.adjusted, d.count_fix, d.sold
    from core.stock_balances b
    join core.products p on p.id = b.product_id
    left join day d on d.product_id = b.product_id
    left join later lt on lt.product_id = b.product_id
    where b.location_id = p_location_id
  )
  select r.product_id, r.product_name, r.unit,
         (r.end_qty - coalesce(r.net, 0))::integer,
         coalesce(r.received, 0)::integer, coalesce(r.moved_in, 0)::integer, coalesce(r.moved_out, 0)::integer,
         coalesce(r.damaged, 0)::integer, coalesce(r.adjusted, 0)::integer, coalesce(r.count_fix, 0)::integer,
         coalesce(r.sold, 0)::integer,
         r.end_qty
  from per_product r
  where r.end_qty <> 0 or r.net is not null or r.end_qty - coalesce(r.net, 0) <> 0
  order by r.product_name
$$;
revoke all on function core.stock_day_summary(uuid, date) from public, anon;
grant execute on function core.stock_day_summary(uuid, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- What a vendor's form starts from: per product, the day so far and the
-- price. Runs as the caller, so a vendor only gets their own location.
-- ---------------------------------------------------------------------
create function core.vendor_day(p_location_id uuid, p_day date)
returns table (
  product_id    uuid,
  product_name  text,
  unit          text,
  opening       integer,
  received      integer,
  other_changes integer,
  expected_end  integer,
  unit_price    numeric
)
language sql
stable
set search_path = ''
as $$
  select s.product_id, s.product_name, s.unit, s.start_qty,
         s.received + s.moved_in,
         s.adjusted + s.count_fix - s.moved_out - s.damaged - s.sold,
         s.end_qty,
         core.price_on(s.product_id, 'retail', l.branch_id, p_day)
  from core.stock_day_summary(p_location_id, p_day) s
  join core.inventory_locations l on l.id = p_location_id
$$;

-- ---------------------------------------------------------------------
-- Send the day's report. p_lines: [{"product_id", "ending", "damaged", "returned"}]
-- for every product the vendor had that day.
-- ---------------------------------------------------------------------
create function core.submit_vendor_report(
  p_client_id   uuid,
  p_location_id uuid,
  p_report_date date,
  p_lines       jsonb,
  p_cash        numeric default 0,
  p_gcash       numeric default 0,
  p_concerns    text default null
)
returns core.vendor_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := hr.current_employee_id();
  v_loc     core.inventory_locations;
  v_rep     core.vendor_reports;
  v_store   uuid;
  v_mov     core.stock_movements;
  v_bad     text;
begin
  if v_me is null then
    raise exception 'Only active employees can send a report' using errcode = '42501';
  end if;

  -- A resend of a report that was already saved: hand back the saved one.
  select * into v_rep from core.vendor_reports where client_id = p_client_id;
  if found then
    if v_rep.created_by <> v_me then
      raise exception 'This report belongs to someone else' using errcode = '42501';
    end if;
    return v_rep;
  end if;

  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active or v_loc.kind not in ('vendor', 'kiosk')
     or v_me is distinct from coalesce(v_loc.employee_id, v_loc.attendant_id) then
    raise exception 'You can only report for your own vendor stock or kiosk' using errcode = '42501';
  end if;
  if p_report_date is null or p_report_date > (core.manila_now())::date then
    raise exception 'The report date can''t be in the future';
  end if;
  if p_report_date < (core.manila_now())::date - 7 then
    raise exception 'Reports older than a week can''t be sent from the phone. Ask your branch manager.';
  end if;
  if exists (select 1 from core.vendor_reports where location_id = p_location_id and report_date = p_report_date) then
    raise exception 'The report for % was already sent', to_char(p_report_date, 'Mon DD');
  end if;
  if exists (select 1 from core.vendor_reports where location_id = p_location_id and report_date > p_report_date) then
    raise exception 'A later day''s report was already sent. Ask your branch manager to fix earlier days.';
  end if;
  if coalesce(p_cash, 0) < 0 or coalesce(p_gcash, 0) < 0 then
    raise exception 'Cash and GCash can''t be negative';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'Add your products';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where coalesce((x ->> 'ending')::integer, -1) < 0
       or coalesce((x ->> 'damaged')::integer, 0) < 0
       or coalesce((x ->> 'returned')::integer, 0) < 0
  ) then
    raise exception 'Enter what is left of every product (0 if none), and no negative numbers';
  end if;

  -- Hold this location's stock while the day is worked out and posted.
  perform 1 from core.stock_balances where location_id = p_location_id order by product_id for update;

  if exists (
    select 1 from jsonb_array_elements(p_lines) x group by x ->> 'product_id' having count(*) > 1
  ) then
    raise exception 'The same product is listed twice';
  end if;

  drop table if exists pg_temp.day;
  create temp table pg_temp.day on commit drop as
  select d.product_id, d.product_name, d.opening, d.received, d.other_changes, d.expected_end, d.unit_price,
         coalesce((x ->> 'ending')::integer, 0)   as ending,
         coalesce((x ->> 'damaged')::integer, 0)  as damaged,
         coalesce((x ->> 'returned')::integer, 0) as returned,
         x is not null                             as reported
  from core.vendor_day(p_location_id, p_report_date) d
  left join jsonb_array_elements(p_lines) x on (x ->> 'product_id')::uuid = d.product_id;

  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where not exists (select 1 from pg_temp.day d where d.product_id = (x ->> 'product_id')::uuid)
  ) then
    raise exception 'A product in the report wasn''t in your stock that day';
  end if;
  select string_agg(product_name, ', ' order by product_name) into v_bad
  from pg_temp.day where not reported and (opening <> 0 or expected_end <> 0 or received <> 0);
  if v_bad is not null then
    raise exception 'Report every product you had. Missing: %', v_bad;
  end if;
  select string_agg(format('%s (you had %s, reported %s)', product_name, expected_end, ending + damaged + returned), ', ' order by product_name)
  into v_bad
  from pg_temp.day where ending + damaged + returned > expected_end;
  if v_bad is not null then
    raise exception 'Left + damaged + returned is more than you had: %', v_bad;
  end if;

  if exists (select 1 from pg_temp.day where returned > 0) then
    select id into v_store from core.inventory_locations
    where branch_id = v_loc.branch_id and kind = 'branch_store' and is_active
    order by created_at limit 1;
    if v_store is null then
      raise exception 'Your branch has no open store to return stock to. Ask your branch manager.';
    end if;
  end if;

  insert into core.vendor_reports (location_id, report_date, cash_sales, gcash_sales, accounted_value, concerns, client_id, created_by)
  select p_location_id, p_report_date, round(coalesce(p_cash, 0), 2), round(coalesce(p_gcash, 0), 2),
         coalesce(sum((expected_end - ending - damaged - returned) * coalesce(unit_price, 0)), 0),
         nullif(btrim(p_concerns), ''), p_client_id, v_me
  from pg_temp.day where reported
  returning * into v_rep;

  insert into core.vendor_report_lines (report_id, product_id, opening, received, other_changes, returned, damaged, ending, sold, unit_price)
  select v_rep.id, product_id, opening, received, other_changes, returned, damaged, ending,
         expected_end - ending - damaged - returned, unit_price
  from pg_temp.day where reported;

  -- Post the day to the ledger: damage, return to the store, then the sale.
  if exists (select 1 from pg_temp.day where damaged > 0) then
    insert into core.stock_movements (kind, occurred_on, note, created_by)
    values ('damage', p_report_date, 'Vendor report ' || v_rep.ref_no, v_me) returning * into v_mov;
    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    select v_mov.id, p_location_id, product_id, -damaged, p_report_date from pg_temp.day where damaged > 0 order by product_id;
  end if;
  if v_store is not null then
    insert into core.stock_movements (kind, occurred_on, note, created_by, from_location_id, to_location_id)
    values ('return', p_report_date, 'Vendor report ' || v_rep.ref_no, v_me, p_location_id, v_store) returning * into v_mov;
    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    select v_mov.id, loc, product_id, qty, p_report_date
    from (select p_location_id as loc, product_id, -returned as qty from pg_temp.day where returned > 0
          union all
          select v_store, product_id, returned from pg_temp.day where returned > 0) r
    order by loc, product_id;
  end if;
  if exists (select 1 from pg_temp.day where expected_end - ending - damaged - returned > 0) then
    insert into core.stock_movements (kind, occurred_on, note, created_by)
    values ('sale', p_report_date, 'Vendor report ' || v_rep.ref_no, v_me) returning * into v_mov;
    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    select v_mov.id, p_location_id, product_id, -(expected_end - ending - damaged - returned), p_report_date
    from pg_temp.day where expected_end - ending - damaged - returned > 0 order by product_id;
  end if;

  return v_rep;
end;
$$;

-- ---------------------------------------------------------------------
-- record_stock must not post sales by hand either (they come from reports).
-- ---------------------------------------------------------------------
create or replace function core.record_stock(
  p_kind           core.movement_kind,
  p_location_id    uuid,
  p_occurred_on    date,
  p_lines          jsonb,
  p_note           text default null,
  p_to_location_id uuid default null
)
returns core.stock_movements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_loc   core.inventory_locations;
  v_to    core.inventory_locations;
  v_mov   core.stock_movements;
  v_line  record;
  v_have  integer;
  v_moves boolean := p_kind::text in ('transfer', 'return');
  v_out   boolean := p_kind::text in ('transfer', 'return', 'damage');
  v_note  text := nullif(btrim(p_note), '');
begin
  if p_kind::text in ('count', 'sale') then
    raise exception 'Counts and sales come from a physical count or a vendor report, not from here';
  end if;
  if v_me is null then
    raise exception 'Only active employees can record stock' using errcode = '42501';
  end if;
  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active then
    raise exception 'Location not found or closed' using errcode = 'P0002';
  end if;
  if not hr.has_permission(case when p_kind = 'adjustment' then 'stock.adjust' else 'stock.record' end, v_loc.branch_id) then
    raise exception 'You are not allowed to record this at %', v_loc.name using errcode = '42501';
  end if;
  if v_moves then
    select * into v_to from core.inventory_locations where id = p_to_location_id;
    if not found or not v_to.is_active then
      raise exception 'Choose an open location to send the stock to' using errcode = 'P0002';
    end if;
    if v_to.id = v_loc.id then
      raise exception 'Send the stock to a different location';
    end if;
  elsif p_to_location_id is not null then
    raise exception 'Only transfers and returns send stock to another location';
  end if;
  if p_occurred_on is null or p_occurred_on > (core.manila_now())::date then
    raise exception 'The date can''t be in the future';
  end if;
  if v_note is null then
    case p_kind::text
      when 'adjustment' then raise exception 'Say why the stock is being adjusted';
      when 'damage'     then raise exception 'Say what was damaged and how';
      when 'return'     then raise exception 'Say why the stock is being returned';
      else null;
    end case;
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one product';
  end if;

  for v_line in
    select (x ->> 'product_id')::uuid as product_id, (x ->> 'qty')::integer as qty
    from jsonb_array_elements(p_lines) x
  loop
    if v_line.qty is null or v_line.qty = 0 then
      raise exception 'Enter a quantity for every product';
    end if;
    if p_kind <> 'adjustment' and v_line.qty < 0 then
      raise exception 'Quantities must be more than zero';
    end if;
    if not exists (select 1 from core.products where id = v_line.product_id and is_active) then
      raise exception 'Product not found or no longer active' using errcode = 'P0002';
    end if;
    if p_kind = 'opening' and exists (
      select 1 from core.stock_movement_lines
      where location_id = p_location_id and product_id = v_line.product_id
    ) then
      raise exception 'Opening stock is only for a product''s first record at a location. Use an adjustment instead.';
    end if;
  end loop;

  insert into core.stock_movements (kind, occurred_on, note, created_by, from_location_id, to_location_id)
  values (p_kind, p_occurred_on, v_note, v_me,
          case when v_moves then p_location_id end, case when v_moves then p_to_location_id end)
  returning * into v_mov;

  -- Lines go in (location, product) order so two movements touching the same
  -- balances always lock them in the same order and can't deadlock.
  for v_line in
    with input as (
      select (x ->> 'product_id')::uuid as product_id, (x ->> 'qty')::integer as qty
      from jsonb_array_elements(p_lines) x
    )
    select p_location_id as location_id, i.product_id, case when v_out then -i.qty else i.qty end as qty from input i
    union all
    select p_to_location_id, i.product_id, i.qty from input i where v_moves
    order by 1, 2
  loop
    if v_line.qty < 0 then
      select qty into v_have from core.stock_balances
      where location_id = v_line.location_id and product_id = v_line.product_id
      for update;
      if coalesce(v_have, 0) + v_line.qty < 0 then
        raise exception 'Not enough %: % on hand, can''t take away %',
          (select name from core.products where id = v_line.product_id), coalesce(v_have, 0), -v_line.qty;
      end if;
    end if;

    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    values (v_mov.id, v_line.location_id, v_line.product_id, v_line.qty, p_occurred_on);
  end loop;

  return v_mov;
exception
  when unique_violation then
    raise exception 'The same product is listed twice';
end;
$$;


-- ---------------------------------------------------------------------
-- Read model (security_invoker: RLS decides)
-- ---------------------------------------------------------------------
create view core.v_vendor_reports with (security_invoker = true) as
select r.id, r.ref_no, r.location_id, l.name as location_name, l.kind as location_kind,
       coalesce(s.full_name, l.name) as reported_by, l.branch_id, coalesce(br.name, 'Central') as branch_name,
       r.report_date, r.cash_sales, r.gcash_sales, r.accounted_value,
       r.cash_sales + r.gcash_sales - r.accounted_value as difference,
       r.concerns, r.created_at,
       (select jsonb_agg(jsonb_build_object(
                 'product', p.name, 'opening', vl.opening, 'received', vl.received, 'other_changes', vl.other_changes,
                 'returned', vl.returned, 'damaged', vl.damaged, 'ending', vl.ending, 'sold', vl.sold, 'unit_price', vl.unit_price)
               order by p.name)
        from core.vendor_report_lines vl join core.products p on p.id = vl.product_id
        where vl.report_id = r.id) as lines
from core.vendor_reports r
join core.inventory_locations l on l.id = r.location_id
left join core.branches br on br.id = l.branch_id
left join hr.v_staff_names s on s.id = r.created_by;

alter table core.vendor_reports      enable row level security;
alter table core.vendor_report_lines enable row level security;

create policy vendor_reports_read on core.vendor_reports for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('stock.view'))::uuid[]));
create policy vendor_report_lines_read on core.vendor_report_lines for select to authenticated
  using (exists (select 1 from core.vendor_reports r where r.id = vendor_report_lines.report_id));

revoke all on core.vendor_reports, core.vendor_report_lines, core.v_vendor_reports from anon, authenticated;
grant select on core.vendor_reports, core.vendor_report_lines, core.v_vendor_reports to authenticated;
grant all on core.vendor_reports, core.vendor_report_lines, core.v_vendor_reports to service_role;
grant usage on sequence core.vendor_report_ref_seq to service_role;

revoke all on function core.vendor_day(uuid, date), core.submit_vendor_report(uuid, uuid, date, jsonb, numeric, numeric, text) from public, anon;
grant execute on function core.vendor_day(uuid, date), core.submit_vendor_report(uuid, uuid, date, jsonb, numeric, numeric, text) to authenticated, service_role;
