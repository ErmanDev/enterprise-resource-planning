-- =====================================================================
-- Returns (sprint plan M6, Sprint 15).
--
-- A customer brings back items from a sale (found by its receipt number).
-- Each returned item is either good to sell again (back on hand) or damaged
-- (counted as damage). The refund is the price on the original sale, paid
-- in cash, GCash or both, and a reason is required. Returns are never edited.
--
-- In the stock ledger a return is a sale in reverse (+qty, so "sold" for the
-- day goes down), plus a damage line for damaged items. Money a kiosk should
-- hand over (collections) and vendor performance use sales minus refunds.
-- =====================================================================

create type core.return_condition as enum ('resell', 'damaged');

create sequence core.return_ref_seq;

create table core.sale_returns (
  id           uuid primary key default gen_random_uuid(),
  ref_no       text not null unique,
  client_id    uuid not null unique,
  sale_id      uuid not null references core.sales (id),
  location_id  uuid not null references core.inventory_locations (id),  -- the sale's location
  returned_on  date not null,
  returned_at  timestamptz not null default now(),
  total        numeric(12, 2) not null check (total > 0),
  refund_cash  numeric(12, 2) not null default 0 check (refund_cash >= 0),
  refund_gcash numeric(12, 2) not null default 0 check (refund_gcash >= 0),
  reason       text not null check (btrim(reason) <> ''),
  created_by   uuid not null references hr.employees (id),
  created_at   timestamptz not null default clock_timestamp(),
  constraint sale_returns_refund_in_full check (refund_cash + refund_gcash = total)
);
create index sale_returns_sale_idx         on core.sale_returns (sale_id);
create index sale_returns_location_day_idx on core.sale_returns (location_id, returned_on);
create index sale_returns_day_idx          on core.sale_returns (returned_on);
create index sale_returns_created_by_idx   on core.sale_returns (created_by);

