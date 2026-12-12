-- =====================================================================
-- Purchase prices, product costs and profit are for the CEO only
-- (management's pilot feedback, section 6).
--
--   * costing, profit and supplier prices are taken off every role but the
--     CEO. Someone the CEO specifically authorises gets the role "Cost and
--     profit viewer", which shows them but changes nothing.
--   * Whoever receives eggs records only how many came and how many broke.
--     The system costs the delivery at the supplier's agreed price without
--     showing it; with no agreed price it waits for the CEO to fill it in
--     (set_delivery_cost). Only the CEO enters or changes a purchase price.
--   * Egg collectors record egg deliveries.
-- =====================================================================

delete from hr.role_permissions rp
using hr.roles r
where r.id = rp.role_id and r.code <> 'ceo'
  and rp.permission_code in ('costing.view', 'costing.manage', 'profit.view', 'procurement.price');

insert into hr.roles (code, name, tier, description)
values ('cost_viewer', 'Cost and profit viewer', 'executive', 'Sees purchase prices, product costs and profit. Only for people the CEO specifically authorises.');
insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values ('cost_viewer', 'costing.view'), ('cost_viewer', 'profit.view'), ('cost_viewer', 'supplier.view'),
             ('egg_collector', 'procurement.receive')) as p (role_code, code) on p.role_code = r.code;

-- ---------------------------------------------------------------------
-- Costs can wait, and corrections are in the audit trail.
-- ---------------------------------------------------------------------
alter table core.delivery_lines alter column unit_cost drop not null;
alter table core.deliveries alter column total_cost drop not null;
alter table core.deliveries alter column total_cost drop default;
comment on column core.delivery_lines.unit_cost is 'Null until the CEO enters the price';
comment on column core.deliveries.total_cost is 'Null until every line has a price';
create trigger delivery_lines_audit after insert or update or delete on core.delivery_lines
  for each row execute function audit.log_change('', 'delivery_id');

drop policy supplier_prices_read on core.supplier_prices;
create policy supplier_prices_read on core.supplier_prices for select to authenticated
  using ((select hr.has_permission('costing.view')) or (select hr.has_permission('procurement.price')));

-- Others may read deliveries, but not these columns.
revoke select on core.deliveries, core.delivery_lines from authenticated;
grant select (id, ref_no, supplier_id, location_id, received_on, note, movement_id, created_by, created_at) on core.deliveries to authenticated;
grant select (delivery_id, product_id, delivered, broken, accepted) on core.delivery_lines to authenticated;

