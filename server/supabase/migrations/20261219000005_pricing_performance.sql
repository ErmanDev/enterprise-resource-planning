-- =====================================================================
-- Suggested prices, performance reports and the CEO dashboard
-- (management's pilot feedback, sections 7 to 10).
--
-- Suggested price = what a fresh egg costs to buy + an addition the CEO sets
-- (₱4 for raw balut and ₱7 for cooked balut until changed). The addition is
-- not profit: eggs that don't hatch, cooking losses and the month's real
-- expenses come off it. pricing_inputs returns the figures; the desktop app
-- works out the suggestion, break-even and what-ifs from them. Nothing here
-- changes a selling price: the CEO does that under Products.
--
-- performance_report gives one row per branch store, vendor or kiosk, and
-- wholesale customer for any period (a day or a month).
-- =====================================================================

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

-- ---------------------------------------------------------------------
-- Pricing
-- ---------------------------------------------------------------------
alter table core.cost_rates drop constraint cost_rates_code_check;
alter table core.cost_rates add constraint cost_rates_code_check check (code in
  ('incubation_per_egg', 'overhead_per_egg', 'delivery_per_unit', 'cooking_per_piece', 'raw_addition', 'cooked_addition'));
select pg_temp.patch('core.set_cost_rate(text, numeric, date, text)', $q$'delivery_per_unit', 'cooking_per_piece')$q$,
  $q$'delivery_per_unit', 'cooking_per_piece', 'raw_addition', 'cooked_addition')$q$);