create table core.sale_return_lines (
  return_id  uuid not null references core.sale_returns (id),
  product_id uuid not null references core.products (id),
  condition  core.return_condition not null,
  qty        integer not null check (qty > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  amount     numeric(12, 2) generated always as (qty * unit_price) stored,
  primary key (return_id, product_id, condition)
);
create index sale_return_lines_product_idx on core.sale_return_lines (product_id);

create trigger sale_returns_audit after insert or update or delete on core.sale_returns for each row execute function audit.log_change();

-- ---------------------------------------------------------------------
-- Take back items from a sale. p_lines: [{"product_id", "qty", "condition"}].
-- ---------------------------------------------------------------------
create function core.record_return(
  p_client_id    uuid,
  p_sale_id      uuid,
  p_lines        jsonb,
  p_refund_cash  numeric,
  p_refund_gcash numeric,
  p_reason       text
)
returns core.sale_returns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_sale  core.sales;
  v_loc   core.inventory_locations;
  v_ret   core.sale_returns;
  v_day   date := (core.manila_now())::date;
  v_ref   text;
  v_total numeric;
  v_mov   core.stock_movements;
  v_bad   text;
begin
  if v_me is null then
    raise exception 'Only active employees can take a return' using errcode = '42501';
  end if;

  -- A resend of a return that was already saved: hand back the saved one.
  select * into v_ret from core.sale_returns where client_id = p_client_id;
  if found then
    if v_ret.created_by <> v_me then
      raise exception 'This return belongs to someone else' using errcode = '42501';
    end if;
    return v_ret;
  end if;

  -- Locked so two returns of the same sale can't both take the same items back.
  select * into v_sale from core.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found' using errcode = 'P0002';
  end if;
  select * into v_loc from core.inventory_locations where id = v_sale.location_id;
  if not v_loc.is_active then
    raise exception '% is closed', v_loc.name;
  end if;
  if not (hr.has_permission('sales.record', v_loc.branch_id) or (v_loc.kind = 'kiosk' and v_loc.attendant_id = v_me)) then
    raise exception 'You are not allowed to take returns at %', v_loc.name using errcode = '42501';
  end if;
  if v_sale.sold_on < v_day - 7 then
    raise exception 'Sales older than a week can''t be returned. Ask your branch manager.';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'Say why the items came back';
  end if;

  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Choose what is being returned';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where coalesce((x ->> 'qty')::integer, 0) <= 0 or coalesce(x ->> 'condition', '') not in ('resell', 'damaged')
  ) then
    raise exception 'Every returned item needs a quantity of at least 1 and whether it can be sold again';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x group by x ->> 'product_id', x ->> 'condition' having count(*) > 1) then
    raise exception 'The same product is listed twice';
  end if;

  drop table if exists pg_temp.back;
  create temp table pg_temp.back on commit drop as
  select (x ->> 'product_id')::uuid as product_id, (x ->> 'condition')::core.return_condition as condition,
         (x ->> 'qty')::integer as qty, sl.unit_price, p.name,
         sl.qty as sold,
         coalesce((select sum(rl.qty) from core.sale_return_lines rl join core.sale_returns r on r.id = rl.return_id
                   where r.sale_id = p_sale_id and rl.product_id = sl.product_id), 0) as already
  from jsonb_array_elements(p_lines) x
  left join core.sale_lines sl on sl.sale_id = p_sale_id and sl.product_id = (x ->> 'product_id')::uuid
  left join core.products p on p.id = sl.product_id;

  if exists (select 1 from pg_temp.back where unit_price is null) then
    raise exception 'A returned product wasn''t on this sale';
  end if;
  select string_agg(format('%s (sold %s, already returned %s)', name, sold, already), ', ' order by name) into v_bad
  from (select name, sold, already, sum(qty) as qty from pg_temp.back group by name, sold, already) t
  where already + qty > sold;
  if v_bad is not null then
    raise exception 'More than was sold: %', v_bad;
  end if;

  select sum(qty * unit_price) into v_total from pg_temp.back;
  if coalesce(p_refund_cash, 0) < 0 or coalesce(p_refund_gcash, 0) < 0 then
    raise exception 'Refunds can''t be negative';
  end if;
  if round(coalesce(p_refund_cash, 0), 2) + round(coalesce(p_refund_gcash, 0), 2) <> v_total then
    raise exception 'Refund of % doesn''t match the % the items were sold for',
      round(coalesce(p_refund_cash, 0), 2) + round(coalesce(p_refund_gcash, 0), 2), v_total;
  end if;

  -- Hold this location's stock of these products (in product order, like every stock change).
  perform 1 from core.stock_balances b
  where b.location_id = v_sale.location_id and b.product_id in (select product_id from pg_temp.back)
  order by b.product_id
  for update;

  v_ref := core.format_ref('RET', nextval('core.return_ref_seq'));
  insert into core.stock_movements (kind, occurred_on, note, created_by)
  values ('sale', v_day, 'Return ' || v_ref || ' of ' || v_sale.ref_no, v_me) returning * into v_mov;
  insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
  select v_mov.id, v_sale.location_id, product_id, sum(qty), v_day from pg_temp.back group by product_id order by product_id;
  if exists (select 1 from pg_temp.back where condition = 'damaged') then
    insert into core.stock_movements (kind, occurred_on, note, created_by)
    values ('damage', v_day, 'Returned damaged, ' || v_ref || ': ' || btrim(p_reason), v_me) returning * into v_mov;
    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    select v_mov.id, v_sale.location_id, product_id, -qty, v_day from pg_temp.back where condition = 'damaged' order by product_id;
  end if;

  insert into core.sale_returns (ref_no, client_id, sale_id, location_id, returned_on, total, refund_cash, refund_gcash, reason, created_by)
  values (v_ref, p_client_id, v_sale.id, v_sale.location_id, v_day, v_total,
          round(coalesce(p_refund_cash, 0), 2), round(coalesce(p_refund_gcash, 0), 2), btrim(p_reason), v_me)
  returning * into v_ret;
  insert into core.sale_return_lines (return_id, product_id, condition, qty, unit_price)
  select v_ret.id, product_id, condition, qty, unit_price from pg_temp.back order by product_id, condition;
  return v_ret;
end;
$$;

alter table core.sale_returns enable row level security;
alter table core.sale_return_lines enable row level security;
create policy sale_returns_read on core.sale_returns for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('sales.view'))::uuid[])
         or created_by = (select hr.current_employee_id())
         or exists (select 1 from core.sales s where s.id = sale_id));
create policy sale_return_lines_read on core.sale_return_lines for select to authenticated
  using (exists (select 1 from core.sale_returns r where r.id = return_id));

