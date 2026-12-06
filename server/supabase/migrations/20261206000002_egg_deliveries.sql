-- =====================================================================
-- Procurement (sprint plan M1, Sprint 16): supplier prices, egg deliveries
-- with broken eggs, and supplier performance.
--
-- Each supplier has an agreed price per product with a history by effective
-- date (like product prices). A delivery records, per product, how many eggs
-- arrived and how many were broken on arrival. Only the good eggs go into
-- stock and are costed, at the agreed price of that day unless one is typed
-- in. Deliveries are never edited.
-- =====================================================================

create table core.supplier_prices (
  id             uuid primary key default gen_random_uuid(),
  supplier_id    uuid not null references core.suppliers (id),
  product_id     uuid not null references core.products (id),
  price          numeric(12, 2) not null check (price >= 0),
  effective_from date not null,
  note           text,
  created_by     uuid references hr.employees (id),
  created_at     timestamptz not null default clock_timestamp()
);
-- Serves "price of X from S on day D": newest row at or before D wins (same day: last entered).
create index supplier_prices_lookup_idx on core.supplier_prices (supplier_id, product_id, effective_from desc, created_at desc);
create index supplier_prices_product_idx on core.supplier_prices (product_id);

create trigger supplier_prices_audit after insert or update or delete on core.supplier_prices for each row execute function audit.log_change();

create sequence core.delivery_ref_seq;

create table core.deliveries (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text not null unique,
  supplier_id uuid not null references core.suppliers (id),
  location_id uuid not null references core.inventory_locations (id),
  received_on date not null,
  note        text,
  total_cost  numeric(14, 2) not null default 0,
  movement_id uuid references core.stock_movements (id),  -- null when every egg was broken
  created_by  uuid not null references hr.employees (id),
  created_at  timestamptz not null default clock_timestamp()
);
create index deliveries_supplier_day_idx on core.deliveries (supplier_id, received_on);
create index deliveries_day_idx          on core.deliveries (received_on, created_at);
create index deliveries_location_idx     on core.deliveries (location_id, received_on);
create index deliveries_movement_idx     on core.deliveries (movement_id);
create index deliveries_created_by_idx   on core.deliveries (created_by);

create table core.delivery_lines (
  delivery_id uuid not null references core.deliveries (id),
  product_id  uuid not null references core.products (id),
  delivered   integer not null check (delivered > 0),
  broken      integer not null default 0 check (broken >= 0),
  accepted    integer generated always as (delivered - broken) stored,
  unit_cost   numeric(12, 2) not null check (unit_cost >= 0),
  cost        numeric(14, 2) generated always as ((delivered - broken) * unit_cost) stored,
  primary key (delivery_id, product_id),
  constraint delivery_lines_broken_le_delivered check (broken <= delivered)
);
create index delivery_lines_product_idx on core.delivery_lines (product_id);

create trigger deliveries_audit after insert or update or delete on core.deliveries for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('procurement.receive', 'Record egg deliveries from suppliers, with broken eggs'),
  ('procurement.price',   'Set the agreed price per egg for each supplier');

insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'procurement.receive'), ('ceo', 'procurement.price'),
  ('coo', 'procurement.receive'), ('coo', 'procurement.price'),
  ('procurement_supervisor', 'procurement.receive'), ('procurement_supervisor', 'procurement.price'),
  ('warehouse_supervisor', 'procurement.receive')
) as p (role_code, code) on p.role_code = r.code;

-- ---------------------------------------------------------------------
-- Agreed price of a product from a supplier on a day.
-- ---------------------------------------------------------------------
create function core.supplier_price_on(p_supplier_id uuid, p_product_id uuid, p_day date)
returns numeric
language sql
stable
set search_path = ''
as $$
  select sp.price
  from core.supplier_prices sp
  where sp.supplier_id = p_supplier_id and sp.product_id = p_product_id and sp.effective_from <= p_day
  order by sp.effective_from desc, sp.created_at desc
  limit 1
$$;

