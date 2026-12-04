-- =====================================================================
-- Sales and POS (sprint plan M6, Sprint 14): branch store counters on the
-- desktop and kiosks on the phone.
--
-- A sale lists products and quantities; each line keeps the retail price of
-- the day it was sold, so later price changes never touch it. It is paid in
-- cash, GCash or both (exactly the total), takes the stock out of the
-- location, and gets a receipt number. Phone sales carry a client_id so a
-- resend after a dropped connection returns the saved sale.
--
-- Kiosks also send a daily report. A sale rung up before the report lowers
-- the day's expected stock (core.vendor_day already subtracts sales), so the
-- report only counts what wasn't rung up. What the kiosk should hand over is
-- then the report's accounted sales plus the day's POS sales.
-- =====================================================================

create sequence core.sale_ref_seq;

create table core.sales (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text not null unique,
  client_id   uuid not null unique,
  location_id uuid not null references core.inventory_locations (id),
  sold_on     date not null,          -- Manila date of sold_at
  sold_at     timestamptz not null,
  total       numeric(12, 2) not null check (total > 0),
  cash        numeric(12, 2) not null default 0 check (cash >= 0),
  gcash       numeric(12, 2) not null default 0 check (gcash >= 0),
  movement_id uuid not null references core.stock_movements (id),
  created_by  uuid not null references hr.employees (id),
  created_at  timestamptz not null default clock_timestamp(),
  constraint sales_paid_in_full check (cash + gcash = total)
);
create index sales_location_day_idx on core.sales (location_id, sold_on, sold_at);
create index sales_day_idx          on core.sales (sold_on, sold_at);
create index sales_created_by_idx   on core.sales (created_by, sold_on);
create index sales_movement_idx     on core.sales (movement_id);

create table core.sale_lines (
  sale_id    uuid not null references core.sales (id),
  product_id uuid not null references core.products (id),
  qty        integer not null check (qty > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  amount     numeric(12, 2) generated always as (qty * unit_price) stored,
  primary key (sale_id, product_id)
);
create index sale_lines_product_idx on core.sale_lines (product_id);

create trigger sales_audit after insert or update or delete on core.sales for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('sales.record', 'Ring up sales at a branch store counter or kiosk of an assigned branch'),
  ('sales.view',   'See sales (company-wide, or for an assigned branch)');

insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'sales.record'), ('ceo', 'sales.view'),
  ('coo', 'sales.record'), ('coo', 'sales.view'),
  ('branch_manager', 'sales.record'), ('branch_manager', 'sales.view'),
  ('finance_supervisor', 'sales.view'), ('finance_staff', 'sales.view'),
  ('head_of_vendors', 'sales.view')
) as p (role_code, code) on p.role_code = r.code;

-- ---------------------------------------------------------------------
-- What can be sold at a location now: stock on hand and today's retail price.
-- Runs as the caller (stock rules decide which locations they see).
-- ---------------------------------------------------------------------
create function core.pos_products(p_location_id uuid)
returns table (product_id uuid, product_name text, unit text, on_hand integer, price numeric)
language sql
stable
set search_path = ''
as $$
  select p.id, p.name, p.unit, b.qty, core.price_on(p.id, 'retail', l.branch_id, (core.manila_now())::date)
  from core.stock_balances b
  join core.products p on p.id = b.product_id
  join core.inventory_locations l on l.id = b.location_id
  where b.location_id = p_location_id and b.qty > 0
  order by p.name
$$;

-- ---------------------------------------------------------------------
-- Ring up a sale. p_lines: [{"product_id", "qty"}]. p_sold_at is when it
-- happened (a phone sale may reach the server later); default now.
-- ---------------------------------------------------------------------
create function core.record_sale(
  p_client_id   uuid,
  p_location_id uuid,
  p_lines       jsonb,
  p_cash        numeric,
  p_gcash       numeric,
  p_sold_at     timestamptz default null
)
returns core.sales
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_loc   core.inventory_locations;
  v_sale  core.sales;
  v_at    timestamptz := coalesce(p_sold_at, now());
  v_day   date;
  v_ref   text;
  v_total numeric;
  v_mov   core.stock_movements;
  v_bad   text;