revoke all on core.sale_returns, core.sale_return_lines from anon, authenticated;
grant select on core.sale_returns, core.sale_return_lines to authenticated;
grant all on core.sale_returns, core.sale_return_lines to service_role;
grant usage on sequence core.return_ref_seq to service_role;
revoke all on function core.record_return(uuid, uuid, jsonb, numeric, numeric, text) from public, anon;
grant execute on function core.record_return(uuid, uuid, jsonb, numeric, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Sales now show what came back (items gain product_id and returned; new columns last).
-- ---------------------------------------------------------------------
create or replace view core.v_sales with (security_invoker = true) as
select s.id, s.ref_no, s.sold_on, s.sold_at, s.location_id, l.name as location_name, l.kind as location_kind,
       l.branch_id, coalesce(b.name, 'Central') as branch_name,
       s.total, s.cash, s.gcash, s.created_by, n.full_name as sold_by,
       (select jsonb_agg(jsonb_build_object('product_id', sl.product_id, 'product_name', p.name, 'qty', sl.qty,
                                            'unit_price', sl.unit_price, 'amount', sl.amount,
                                            'returned', coalesce((select sum(rl.qty) from core.sale_return_lines rl
                                                                  join core.sale_returns r on r.id = rl.return_id
                                                                  where r.sale_id = s.id and rl.product_id = sl.product_id), 0))
                         order by p.name)
        from core.sale_lines sl join core.products p on p.id = sl.product_id
        where sl.sale_id = s.id) as items,
       coalesce((select sum(r.total) from core.sale_returns r where r.sale_id = s.id), 0) as returned,
       coalesce((select jsonb_agg(jsonb_build_object('ref_no', r.ref_no, 'total', r.total, 'refund_cash', r.refund_cash,
                                                     'refund_gcash', r.refund_gcash, 'reason', r.reason, 'returned_on', r.returned_on,
                                                     'by', rn.full_name) order by r.created_at)
                 from core.sale_returns r left join hr.v_staff_names rn on rn.id = r.created_by
                 where r.sale_id = s.id), '[]') as returns
from core.sales s
join core.inventory_locations l on l.id = s.location_id
left join core.branches b on b.id = l.branch_id
left join hr.v_staff_names n on n.id = s.created_by;

-- POS money a location took on a day: sales minus refunds given that day.
create or replace function core.pos_total(p_location_id uuid, p_day date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select sum(total) from core.sales where location_id = p_location_id and sold_on = p_day), 0)
       - coalesce((select sum(total) from core.sale_returns where location_id = p_location_id and returned_on = p_day), 0)
$$;

-- A day's totals: sales (gross), refunds, and the cash and GCash that should be on hand after refunds.
drop function core.sales_day_totals(date, uuid);
create function core.sales_day_totals(p_day date, p_location_id uuid default null)
returns table (sales integer, total numeric, cash numeric, gcash numeric, returns integer, refunded numeric)
language sql
stable
set search_path = ''
as $$
  with s as (
    select count(*)::integer as n, coalesce(sum(total), 0) as total, coalesce(sum(cash), 0) as cash, coalesce(sum(gcash), 0) as gcash
    from core.sales where sold_on = p_day and (p_location_id is null or location_id = p_location_id)
  ),
  r as (
    select count(*)::integer as n, coalesce(sum(total), 0) as total, coalesce(sum(refund_cash), 0) as cash, coalesce(sum(refund_gcash), 0) as gcash
    from core.sale_returns where returned_on = p_day and (p_location_id is null or location_id = p_location_id)
  )
  select s.n, s.total, s.cash - r.cash, s.gcash - r.gcash, r.n, r.total from s, r
$$;
revoke all on function core.sales_day_totals(date, uuid) from public, anon;
grant execute on function core.sales_day_totals(date, uuid) to authenticated, service_role;

-- Vendor performance: POS sales net of returns (same signature and columns).
create or replace function core.vendor_performance(p_from date, p_to date)
returns table (
  location_id uuid,
  days_out    integer,
  reports     integer,
  available   integer,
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
  pos as (
    select x.location_id, sum(x.qty) as qty, sum(x.amount) as amount
    from (
      select s.location_id, sl.qty, sl.amount
      from core.sales s join core.sale_lines sl on sl.sale_id = s.id
      where s.sold_on between p_from and p_to
      union all
      select rt.location_id, -rl.qty, -rl.amount
      from core.sale_returns rt join core.sale_return_lines rl on rl.return_id = rt.id
      where rt.returned_on between p_from and p_to
    ) x
    group by x.location_id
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
      join core.stock_movements m on m.id = sl.movement_id and m.kind <> 'sale'  -- a return isn't stock going out
      union
      select r.location_id, r.report_date from r
    ) x
    group by x.location_id
  )
  select o.id,
         coalesce(d.n, 0)::integer,
         (select count(*) from r where r.location_id = o.id)::integer,
         coalesce(ln.available, 0)::integer,
         (coalesce(ln.sold, 0) + coalesce(ps.qty, 0))::integer,
         coalesce(ln.damaged, 0)::integer, coalesce(ln.returned, 0)::integer,
         coalesce((select sum(r.accounted_value) from r where r.location_id = o.id), 0) + coalesce(ps.amount, 0),
         coalesce(m.collected, 0),
         (select count(*) from r where r.location_id = o.id and r.concerns is not null)::integer
  from outlets o
  left join days d on d.location_id = o.id
  left join lines ln on ln.location_id = o.id
  left join pos ps on ps.location_id = o.id
  left join money m on m.location_id = o.id
  where d.n is not null
$$;