-- The costs of one delivery, for those who may see them; nothing for anyone else.
create function core.delivery_costs(p_delivery_id uuid)
returns table (product_id uuid, unit_cost numeric, cost numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select dl.product_id, dl.unit_cost, dl.cost from core.delivery_lines dl
  where dl.delivery_id = p_delivery_id and hr.has_permission('costing.view')
$$;
revoke all on function core.delivery_costs(uuid) from public, anon;
grant execute on function core.delivery_costs(uuid) to authenticated, service_role;

create or replace view core.v_deliveries with (security_invoker = true) as
select d.id, d.ref_no, d.received_on, d.created_at, d.supplier_id, s.name as supplier_name,
       d.location_id, l.name as location_name, d.note,
       (select case when bool_and(dc.cost is not null) then sum(dc.cost) end from core.delivery_costs(d.id) dc)::numeric(14, 2) as total_cost,
       (select sum(dl.delivered) from core.delivery_lines dl where dl.delivery_id = d.id)::integer as delivered,
       (select sum(dl.broken) from core.delivery_lines dl where dl.delivery_id = d.id)::integer as broken,
       (select jsonb_agg(jsonb_build_object('product_id', dl.product_id, 'product_name', p.name, 'delivered', dl.delivered, 'broken', dl.broken,
                                            'accepted', dl.accepted, 'unit_cost', dc.unit_cost, 'cost', dc.cost) order by p.name)
        from core.delivery_lines dl
        join core.products p on p.id = dl.product_id
        left join core.delivery_costs(d.id) dc on dc.product_id = dl.product_id
        where dl.delivery_id = d.id) as lines,
       n.full_name as received_by
from core.deliveries d
join core.suppliers s on s.id = d.supplier_id
join core.inventory_locations l on l.id = d.location_id
left join hr.v_staff_names n on n.id = d.created_by;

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

-- record_delivery: only a price holder types a price; no price yet is fine; the cost isn't handed back to others.
select pg_temp.patch('core.record_delivery(uuid, uuid, date, jsonb, text)', $q$  if jsonb_typeof(p_lines) is distinct from 'array'$q$,
$q$  if exists (select 1 from jsonb_path_query(p_lines, '$[*].unit_cost ? (@ != null)')) and not hr.has_permission('procurement.price') then
    raise exception 'Only the CEO enters purchase prices. Leave the price out.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array'$q$);
select pg_temp.patch('core.record_delivery(uuid, uuid, date, jsonb, text)', $q$  select string_agg(name, ', ' order by name) into v_bad from pg_temp.dl where unit_cost is null;
  if v_bad is not null then
    raise exception 'No agreed price from % for %. Set one under Prices, or enter the price.', v_sup.name, v_bad;
  end if;
$q$, '');
select pg_temp.patch('core.record_delivery(uuid, uuid, date, jsonb, text)', $q$nullif(btrim(p_note), ''), sum((delivered - broken) * unit_cost), v_mov.id$q$,
  $q$nullif(btrim(p_note), ''), case when bool_and(unit_cost is not null) then sum((delivered - broken) * unit_cost) end, v_mov.id$q$);
select pg_temp.patch('core.record_delivery(uuid, uuid, date, jsonb, text)', $q$  return v_del;$q$,
$q$  if not hr.has_permission('costing.view') then
    v_del.total_cost := null;
  end if;
  return v_del;$q$);
select pg_temp.patch('core.record_delivery(uuid, uuid, date, jsonb, text)', $q$
  v_bad text;$q$, '');

-- ---------------------------------------------------------------------
-- The CEO fills in or corrects what a delivery cost per egg.
-- ---------------------------------------------------------------------
create function core.set_delivery_cost(p_delivery_id uuid, p_product_id uuid, p_unit_cost numeric)
returns core.deliveries
language plpgsql
security definer
set search_path = ''
as $$
declare v_row core.deliveries;
begin
  if not hr.has_permission('procurement.price') then
    raise exception 'Only the CEO enters purchase prices' using errcode = '42501';
  end if;
  if p_unit_cost is null or p_unit_cost < 0 then
    raise exception 'Enter the price per egg';
  end if;
  perform 1 from core.deliveries where id = p_delivery_id for update;
  update core.delivery_lines set unit_cost = round(p_unit_cost, 2) where delivery_id = p_delivery_id and product_id = p_product_id;
  if not found then
    raise exception 'That product is not in this delivery';
  end if;
  update core.deliveries
  set total_cost = (select case when bool_and(cost is not null) then sum(cost) end from core.delivery_lines where delivery_id = p_delivery_id)
  where id = p_delivery_id
  returning * into v_row;
  return v_row;
end;
$$;
revoke all on function core.set_delivery_cost(uuid, uuid, numeric) from public, anon;
grant execute on function core.set_delivery_cost(uuid, uuid, numeric) to authenticated, service_role;

-- The average egg cost skips deliveries still waiting for a price.
select pg_temp.patch('core.egg_cost_on(uuid, uuid, date)', $q$where dl.product_id = p_product_id and$q$, $q$where dl.product_id = p_product_id and dl.unit_cost is not null and$q$);

-- ---------------------------------------------------------------------
-- Supplier performance: everyone who sees suppliers sees the eggs; the cost
-- is only for those who may see costs.
-- ---------------------------------------------------------------------
drop function core.supplier_performance(date, date);
create function core.supplier_performance(p_from date, p_to date)
returns table (
  supplier_id      uuid,
  deliveries       integer,
  delivered        integer,
  broken           integer,
  accepted         integer,
  cost             numeric,
  last_received_on date,
  unpriced         integer   -- good eggs still waiting for a price
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.supplier_id, count(distinct d.id)::integer, sum(dl.delivered)::integer, sum(dl.broken)::integer,
         sum(dl.accepted)::integer,
         case when hr.has_permission('costing.view') then coalesce(sum(dl.cost), 0) end,
         max(d.received_on),
         case when hr.has_permission('costing.view') then coalesce(sum(dl.accepted) filter (where dl.unit_cost is null), 0) end::integer
  from core.deliveries d
  join core.delivery_lines dl on dl.delivery_id = d.id
  where d.received_on between p_from and p_to
    and (hr.has_permission('supplier.view') or hr.has_permission('procurement.receive'))
  group by d.supplier_id
$$;
revoke all on function core.supplier_performance(date, date) from public, anon;
grant execute on function core.supplier_performance(date, date) to authenticated, service_role;
