-- =====================================================================
-- Product costing and profit (sprint plan M8, Sprint 24): what each product
-- costs, and profit per branch and per product.
--
-- Unit cost on a day (core.unit_cost):
--   fresh eggs     average paid per good egg, last 30 days
--   raw balut,     batch cost ÷ good output for harvests in the last 60 days
--   penoy          (shortcut: penoy costs the same as raw balut per piece)
--   cooked balut   raw balut cost × raw in ÷ cooked out (cookings in the last
--                  60 days, so cooking losses are carried) + cooking cost per
--                  piece (new rate: firewood, vinegar, labour)
--
-- Sales come from three places, none counted twice:
--   store      POS sales at branch stores, less returns
--   outlets    kiosks and vendors: their POS sales less returns, plus what
--              their daily reports count as sold (reports leave out what was
--              rung up)
--   wholesale  delivered wholesale orders (plus delivery fees)
-- Cost of goods = units × unit cost on the day. A returned item that goes
-- back on sale gives back its cost; a damaged one doesn't.
--
-- Profit per branch = sales − cost of goods − stock lost (damage, count
-- shortfalls) − approved expenses. Wholesale is its own line (its expense is
-- the delivery cost rate); head office carries expenses with no branch.
-- Figures are null when something can't be costed yet. Profit needs
-- profit.view (CEO, COO, finance); unit costs stay with costing.view.
-- =====================================================================

insert into hr.permissions (code, description) values ('profit.view', 'See profit per branch and per product');
insert into hr.role_permissions (role_id, permission_code)
select r.id, 'profit.view' from hr.roles r where r.code in ('ceo', 'coo', 'finance_supervisor', 'finance_staff');

alter table core.cost_rates drop constraint cost_rates_code_check;
alter table core.cost_rates add constraint cost_rates_code_check
  check (code in ('incubation_per_egg', 'overhead_per_egg', 'delivery_per_unit', 'cooking_per_piece'));

do $$
declare v_src text;
begin
  select pg_get_functiondef('core.set_cost_rate(text, numeric, date, text)'::regprocedure) into v_src;
  v_src := replace(v_src, $q$('incubation_per_egg', 'overhead_per_egg', 'delivery_per_unit')$q$,
                          $q$('incubation_per_egg', 'overhead_per_egg', 'delivery_per_unit', 'cooking_per_piece')$q$);
  if v_src not like '%''cooking_per_piece''%' then
    raise exception 'set_cost_rate code list not found';
  end if;
  execute v_src;
end $$;

