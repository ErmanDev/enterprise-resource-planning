-- =====================================================================
-- Raw balut costing (sprint plan M13, Sprint 22): the full cost of raw
-- balut and penoy per batch, unit costs, and wholesale profit.
--
-- A batch costs its eggs + incubation + overhead:
--   eggs        eggs loaded × what was paid per good egg from that supplier
--               (average of deliveries in the 30 days up to loading; else the
--               agreed price on that day; else the first agreed price)
--   incubation  eggs loaded × incubation cost per egg (power, labour)
--   overhead    eggs loaded × overhead per egg (rent, admin)
-- Harvested, the whole cost is spread over the good output (balut + penoy),
-- so rejects and candling losses are carried by what survived.
-- shortcut: balut and penoy from one batch cost the same per piece.
--
-- Unit cost on a day: fresh eggs = average paid in the last 30 days; raw
-- balut and penoy = batch cost ÷ good output for harvests in the last 60 days.
--
-- Wholesale profit = sales + delivery fees charged − cost of the goods −
-- our delivery cost (units × delivery cost per unit).
--
-- Rates have start dates like prices; before the first rate, the first
-- rate applies. Rates are set for today or later.
-- =====================================================================

create table core.cost_rates (
  id             uuid primary key default gen_random_uuid(),
  code           text not null check (code in ('incubation_per_egg', 'overhead_per_egg', 'delivery_per_unit')),
  amount         numeric(10, 2) not null check (amount >= 0),
  effective_from date not null,
  note           text,
  created_by     uuid not null references hr.employees (id),
  created_at     timestamptz not null default clock_timestamp()
);
create index cost_rates_code_day_idx on core.cost_rates (code, effective_from desc, created_at desc);
create index cost_rates_created_by_idx on core.cost_rates (created_by);
create trigger cost_rates_audit after insert or update or delete on core.cost_rates for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('costing.view', 'See product costs, batch costs and profit'),
  ('costing.manage', 'Set cost rates (incubation, overhead, delivery)');
insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'costing.view'), ('ceo', 'costing.manage'),
  ('coo', 'costing.view'), ('coo', 'costing.manage'),
  ('finance_supervisor', 'costing.view'), ('finance_supervisor', 'costing.manage'),
  ('finance_staff', 'costing.view'),
  ('production_supervisor', 'costing.view')
) as p (role_code, code) on p.role_code = r.code;

alter table core.cost_rates enable row level security;
create policy cost_rates_read on core.cost_rates for select to authenticated using ((select hr.has_permission('costing.view')));
revoke all on core.cost_rates from anon, authenticated;
grant select on core.cost_rates to authenticated;
grant all on core.cost_rates to service_role;

create view core.v_cost_rates with (security_invoker = true) as
select r.id, r.code, r.amount, r.effective_from, r.note, n.full_name as set_by, r.created_at,
       r.effective_from > (core.manila_now())::date as scheduled
from core.cost_rates r
left join hr.v_staff_names n on n.id = r.created_by;
revoke all on core.v_cost_rates from anon, authenticated;
grant select on core.v_cost_rates to authenticated;
grant all on core.v_cost_rates to service_role;

-- ---------------------------------------------------------------------
-- Lookups
-- ---------------------------------------------------------------------
create function core.cost_rate_on(p_code text, p_day date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select amount from core.cost_rates where code = p_code and effective_from <= p_day order by effective_from desc, created_at desc limit 1),
    (select amount from core.cost_rates where code = p_code order by effective_from, created_at limit 1),
    0)
$$;