begin
  if v_me is null then
    raise exception 'Only active employees can record a sale' using errcode = '42501';
  end if;

  -- A resend of a sale that was already saved: hand back the saved one.
  select * into v_sale from core.sales where client_id = p_client_id;
  if found then
    if v_sale.created_by <> v_me then
      raise exception 'This sale belongs to someone else' using errcode = '42501';
    end if;
    return v_sale;
  end if;

  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active or v_loc.kind not in ('branch_store', 'kiosk') then
    raise exception 'Sales are rung up at an open branch store or kiosk';
  end if;
  if not (hr.has_permission('sales.record', v_loc.branch_id) or (v_loc.kind = 'kiosk' and v_loc.attendant_id = v_me)) then
    raise exception 'You are not allowed to sell at %', v_loc.name using errcode = '42501';
  end if;

  if v_at > now() + interval '5 minutes' then
    raise exception 'The sale time can''t be in the future';
  end if;
  v_day := (v_at at time zone 'Asia/Manila')::date;
  if v_day < (core.manila_now())::date - 7 then
    raise exception 'Sales older than a week can''t be added. Ask your branch manager.';
  end if;
  -- A sale from before the day's report reached the server: the report already counted it as sold.
  if exists (select 1 from core.vendor_reports r where r.location_id = p_location_id and r.report_date = v_day and r.created_at > v_at)
     or exists (select 1 from core.vendor_reports r where r.location_id = p_location_id and r.report_date > v_day) then
    raise exception 'The daily report for % was sent after this sale and already counts it. Don''t ring it up again.', to_char(v_day, 'Mon DD');
  end if;

  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one product';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x where coalesce((x ->> 'qty')::integer, 0) <= 0) then
    raise exception 'Every quantity must be at least 1';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x group by x ->> 'product_id' having count(*) > 1) then
    raise exception 'The same product is listed twice';
  end if;

  -- Hold this location's stock of these products (in product order, like every stock change).
  perform 1 from core.stock_balances b
  where b.location_id = p_location_id
    and b.product_id in (select (x ->> 'product_id')::uuid from jsonb_array_elements(p_lines) x)
  order by b.product_id
  for update;

  drop table if exists pg_temp.cart;
  create temp table pg_temp.cart on commit drop as
  select (x ->> 'product_id')::uuid as product_id, (x ->> 'qty')::integer as qty,
         p.name, coalesce(b.qty, 0) as on_hand,
         core.price_on(p.id, 'retail', v_loc.branch_id, v_day) as price
  from jsonb_array_elements(p_lines) x
  left join core.products p on p.id = (x ->> 'product_id')::uuid
  left join core.stock_balances b on b.location_id = p_location_id and b.product_id = p.id;

  if exists (select 1 from pg_temp.cart where name is null) then
    raise exception 'Product not found';
  end if;
  select string_agg(name, ', ' order by name) into v_bad from pg_temp.cart where price is null;
  if v_bad is not null then
    raise exception 'No retail price set for %', v_bad;
  end if;
  select string_agg(format('%s (%s on hand)', name, on_hand), ', ' order by name) into v_bad from pg_temp.cart where qty > on_hand;
  if v_bad is not null then
    raise exception 'Not enough stock: %', v_bad;
  end if;

  select sum(qty * round(price, 2)) into v_total from pg_temp.cart;
  if coalesce(p_cash, 0) < 0 or coalesce(p_gcash, 0) < 0 then
    raise exception 'Cash and GCash can''t be negative';
  end if;
  if round(coalesce(p_cash, 0), 2) + round(coalesce(p_gcash, 0), 2) <> v_total then
    raise exception 'Payment of % doesn''t match the total of %', round(coalesce(p_cash, 0), 2) + round(coalesce(p_gcash, 0), 2), v_total;
  end if;

  v_ref := core.format_ref('SALE', nextval('core.sale_ref_seq'));
  insert into core.stock_movements (kind, occurred_on, note, created_by)
  values ('sale', v_day, 'Sale ' || v_ref, v_me) returning * into v_mov;
  insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
  select v_mov.id, p_location_id, product_id, -qty, v_day from pg_temp.cart order by product_id;

  insert into core.sales (ref_no, client_id, location_id, sold_on, sold_at, total, cash, gcash, movement_id, created_by)
  values (v_ref, p_client_id, p_location_id, v_day, v_at, v_total, round(coalesce(p_cash, 0), 2), round(coalesce(p_gcash, 0), 2), v_mov.id, v_me)
  returning * into v_sale;
  insert into core.sale_lines (sale_id, product_id, qty, unit_price)
  select v_sale.id, product_id, qty, round(price, 2) from pg_temp.cart order by product_id;
  return v_sale;
end;
$$;

-- ---------------------------------------------------------------------
-- Sales with their lines. Managers and finance see their branches; an
-- attendant sees the sales they rang up.
-- ---------------------------------------------------------------------
create view core.v_sales with (security_invoker = true) as
select s.id, s.ref_no, s.sold_on, s.sold_at, s.location_id, l.name as location_name, l.kind as location_kind,
       l.branch_id, coalesce(b.name, 'Central') as branch_name,
       s.total, s.cash, s.gcash, s.created_by, n.full_name as sold_by,
       (select jsonb_agg(jsonb_build_object('product_name', p.name, 'qty', sl.qty, 'unit_price', sl.unit_price, 'amount', sl.amount) order by p.name)
        from core.sale_lines sl join core.products p on p.id = sl.product_id
        where sl.sale_id = s.id) as items