-- Raw balut / penoy cost per good piece from harvests in the 60 days up to a day.
create function core.harvest_unit_cost(p_day date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select round(sum(round(b.eggs * round(core.egg_cost_on(b.supplier_id, b.product_id, b.loaded_on), 4), 2)
                   + round(b.eggs * core.cost_rate_on('incubation_per_egg', b.loaded_on), 2)
                   + round(b.eggs * core.cost_rate_on('overhead_per_egg', b.loaded_on), 2))
               / nullif(sum(h.balut + h.penoy), 0), 4)
  from core.harvests h join core.incubation_batches b on b.id = h.batch_id
  where h.harvested_on between p_day - 60 and p_day
$$;

create or replace function core.unit_cost(p_product_id uuid, p_day date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p.category = 'fresh_egg' then round(core.egg_cost_on(null, p.id, p_day), 4)
    when p.category in ('raw_balut', 'penoy') then core.harvest_unit_cost(p_day)
    when p.category = 'cooked_balut' then round(
      core.harvest_unit_cost(p_day)
      * coalesce((select sum(c.raw_in)::numeric / nullif(sum(c.cooked_out), 0) from core.cookings c
                  where c.cooked_on between p_day - 60 and p_day), 1)
      + core.cost_rate_on('cooking_per_piece', p_day), 4)
  end
  from core.products p
  where p.id = p_product_id and hr.has_permission('costing.view')
$$;

create or replace function core.unit_costs(p_day date)
returns table (product_id uuid, product_name text, category core.product_category, unit_cost numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.name, p.category, core.unit_cost(p.id, p_day)
  from core.products p
  where p.is_active and p.category in ('fresh_egg', 'raw_balut', 'penoy', 'cooked_balut') and hr.has_permission('costing.view')
  order by p.name
$$;

-- ---------------------------------------------------------------------
-- Every sale in a period, per branch, channel, product and day, with its
-- cost. Internal: used by the two reports below.
-- ---------------------------------------------------------------------
create function core.sales_with_cost(p_from date, p_to date)
returns table (branch_id uuid, channel text, product_id uuid, day date, units integer, revenue numeric, goods_cost numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with raw as (
    -- POS sales
    select l.branch_id, case when l.kind = 'branch_store' then 'store' else 'outlets' end as channel, sl.product_id, s.sold_on as day,
           sl.qty as units, sl.qty as cost_units, sl.amount as revenue
    from core.sales s
    join core.sale_lines sl on sl.sale_id = s.id
    join core.inventory_locations l on l.id = s.location_id
    where s.sold_on between p_from and p_to
    union all
    -- Returns: the money goes back; the cost comes back only if the item can be sold again
    select l.branch_id, case when l.kind = 'branch_store' then 'store' else 'outlets' end, rl.product_id, r.returned_on,
           -rl.qty, case when rl.condition = 'resell' then -rl.qty else 0 end, -rl.amount
    from core.sale_returns r
    join core.sale_return_lines rl on rl.return_id = r.id
    join core.inventory_locations l on l.id = r.location_id
    where r.returned_on between p_from and p_to
    union all
    -- What vendor and kiosk daily reports count as sold
    select l.branch_id, 'outlets', vl.product_id, r.report_date, vl.sold, vl.sold, vl.sold * vl.unit_price
    from core.vendor_reports r
    join core.vendor_report_lines vl on vl.report_id = r.id
    join core.inventory_locations l on l.id = r.location_id
    where r.report_date between p_from and p_to and vl.sold > 0
    union all
    -- Wholesale
    select null::uuid, 'wholesale', ol.product_id, o.delivered_on, ol.qty, ol.qty, ol.qty * ol.unit_price
    from core.wholesale_orders o
    join core.wholesale_order_lines ol on ol.order_id = o.id
    where o.status = 'delivered' and o.delivered_on between p_from and p_to
  ),
  grouped as (
    select r.branch_id, r.channel, r.product_id, r.day, sum(r.units) as units, sum(r.cost_units) as cost_units, sum(r.revenue) as revenue
    from raw r
    where hr.has_permission('profit.view')
    group by r.branch_id, r.channel, r.product_id, r.day
  ),
  costs as (
    select k.product_id, k.day, core.unit_cost(k.product_id, k.day) as cost
    from (select distinct g.product_id, g.day from grouped g) k
  )
  select g.branch_id, g.channel, g.product_id, g.day, g.units::integer, g.revenue, round(g.cost_units * c.cost, 2)
  from grouped g
  join costs c on c.product_id = g.product_id and c.day = g.day
$$;

-- ---------------------------------------------------------------------
-- Profit per branch, plus a wholesale line and a head-office line.
-- ---------------------------------------------------------------------
create function core.branch_profit(p_from date, p_to date)
returns table (
  line          text,      -- 'branch', 'wholesale', 'head_office'
  branch_id     uuid,
  name          text,
  revenue       numeric,
  goods_cost    numeric,
  stock_lost    numeric,
  gross_profit  numeric,
  expenses      numeric,
  profit        numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with s as (select * from core.sales_with_cost(p_from, p_to)),
  sales as (
    select s.branch_id, sum(s.revenue) as revenue,
           case when bool_and(s.goods_cost is not null) then sum(s.goods_cost) end as goods_cost
    from s where s.channel <> 'wholesale' group by s.branch_id
  ),
  lost_raw as (
    select l.branch_id, sl.product_id, sl.occurred_on as day, -sum(sl.qty) as units
    from core.stock_movement_lines sl
    join core.stock_movements m on m.id = sl.movement_id
    join core.inventory_locations l on l.id = sl.location_id
    where sl.occurred_on between p_from and p_to and m.kind::text in ('damage', 'count') and l.branch_id is not null
      and hr.has_permission('profit.view')
    group by l.branch_id, sl.product_id, sl.occurred_on
  ),
  lost as (
    select r.branch_id, case when bool_and(uc.cost is not null) then round(sum(r.units * uc.cost), 2) end as amount
    from lost_raw r cross join lateral (select core.unit_cost(r.product_id, r.day) as cost) uc
    group by r.branch_id
  ),
  spent as (
    select e.branch_id, sum(e.amount) as amount
    from core.expenses e
    where e.status = 'approved' and e.spent_on between p_from and p_to and hr.has_permission('profit.view')
    group by e.branch_id
  ),
  branches as (
    select b.id, b.name,
           coalesce(sa.revenue, 0) as revenue,
           case when sa.branch_id is null then 0 else sa.goods_cost end as goods_cost,
           case when lo.branch_id is null then 0 else lo.amount end as stock_lost,
           coalesce(sp.amount, 0) as expenses
    from core.branches b
    left join sales sa on sa.branch_id = b.id
    left join lost lo on lo.branch_id = b.id
    left join spent sp on sp.branch_id = b.id
    where hr.has_permission('profit.view')
      and (b.is_active or sa.branch_id is not null or sp.branch_id is not null)
  ),
  ws as (
    select sum(s.revenue) as revenue, case when bool_and(s.goods_cost is not null) then sum(s.goods_cost) end as goods_cost,
           sum(s.units) as units
    from s where s.channel = 'wholesale'
  ),
  ws_extra as (
    select coalesce(sum(o.delivery_fee), 0) as fees,
           coalesce(sum((select sum(ol.qty) from core.wholesale_order_lines ol where ol.order_id = o.id) * core.cost_rate_on('delivery_per_unit', o.delivered_on)), 0) as delivery_cost
    from core.wholesale_orders o
    where o.status = 'delivered' and o.delivered_on between p_from and p_to and hr.has_permission('profit.view')
  )
  select 'branch', b.id, b.name, b.revenue, b.goods_cost, b.stock_lost,
         b.revenue - b.goods_cost - b.stock_lost, b.expenses, b.revenue - b.goods_cost - b.stock_lost - b.expenses
  from branches b
  union all
  select 'wholesale', null, 'Wholesale', ws.revenue + we.fees, ws.goods_cost, 0,
         ws.revenue + we.fees - ws.goods_cost, round(we.delivery_cost, 2), ws.revenue + we.fees - ws.goods_cost - round(we.delivery_cost, 2)
  from ws cross join ws_extra we
  where ws.revenue is not null
  union all
  select 'head_office', null, 'Head office', 0, 0, 0, 0, sp.amount, -sp.amount
  from spent sp where sp.branch_id is null
$$;

-- ---------------------------------------------------------------------
-- Profit per product and channel.
-- ---------------------------------------------------------------------
create function core.product_profit(p_from date, p_to date)
returns table (product_id uuid, product_name text, channel text, units integer, revenue numeric, goods_cost numeric, gross_profit numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select s.product_id, p.name, s.channel, sum(s.units)::integer, sum(s.revenue),
         case when bool_and(s.goods_cost is not null) then sum(s.goods_cost) end,
         case when bool_and(s.goods_cost is not null) then sum(s.revenue) - sum(s.goods_cost) end
  from core.sales_with_cost(p_from, p_to) s
  join core.products p on p.id = s.product_id
  group by s.product_id, p.name, s.channel
  order by p.name, case s.channel when 'store' then 1 when 'outlets' then 2 else 3 end
$$;

revoke all on function core.harvest_unit_cost(date), core.sales_with_cost(date, date), core.branch_profit(date, date),
                       core.product_profit(date, date) from public, anon;
grant execute on function core.branch_profit(date, date), core.product_profit(date, date) to authenticated, service_role;
grant execute on function core.harvest_unit_cost(date), core.sales_with_cost(date, date) to service_role;