create function core.pricing_inputs(p_month date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with period as (
    select date_trunc('month', p_month)::date as d0,
           least((date_trunc('month', p_month) + interval '1 month - 1 day')::date, (core.manila_now())::date) as d1
  ),
  harvested as (   -- the month's batches; before any is finished, the last 60 days
    select coalesce(sum(b.eggs) filter (where h.harvested_on >= period.d0), 0) as eggs,
           coalesce(sum(h.balut + h.penoy) filter (where h.harvested_on >= period.d0), 0) as good,
           coalesce(sum(b.eggs), 0) as eggs60, coalesce(sum(h.balut + h.penoy), 0) as good60
    from period, core.harvests h join core.incubation_batches b on b.id = h.batch_id
    where h.harvested_on between least(period.d0, period.d1 - 60) and period.d1
  ),
  cooked as (
    select coalesce(sum(c.raw_in) filter (where c.cooked_on >= period.d0), 0) as raw_in,
           coalesce(sum(c.cooked_out) filter (where c.cooked_on >= period.d0), 0) as cooked_out,
           coalesce(sum(c.raw_in), 0) as raw60, coalesce(sum(c.cooked_out), 0) as out60
    from period, core.cookings c where c.cooked_on between least(period.d0, period.d1 - 60) and period.d1
  ),
  sold as (
    select s.product_id, sum(s.units) as units, sum(s.revenue) as revenue
    from period, core.sales_with_cost(period.d0, period.d1) s group by s.product_id
  )
  select jsonb_build_object(
    'egg_cost', round(core.egg_cost_on(null, (select id from core.products where category = 'fresh_egg' and is_active order by created_at limit 1), period.d1), 2),
    'raw_addition', coalesce((select amount from core.cost_rates where code = 'raw_addition' and effective_from <= period.d1 order by effective_from desc, created_at desc limit 1), 4),
    'cooked_addition', coalesce((select amount from core.cost_rates where code = 'cooked_addition' and effective_from <= period.d1 order by effective_from desc, created_at desc limit 1), 7),
    'eggs_per_good', case when h.good > 0 then round(h.eggs::numeric / h.good, 4) when h.good60 > 0 then round(h.eggs60::numeric / h.good60, 4) end,
    'raw_per_cooked', case when c.cooked_out > 0 then round(c.raw_in::numeric / c.cooked_out, 4) when c.out60 > 0 then round(c.raw60::numeric / c.out60, 4) end,
    'produced', h.good,
    'expenses', (select coalesce(sum(e.amount), 0) from core.expenses e where e.status = 'approved' and e.spent_on between period.d0 and period.d1)
                + (select coalesce(sum(d.amount), 0) from core.vendor_deductions d where d.status = 'approved' and d.deduct_on between period.d0 and period.d1),
    'products', (
      select coalesce(jsonb_agg(jsonb_build_object('product_id', p.id, 'name', p.name, 'category', p.category,
                                                   'retail', core.price_on(p.id, 'retail', null, period.d1), 'wholesale', core.price_on(p.id, 'wholesale', null, period.d1),
                                                   'units', coalesce(s.units, 0), 'revenue', coalesce(s.revenue, 0)) order by p.category desc, p.name), '[]')
      from core.products p left join sold s on s.product_id = p.id
      where p.is_active and p.category in ('raw_balut', 'cooked_balut'))
  )
  from period, harvested h, cooked c
  where hr.has_permission('costing.view') and hr.has_permission('profit.view')
$$;

-- ---------------------------------------------------------------------
-- Performance per branch store, vendor or kiosk, and wholesale customer
-- ---------------------------------------------------------------------
insert into hr.permissions (code, description) values
  ('performance.view', 'Compare branches, vendors and wholesale customers over a period');
insert into hr.role_permissions (role_id, permission_code)
select id, 'performance.view' from hr.roles where code in ('ceo', 'coo', 'finance_supervisor');

create function core.performance_report(p_from date, p_to date)
returns table (
  kind              text,       -- branch, vendor or wholesale
  id                uuid,       -- location or customer
  name              text,
  branch_name       text,
  balut_in          integer,    -- received in the period
  penoy_in          integer,
  acquired          integer,    -- received, all products
  balut_sold        integer,
  penoy_sold        integer,
  sold              integer,
  damaged           integer,
  returned          integer,    -- sent back
  ending            integer,    -- on hand at the end of the period
  revenue           numeric,
  salary_deductions numeric,
  other_deductions  numeric,
  expected          numeric,    -- money that should have come in
  actual            numeric,    -- money received for those days or orders
  difference        numeric,
  days              integer,    -- daily reports sent, or orders delivered
  margin            numeric     -- revenue less what the goods cost; only for those who may see costs
)
language sql
stable
security definer
set search_path = ''
as $$
  with locs as (
    select l.id, case when l.kind = 'branch_store' then 'branch' else 'vendor' end as kind,
           case when l.kind = 'vendor' then coalesce(n.full_name, l.name) else l.name end as name, coalesce(b.name, 'Central') as branch_name
    from core.inventory_locations l
    left join core.branches b on b.id = l.branch_id
    left join hr.v_staff_names n on n.id = l.employee_id
    where l.kind in ('branch_store', 'vendor', 'kiosk') and hr.has_permission('performance.view')
  ),
  moves as (
    select locs.id as location_id, sl.product_id,
           case when p.category in ('cooked_balut', 'raw_balut') then 'balut' when p.category = 'penoy' then 'penoy' else 'other' end as grp,
           coalesce(sum(sl.qty) filter (where sl.qty > 0 and m.kind::text in ('opening', 'receipt', 'transfer', 'return', 'delivery')), 0) as came_in,
           coalesce(-sum(sl.qty) filter (where m.kind::text = 'sale'), 0) as sold,
           coalesce(-sum(sl.qty) filter (where m.kind::text = 'damage'), 0) as damaged,
           coalesce(-sum(sl.qty) filter (where m.kind::text = 'return' and sl.qty < 0), 0) as returned
    from locs
    join core.stock_movement_lines sl on sl.location_id = locs.id and sl.occurred_on between p_from and p_to
    join core.stock_movements m on m.id = sl.movement_id
    join core.products p on p.id = sl.product_id
    group by locs.id, sl.product_id, p.category
  ),
  ws_lines as (
    select o.customer_id, ol.product_id,
           case when p.category in ('cooked_balut', 'raw_balut') then 'balut' when p.category = 'penoy' then 'penoy' else 'other' end as grp,
           sum(ol.qty) as sold
    from core.wholesale_orders o
    join core.wholesale_order_lines ol on ol.order_id = o.id
    join core.products p on p.id = ol.product_id
    where o.status = 'delivered' and o.delivered_on between p_from and p_to and hr.has_permission('performance.view')
    group by o.customer_id, ol.product_id, p.category
  ),
  costs as (   -- each product costed once, as of the end of the period
    select x.product_id, core.unit_cost(x.product_id, least(p_to, (core.manila_now())::date)) as cost
    from (select product_id from moves where sold <> 0 union select product_id from ws_lines) x
  ),
  units as (
    select m.location_id, sum(m.came_in) filter (where m.grp = 'balut') as balut_in, sum(m.came_in) filter (where m.grp = 'penoy') as penoy_in, sum(m.came_in) as acquired,
           sum(m.sold) filter (where m.grp = 'balut') as balut_sold, sum(m.sold) filter (where m.grp = 'penoy') as penoy_sold, sum(m.sold) as sold,
           sum(m.damaged) as damaged, sum(m.returned) as returned,
           case when bool_and(m.sold = 0 or c.cost is not null) then sum(m.sold * coalesce(c.cost, 0)) end as goods
    from moves m left join costs c on c.product_id = m.product_id
    group by m.location_id
  ),
  ending as (
    select locs.id as location_id,
           coalesce((select sum(b.qty) from core.stock_balances b where b.location_id = locs.id), 0)
           - coalesce((select sum(sl.qty) from core.stock_movement_lines sl where sl.location_id = locs.id and sl.occurred_on > p_to), 0) as qty
    from locs
  ),
  pos as (
    select x.location_id, sum(x.total) as total
    from (
      select s.location_id, s.total from core.sales s where s.sold_on between p_from and p_to
      union all
      select r.location_id, -r.total from core.sale_returns r where r.returned_on between p_from and p_to
    ) x group by x.location_id
  ),
  reports as (
    select r.location_id, count(*) as days, sum(r.accounted_value) as accounted,
           sum(core.deduction_total(r.location_id, r.report_date, 'salary')) as salary,
           sum(core.deduction_total(r.location_id, r.report_date, 'other')) as other,
           sum((select coalesce(sum(c.cash + c.gcash), 0) from core.collections c where c.report_id = r.id)) as paid,
           -- Counter sales of days with a report: those of other days aren't owed yet.
           sum(core.pos_total(r.location_id, r.report_date)) as pos
    from core.vendor_reports r
    where r.report_date between p_from and p_to and hr.has_permission('performance.view')
    group by r.location_id
  ),
  closings as (
    select r.location_id, count(*) as days, sum(r.cash_expected + r.gcash) as expected,
           sum((select coalesce(sum(x.cash + x.gcash), 0) from core.branch_remittances x where x.report_id = r.id)) as paid
    from core.branch_reports r
    where r.report_date between p_from and p_to and hr.has_permission('performance.view')
    group by r.location_id
  )
  select locs.kind, locs.id, locs.name, locs.branch_name,
         coalesce(u.balut_in, 0)::integer, coalesce(u.penoy_in, 0)::integer, coalesce(u.acquired, 0)::integer,
         coalesce(u.balut_sold, 0)::integer, coalesce(u.penoy_sold, 0)::integer, coalesce(u.sold, 0)::integer,
         coalesce(u.damaged, 0)::integer, coalesce(u.returned, 0)::integer, e.qty::integer,
         m.revenue, coalesce(r.salary, 0), coalesce(r.other, 0), m.expected, m.actual, m.actual - m.expected,
         coalesce(r.days, cl.days, 0)::integer, case when hr.has_permission('costing.view') then round(m.revenue - coalesce(u.goods, case when u.location_id is null then 0 end), 2) end
  from locs
  join ending e on e.location_id = locs.id
  left join units u on u.location_id = locs.id
  left join pos ps on ps.location_id = locs.id
  left join reports r on r.location_id = locs.id and locs.kind = 'vendor'
  left join closings cl on cl.location_id = locs.id and locs.kind = 'branch'
  cross join lateral (
    select coalesce(ps.total, 0) + coalesce(r.accounted, 0) as revenue,
           case locs.kind when 'branch' then coalesce(cl.expected, 0) else coalesce(r.accounted, 0) + coalesce(r.pos, 0) - coalesce(r.salary, 0) - coalesce(r.other, 0) end as expected,
           case locs.kind when 'branch' then coalesce(cl.paid, 0) else coalesce(r.paid, 0) end as actual
  ) m
  where u.location_id is not null or ps.location_id is not null or r.location_id is not null or cl.location_id is not null or e.qty <> 0
  union all
  select 'wholesale', c.id, c.name, null,
         w.balut::integer, w.penoy::integer, w.units::integer, w.balut::integer, w.penoy::integer, w.units::integer, 0, 0, null,
         o.total, 0, 0, o.total, o.paid, o.paid - o.total, o.orders::integer,
         case when w.priced and hr.has_permission('costing.view') then round(o.total - w.goods, 2) end
  from (
    select o.customer_id, count(*) as orders, sum(o.total) as total,
           sum((select coalesce(sum(p.amount), 0) from core.wholesale_payments p where p.order_id = o.id)) as paid
    from core.wholesale_orders o
    where o.status = 'delivered' and o.delivered_on between p_from and p_to and hr.has_permission('performance.view')
    group by o.customer_id
  ) o
  join core.wholesale_customers c on c.id = o.customer_id
  join (
    select l.customer_id, coalesce(sum(l.sold) filter (where l.grp = 'balut'), 0) as balut, coalesce(sum(l.sold) filter (where l.grp = 'penoy'), 0) as penoy,
           sum(l.sold) as units, bool_and(k.cost is not null) as priced, sum(l.sold * coalesce(k.cost, 0)) as goods
    from ws_lines l left join costs k on k.product_id = l.product_id
    group by l.customer_id
  ) w on w.customer_id = o.customer_id
  order by 1, 14 desc, 3
$$;

-- ---------------------------------------------------------------------
-- The CEO's dashboard, in one call
-- ---------------------------------------------------------------------
create function core.ceo_dashboard(p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with allowed as (select 1 where hr.has_permission('dashboard.ceo.view')),
  perf as materialized (select * from core.performance_report(p_from, p_to)),
  bounds as (select p_from::timestamp at time zone 'Asia/Manila' as t0, (p_to + 1)::timestamp at time zone 'Asia/Manila' as t1),
  sent as (
    select core.dispatch_category(t.kind) as category, dl.qty
    from bounds, core.dispatches d join core.dispatch_lines dl on dl.dispatch_id = d.id left join core.inventory_locations t on t.id = d.to_location_id
    where d.dispatched_at >= bounds.t0 and d.dispatched_at < bounds.t1
    union all
    select 'wholesale', ol.qty from bounds, core.wholesale_orders o join core.wholesale_order_lines ol on ol.order_id = o.id
    where o.delivered_at >= bounds.t0 and o.delivered_at < bounds.t1
    union all
    select x.category, -sl.qty from bounds, core.v_direct_transfers x join core.stock_movement_lines sl on sl.movement_id = x.id and sl.qty < 0
    where x.created_at >= bounds.t0 and x.created_at < bounds.t1
  ),
  profit as (select case when bool_and(b.profit is not null) then sum(b.profit) end as amount from core.branch_profit(p_from, p_to) b)
  select jsonb_build_object(
    'production', (select jsonb_build_object(
        'eggs_loaded', coalesce(sum(b.eggs), 0),
        'first_eggs', coalesce(sum(b.eggs) filter (where f.id is not null), 0),
        'first_balut', coalesce(sum(f.balut), 0))
      from core.incubation_batches b left join core.candlings f on f.batch_id = b.id and f.stage = 'first'
      where b.loaded_on between p_from and p_to)
      || (select jsonb_build_object('balut', coalesce(sum(h.balut), 0), 'penoy', coalesce(sum(h.penoy), 0), 'rejects', coalesce(sum(h.rejects), 0))
          from core.harvests h where h.harvested_on between p_from and p_to)
      || (select jsonb_build_object('cooked', coalesce(sum(c.cooked_out), 0), 'cooking_losses', coalesce(sum(c.losses), 0))
          from core.cookings c where c.cooked_on between p_from and p_to)
      || jsonb_build_object('incubating', (
          select coalesce(sum(b.eggs - coalesce((select sum(c.infertile + c.dead) from core.candlings c where c.batch_id = b.id), 0)), 0)
          from core.incubation_batches b where not exists (select 1 from core.harvests h where h.batch_id = b.id))),
    'stock', (select coalesce(jsonb_agg(jsonb_build_object('product', x.name, 'central', x.central, 'branches', x.branches, 'vendors', x.vendors, 'transit', x.transit) order by x.name), '[]')
      from (
        select p.name,
               coalesce(sum(b.qty) filter (where l.kind::text in ('warehouse', 'production', 'cooking', 'wholesale')), 0) as central,
               coalesce(sum(b.qty) filter (where l.kind::text = 'branch_store'), 0) as branches,
               coalesce(sum(b.qty) filter (where l.kind::text in ('vendor', 'kiosk')), 0) as vendors,
               coalesce(sum(b.qty) filter (where l.kind::text = 'transit'), 0) as transit
        from core.stock_balances b
        join core.products p on p.id = b.product_id
        join core.inventory_locations l on l.id = b.location_id
        where b.qty <> 0
        group by p.name) x),
    'dispatched', (select jsonb_build_object(
        'wholesale', coalesce(sum(qty) filter (where category = 'wholesale'), 0), 'vendor', coalesce(sum(qty) filter (where category = 'vendor'), 0),
        'branch', coalesce(sum(qty) filter (where category = 'branch'), 0), 'other', coalesce(sum(qty) filter (where category = 'other'), 0)) from sent),
    'groups', (select coalesce(jsonb_object_agg(g.kind, to_jsonb(g) - 'kind'), '{}')
      from (
        select perf.kind, count(*) as n, sum(acquired) as acquired, sum(balut_in) as balut_in, sum(penoy_in) as penoy_in, sum(sold) as sold, sum(revenue) as revenue,
               sum(damaged) as damaged, sum(returned) as returned, sum(ending) as ending, sum(salary_deductions) as salary_deductions,
               sum(other_deductions) as other_deductions, sum(expected) as expected, sum(actual) as actual, sum(difference) as difference
        from perf group by perf.kind) g),
    'procurement', (select jsonb_build_object('eggs', coalesce(sum(dl.accepted), 0), 'cost', coalesce(sum(dl.cost), 0),
                                              'unpriced', coalesce(sum(dl.accepted) filter (where dl.unit_cost is null), 0))
      from core.deliveries d join core.delivery_lines dl on dl.delivery_id = d.id where d.received_on between p_from and p_to),
    'profit', (select amount from profit),
    'waiting', jsonb_build_object(
      'deductions', (select count(*) from core.vendor_deductions where status = 'pending'),
      'deductions_amount', (select coalesce(sum(amount), 0) from core.vendor_deductions where status = 'pending'),
      'expenses', (select count(*) from core.expenses where status = 'pending'),
      'reviews', (select count(*) from core.vendor_reports r where r.reviewed_at is null and r.report_date >= (core.manila_now())::date - 30
                  and exists (select 1 from core.vendor_report_lines l where l.report_id = r.id and l.damaged + l.returned > 0)),
      'unpriced_deliveries', (select count(*) from core.deliveries where total_cost is null))
  )
  from allowed
$$;
create index deliveries_unpriced_idx on core.deliveries (received_on) where total_cost is null;

revoke all on function core.pricing_inputs(date), core.performance_report(date, date), core.ceo_dashboard(date, date) from public, anon;
grant execute on function core.pricing_inputs(date), core.performance_report(date, date), core.ceo_dashboard(date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- The audit trail also keeps which roles the person held at that moment
-- ---------------------------------------------------------------------
alter table audit.activity_log add column actor_roles text;
select pg_temp.patch('audit.log_change()', $q$(actor_employee_id, actor_auth_id, table_schema$q$, $q$(actor_employee_id, actor_roles, actor_auth_id, table_schema$q$);
select pg_temp.patch('audit.log_change()', $q$(hr.current_employee_id(), auth.uid(), tg_table_schema$q$,
$q$(hr.current_employee_id(),
     (select string_agg(distinct r.name, ', ' order by r.name) from hr.employee_roles er join hr.roles r on r.id = er.role_id
      where er.employee_id = hr.current_employee_id() and er.revoked_at is null),
     auth.uid(), tg_table_schema$q$);

create or replace view hr.v_recent_activity with (security_invoker = true) as
select a.id, a.occurred_at, a.table_name, a.action, a.record_id, a.changed_columns, a.actor_employee_id,
       coalesce(e.first_name || ' ' || e.last_name, 'System') as actor_name, a.actor_roles
from audit.activity_log a
left join hr.employees e on e.id = a.actor_employee_id;