create function core.set_supplier_price(
  p_supplier_id    uuid,
  p_product_id     uuid,
  p_price          numeric,
  p_effective_from date,
  p_note           text default null
)
returns core.supplier_prices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row core.supplier_prices;
begin
  if not hr.has_permission('procurement.price') then
    raise exception 'You are not allowed to set supplier prices' using errcode = '42501';
  end if;
  if not exists (select 1 from core.suppliers where id = p_supplier_id and is_active) then
    raise exception 'Supplier not found or inactive';
  end if;
  if not exists (select 1 from core.products where id = p_product_id and category in ('fresh_egg', 'raw_balut')) then
    raise exception 'Supplier prices are for fresh eggs and raw balut';
  end if;
  if p_price is null or p_price < 0 then
    raise exception 'Enter the price per egg';
  end if;
  -- Past deliveries keep the price they were costed at; a price can only start today or later.
  if p_effective_from is null or p_effective_from < (core.manila_now())::date then
    raise exception 'A new price starts today or later';
  end if;
  insert into core.supplier_prices (supplier_id, product_id, price, effective_from, note, created_by)
  values (p_supplier_id, p_product_id, round(p_price, 2), p_effective_from, nullif(btrim(p_note), ''), hr.current_employee_id())
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Receive a delivery. p_lines: [{"product_id", "delivered", "broken", "unit_cost"?}]
-- ---------------------------------------------------------------------
create function core.record_delivery(
  p_supplier_id uuid,
  p_location_id uuid,
  p_received_on date,
  p_lines       jsonb,
  p_note        text default null
)
returns core.deliveries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_sup core.suppliers;
  v_loc core.inventory_locations;
  v_del core.deliveries;
  v_mov core.stock_movements;
  v_ref text;
  v_bad text;
begin
  if v_me is null then
    raise exception 'Only active employees can receive deliveries' using errcode = '42501';
  end if;
  select * into v_sup from core.suppliers where id = p_supplier_id;
  if not found or not v_sup.is_active then
    raise exception 'Supplier not found or inactive';
  end if;
  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active or v_loc.kind not in ('warehouse', 'production') then
    raise exception 'Eggs are received at an open warehouse or production area';
  end if;
  if not hr.has_permission('procurement.receive', v_loc.branch_id) then
    raise exception 'You are not allowed to receive deliveries at %', v_loc.name using errcode = '42501';
  end if;
  if p_received_on is null or p_received_on > (core.manila_now())::date then
    raise exception 'The delivery date can''t be in the future';
  end if;
  if p_received_on < (core.manila_now())::date - 7 then
    raise exception 'Deliveries older than a week can''t be added';
  end if;

  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Enter what was delivered';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where coalesce((x ->> 'delivered')::integer, 0) <= 0
       or coalesce((x ->> 'broken')::integer, 0) < 0
       or coalesce((x ->> 'broken')::integer, 0) > (x ->> 'delivered')::integer
       or (x ->> 'unit_cost')::numeric < 0
  ) then
    raise exception 'Delivered must be at least 1, and broken between 0 and what was delivered';
  end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x group by x ->> 'product_id' having count(*) > 1) then
    raise exception 'The same product is listed twice';
  end if;

  drop table if exists pg_temp.dl;
  create temp table pg_temp.dl on commit drop as
  select (x ->> 'product_id')::uuid as product_id, p.name, p.category,
         (x ->> 'delivered')::integer as delivered, coalesce((x ->> 'broken')::integer, 0) as broken,
         round(coalesce((x ->> 'unit_cost')::numeric, core.supplier_price_on(p_supplier_id, p.id, p_received_on)), 2) as unit_cost
  from jsonb_array_elements(p_lines) x
  left join core.products p on p.id = (x ->> 'product_id')::uuid;

  if exists (select 1 from pg_temp.dl where name is null or category not in ('fresh_egg', 'raw_balut')) then
    raise exception 'Deliveries are fresh eggs or raw balut';
  end if;
  select string_agg(name, ', ' order by name) into v_bad from pg_temp.dl where unit_cost is null;
  if v_bad is not null then
    raise exception 'No agreed price from % for %. Set one under Prices, or enter the price.', v_sup.name, v_bad;
  end if;

  v_ref := core.format_ref('DLV', nextval('core.delivery_ref_seq'));
  if exists (select 1 from pg_temp.dl where delivered > broken) then
    insert into core.stock_movements (kind, occurred_on, note, created_by)
    values ('receipt', p_received_on, 'Delivery ' || v_ref || ' from ' || v_sup.name, v_me) returning * into v_mov;
    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    select v_mov.id, p_location_id, product_id, delivered - broken, p_received_on
    from pg_temp.dl where delivered > broken order by product_id;
  end if;

  insert into core.deliveries (ref_no, supplier_id, location_id, received_on, note, total_cost, movement_id, created_by)
  select v_ref, p_supplier_id, p_location_id, p_received_on, nullif(btrim(p_note), ''), sum((delivered - broken) * unit_cost), v_mov.id, v_me
  from pg_temp.dl
  returning * into v_del;
  insert into core.delivery_lines (delivery_id, product_id, delivered, broken, unit_cost)
  select v_del.id, product_id, delivered, broken, unit_cost from pg_temp.dl order by product_id;
  return v_del;