from core.sales s
join core.inventory_locations l on l.id = s.location_id
left join core.branches b on b.id = l.branch_id
left join hr.v_staff_names n on n.id = s.created_by;

alter table core.sales enable row level security;
alter table core.sale_lines enable row level security;
create policy sales_read on core.sales for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('sales.view'))::uuid[])
         or created_by = (select hr.current_employee_id()));
create policy sale_lines_read on core.sale_lines for select to authenticated
  using (exists (select 1 from core.sales s where s.id = sale_id));

revoke all on core.sales, core.sale_lines, core.v_sales from anon, authenticated;
grant select on core.sales, core.sale_lines, core.v_sales to authenticated;
grant all on core.sales, core.sale_lines, core.v_sales to service_role;
grant usage on sequence core.sale_ref_seq to service_role;

-- ---------------------------------------------------------------------
-- POS money a location took on a day (all sales, whoever may see them).
-- ---------------------------------------------------------------------
create function core.pos_total(p_location_id uuid, p_day date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(total), 0) from core.sales where location_id = p_location_id and sold_on = p_day
$$;

-- Collections: expected (and declared) now include the day's POS sales (same columns).
create or replace view core.v_collections with (security_invoker = true) as
select r.id as report_id, r.ref_no as report_ref, r.report_date, r.location_id,
       l.name as location_name, l.kind as location_kind, l.branch_id, coalesce(br.name, 'Central') as branch_name,
       coalesce(s.full_name, l.name) as reported_by,
       (r.accounted_value + pos.total)::numeric(12, 2) as expected,
       r.cash_sales + r.gcash_sales + pos.total as declared,
       coalesce(c.cash, 0) as collected_cash,
       coalesce(c.gcash, 0) as collected_gcash,
       coalesce(c.cash, 0) + coalesce(c.gcash, 0) as collected,
       r.accounted_value + pos.total - coalesce(c.cash, 0) - coalesce(c.gcash, 0) - coalesce(st.effect, 0) as balance,
       case
         when coalesce(c.cash, 0) + coalesce(c.gcash, 0) = 0 and st.effect is null and r.accounted_value + pos.total > 0 then 'unpaid'
         when r.accounted_value + pos.total - coalesce(c.cash, 0) - coalesce(c.gcash, 0) - coalesce(st.effect, 0) > 0 then 'short'
         when r.accounted_value + pos.total - coalesce(c.cash, 0) - coalesce(c.gcash, 0) - coalesce(st.effect, 0) < 0 then 'over'
         else 'settled'
       end as status,
       coalesce(c.payments, '[]') as payments,
       coalesce(st.settlements, '[]') as settlements
from core.vendor_reports r
join core.inventory_locations l on l.id = r.location_id
left join core.branches br on br.id = l.branch_id
left join hr.v_staff_names s on s.id = r.created_by
cross join lateral (select core.pos_total(r.location_id, r.report_date) as total) pos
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

-- Settling uses the same balance, POS sales included.
create or replace function core.settle_collection(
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

  v_balance := v_rep.accounted_value + core.pos_total(v_rep.location_id, v_rep.report_date)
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

-- Vendor performance counts POS sales too (same signature and columns).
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
    select s.location_id, sum(sl.qty) as qty, sum(sl.amount) as amount
    from core.sales s join core.sale_lines sl on sl.sale_id = s.id
    where s.sold_on between p_from and p_to
    group by s.location_id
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

revoke all on function core.pos_products(uuid), core.record_sale(uuid, uuid, jsonb, numeric, numeric, timestamptz),
                       core.pos_total(uuid, date) from public, anon;
grant execute on function core.pos_products(uuid), core.record_sale(uuid, uuid, jsonb, numeric, numeric, timestamptz),
                          core.pos_total(uuid, date) to authenticated, service_role;

-- A day's sales totals (runs as the caller, so it sums only the sales they may see).
create function core.sales_day_totals(p_day date, p_location_id uuid default null)
returns table (sales integer, total numeric, cash numeric, gcash numeric)
language sql
stable
set search_path = ''
as $$
  select count(*)::integer, coalesce(sum(s.total), 0), coalesce(sum(s.cash), 0), coalesce(sum(s.gcash), 0)
  from core.sales s
  where s.sold_on = p_day and (p_location_id is null or s.location_id = p_location_id)
$$;
revoke all on function core.sales_day_totals(date, uuid) from public, anon;
grant execute on function core.sales_day_totals(date, uuid) to authenticated, service_role;