-- What a good egg cost on a day: from one supplier, or from all (p_supplier_id null).
create function core.egg_cost_on(p_supplier_id uuid, p_product_id uuid, p_day date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select sum(dl.cost) / nullif(sum(dl.accepted), 0)
     from core.delivery_lines dl join core.deliveries d on d.id = dl.delivery_id
     where dl.product_id = p_product_id and (p_supplier_id is null or d.supplier_id = p_supplier_id)
       and d.received_on between p_day - 30 and p_day),
    (select avg(x.price) from (
       select distinct on (sp.supplier_id) sp.price
       from core.supplier_prices sp
       where sp.product_id = p_product_id and (p_supplier_id is null or sp.supplier_id = p_supplier_id) and sp.effective_from <= p_day
       order by sp.supplier_id, sp.effective_from desc, sp.created_at desc) x),
    (select avg(x.price) from (
       select distinct on (sp.supplier_id) sp.price
       from core.supplier_prices sp
       where sp.product_id = p_product_id and (p_supplier_id is null or sp.supplier_id = p_supplier_id)
       order by sp.supplier_id, sp.effective_from, sp.created_at) x)
  )
$$;

-- ---------------------------------------------------------------------
-- Every batch with its cost; harvested ones with cost per good piece.
-- Newest first. Empty for anyone without costing.view.
-- ---------------------------------------------------------------------
create function core.batch_costs()
returns table (
  batch_id       uuid,
  ref_no         text,
  supplier_name  text,
  loaded_on      date,
  eggs           integer,
  egg_unit_cost  numeric,
  egg_cost       numeric,
  incubation_cost numeric,
  overhead_cost  numeric,
  total_cost     numeric,
  harvested_on   date,
  balut          integer,
  penoy          integer,
  good           integer,
  cost_per_good  numeric,
  loss_cost      numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with b as (
    select b.id, b.ref_no, s.name as supplier_name, b.loaded_on, b.eggs,
           round(core.egg_cost_on(b.supplier_id, b.product_id, b.loaded_on), 4) as egg_unit,
           core.cost_rate_on('incubation_per_egg', b.loaded_on) as inc_rate,
           core.cost_rate_on('overhead_per_egg', b.loaded_on) as ovh_rate,
           h.harvested_on, h.balut, h.penoy
    from core.incubation_batches b
    join core.suppliers s on s.id = b.supplier_id
    left join core.harvests h on h.batch_id = b.id
    where hr.has_permission('costing.view')
  ),
  c as (
    select b.*, round(b.eggs * b.egg_unit, 2) as egg_cost, round(b.eggs * b.inc_rate, 2) as inc_cost, round(b.eggs * b.ovh_rate, 2) as ovh_cost
    from b
  )
  select c.id, c.ref_no, c.supplier_name, c.loaded_on, c.eggs, c.egg_unit, c.egg_cost, c.inc_cost, c.ovh_cost,
         c.egg_cost + c.inc_cost + c.ovh_cost,
         c.harvested_on, c.balut, c.penoy, c.balut + c.penoy,
         case when c.balut + c.penoy > 0 then round((c.egg_cost + c.inc_cost + c.ovh_cost) / (c.balut + c.penoy), 4) end,
         case when c.harvested_on is not null then round((c.egg_cost + c.inc_cost + c.ovh_cost) * (c.eggs - c.balut - c.penoy) / c.eggs, 2) end
  from c
  order by c.loaded_on desc, c.ref_no desc
$$;

-- Cost of one piece of a product on a day; null when there's nothing to base it on.
create function core.unit_cost(p_product_id uuid, p_day date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p.category = 'fresh_egg' then round(core.egg_cost_on(null, p.id, p_day), 4)
    when p.category in ('raw_balut', 'penoy') then (
      select round(sum(round(b.eggs * round(core.egg_cost_on(b.supplier_id, b.product_id, b.loaded_on), 4), 2)
                       + round(b.eggs * core.cost_rate_on('incubation_per_egg', b.loaded_on), 2)
                       + round(b.eggs * core.cost_rate_on('overhead_per_egg', b.loaded_on), 2))
                   / nullif(sum(h.balut + h.penoy), 0), 4)
      from core.harvests h join core.incubation_batches b on b.id = h.batch_id
      where h.harvested_on between p_day - 60 and p_day)
  end
  from core.products p
  where p.id = p_product_id and hr.has_permission('costing.view')
$$;

-- Today's unit cost of each product that can be costed so far.
create function core.unit_costs(p_day date)
returns table (product_id uuid, product_name text, category core.product_category, unit_cost numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.name, p.category, core.unit_cost(p.id, p_day)
  from core.products p
  where p.is_active and p.category in ('fresh_egg', 'raw_balut', 'penoy') and hr.has_permission('costing.view')
  order by p.name
$$;

-- ---------------------------------------------------------------------
-- Wholesale profit per customer for orders delivered in a period.
-- goods_cost and profit are null when a product can't be costed yet.
-- ---------------------------------------------------------------------
create function core.wholesale_profit(p_from date, p_to date)
returns table (
  customer_id   uuid,
  customer_name text,
  orders        integer,
  units         integer,
  sales         numeric,
  fees          numeric,
  goods_cost    numeric,
  delivery_cost numeric,
  profit        numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with raw as (
    select o.id as order_id, o.customer_id, o.delivered_on, l.product_id, l.qty, l.qty * l.unit_price as amount
    from core.wholesale_orders o
    join core.wholesale_order_lines l on l.order_id = o.id
    where o.status = 'delivered' and o.delivered_on between p_from and p_to
      and hr.has_permission('costing.view') and hr.has_permission('wholesale.view')
  ),
  -- Each product costed once per day, not once per line.
  costs as (
    select k.product_id, k.delivered_on, core.unit_cost(k.product_id, k.delivered_on) as cost
    from (select distinct product_id, delivered_on from raw) k
  ),
  lines as (
    select r.*, c.cost from raw r join costs c on c.product_id = r.product_id and c.delivered_on = r.delivered_on
  ),
  per_order as (
    select order_id, customer_id, sum(qty) as units, sum(amount) as sales,
           case when bool_and(cost is not null) then round(sum(qty * cost), 2) end as goods_cost,
           round(sum(qty) * core.cost_rate_on('delivery_per_unit', min(delivered_on)), 2) as delivery_cost
    from lines group by order_id, customer_id
  )
  select c.id, c.name, count(*)::integer, sum(po.units)::integer, sum(po.sales), sum(o.delivery_fee),
         case when bool_and(po.goods_cost is not null) then sum(po.goods_cost) end,
         sum(po.delivery_cost),
         case when bool_and(po.goods_cost is not null) then sum(po.sales) + sum(o.delivery_fee) - sum(po.goods_cost) - sum(po.delivery_cost) end
  from per_order po
  join core.wholesale_orders o on o.id = po.order_id
  join core.wholesale_customers c on c.id = po.customer_id
  group by c.id, c.name
  order by sum(po.sales) desc, c.name
$$;

-- ---------------------------------------------------------------------
-- Set a rate from a day on (today or later).
-- ---------------------------------------------------------------------
create function core.set_cost_rate(p_code text, p_amount numeric, p_effective_from date, p_note text default null)
returns core.cost_rates
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_row core.cost_rates;
begin
  if v_me is null or not hr.has_permission('costing.manage') then
    raise exception 'You are not allowed to set cost rates' using errcode = '42501';
  end if;
  if p_code is null or p_code not in ('incubation_per_egg', 'overhead_per_egg', 'delivery_per_unit') then
    raise exception 'Unknown cost rate';
  end if;
  if p_amount is null or p_amount < 0 then
    raise exception 'Enter an amount of zero or more';
  end if;
  if p_effective_from is null or p_effective_from < (core.manila_now())::date then
    raise exception 'A rate starts today or later; past costs stay as they were';
  end if;
  insert into core.cost_rates (code, amount, effective_from, note, created_by)
  values (p_code, round(p_amount, 2), p_effective_from, nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function core.cost_rate_on(text, date), core.egg_cost_on(uuid, uuid, date), core.batch_costs(), core.unit_cost(uuid, date),
                       core.unit_costs(date), core.wholesale_profit(date, date), core.set_cost_rate(text, numeric, date, text) from public, anon;
grant execute on function core.batch_costs(), core.unit_cost(uuid, date), core.unit_costs(date), core.wholesale_profit(date, date),
                          core.set_cost_rate(text, numeric, date, text) to authenticated, service_role;
grant execute on function core.cost_rate_on(text, date), core.egg_cost_on(uuid, uuid, date) to service_role;