end;
$$;

-- ---------------------------------------------------------------------
-- Reading: deliveries and prices follow supplier.view (company-wide), plus
-- whoever may receive them.
-- ---------------------------------------------------------------------
create view core.v_deliveries with (security_invoker = true) as
select d.id, d.ref_no, d.received_on, d.created_at, d.supplier_id, s.name as supplier_name,
       d.location_id, l.name as location_name, d.note, d.total_cost,
       (select sum(dl.delivered) from core.delivery_lines dl where dl.delivery_id = d.id)::integer as delivered,
       (select sum(dl.broken) from core.delivery_lines dl where dl.delivery_id = d.id)::integer as broken,
       (select jsonb_agg(jsonb_build_object('product_name', p.name, 'delivered', dl.delivered, 'broken', dl.broken,
                                            'accepted', dl.accepted, 'unit_cost', dl.unit_cost, 'cost', dl.cost) order by p.name)
        from core.delivery_lines dl join core.products p on p.id = dl.product_id
        where dl.delivery_id = d.id) as lines,
       n.full_name as received_by
from core.deliveries d
join core.suppliers s on s.id = d.supplier_id
join core.inventory_locations l on l.id = d.location_id
left join hr.v_staff_names n on n.id = d.created_by;

create view core.v_supplier_prices with (security_invoker = true) as
select sp.id, sp.supplier_id, sp.product_id, p.name as product_name, sp.price, sp.effective_from, sp.note,
       sp.created_at, n.full_name as set_by
from core.supplier_prices sp
join core.products p on p.id = sp.product_id
left join hr.v_staff_names n on n.id = sp.created_by;

alter table core.supplier_prices enable row level security;
alter table core.deliveries enable row level security;
alter table core.delivery_lines enable row level security;
create policy supplier_prices_read on core.supplier_prices for select to authenticated
  using ((select hr.has_permission('supplier.view')) or (select hr.has_permission('procurement.receive')));
create policy deliveries_read on core.deliveries for select to authenticated
  using ((select hr.has_permission('supplier.view')) or (select hr.has_permission('procurement.receive')));
create policy delivery_lines_read on core.delivery_lines for select to authenticated
  using (exists (select 1 from core.deliveries d where d.id = delivery_id));

revoke all on core.supplier_prices, core.deliveries, core.delivery_lines, core.v_deliveries, core.v_supplier_prices from anon, authenticated;
grant select on core.supplier_prices, core.deliveries, core.delivery_lines, core.v_deliveries, core.v_supplier_prices to authenticated;
grant all on core.supplier_prices, core.deliveries, core.delivery_lines, core.v_deliveries, core.v_supplier_prices to service_role;
grant usage on sequence core.delivery_ref_seq to service_role;

-- ---------------------------------------------------------------------
-- Supplier performance over a period (runs as the caller).
-- ---------------------------------------------------------------------
create function core.supplier_performance(p_from date, p_to date)
returns table (
  supplier_id      uuid,
  deliveries       integer,
  delivered        integer,
  broken           integer,
  accepted         integer,
  cost             numeric,
  last_received_on date
)
language sql
stable
set search_path = ''
as $$
  select d.supplier_id, count(distinct d.id)::integer, sum(dl.delivered)::integer, sum(dl.broken)::integer,
         sum(dl.accepted)::integer, sum(dl.cost), max(d.received_on)
  from core.deliveries d
  join core.delivery_lines dl on dl.delivery_id = d.id
  where d.received_on between p_from and p_to
  group by d.supplier_id
$$;

revoke all on function core.supplier_price_on(uuid, uuid, date), core.set_supplier_price(uuid, uuid, numeric, date, text),
                       core.record_delivery(uuid, uuid, date, jsonb, text), core.supplier_performance(date, date) from public, anon;
grant execute on function core.supplier_price_on(uuid, uuid, date), core.set_supplier_price(uuid, uuid, numeric, date, text),
                          core.record_delivery(uuid, uuid, date, jsonb, text), core.supplier_performance(date, date) to authenticated, service_role;
