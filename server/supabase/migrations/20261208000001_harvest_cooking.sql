-- =====================================================================
-- Production output (sprint plan M2, Sprint 18): harvest, recovery rate,
-- cooking losses.
--
-- Harvest closes a batch: the good balut and the usable penoy (from the
-- infertile eggs candling took out) go into stock; every other egg is a
-- reject. Recovery rate = (balut + penoy) ÷ eggs loaded × 100.
--
-- Cooking turns raw balut into cooked balut. What doesn't come out cooked
-- (cracked in the pot) is the cooking loss.
-- =====================================================================

alter type core.movement_kind add value 'harvest';
alter type core.movement_kind add value 'cooking';

create table core.harvests (
  batch_id     uuid primary key references core.incubation_batches (id),
  harvested_on date not null,
  balut        integer not null check (balut >= 0),
  penoy        integer not null check (penoy >= 0),
  rejects      integer not null check (rejects >= 0),   -- dead at candling, unusable infertile, bad at harvest
  location_id  uuid not null references core.inventory_locations (id),
  movement_id  uuid references core.stock_movements (id),  -- null when nothing was usable
  note         text,
  created_by   uuid not null references hr.employees (id),
  created_at   timestamptz not null default clock_timestamp()
);
create index harvests_day_idx        on core.harvests (harvested_on);
create index harvests_location_idx   on core.harvests (location_id);
create index harvests_movement_idx   on core.harvests (movement_id);
create index harvests_created_by_idx on core.harvests (created_by);
create trigger harvests_audit after insert or update or delete on core.harvests for each row execute function audit.log_change();

create sequence core.cooking_ref_seq;

create table core.cookings (
  id               uuid primary key default gen_random_uuid(),
  ref_no           text not null unique,
  cooked_on        date not null,
  from_location_id uuid not null references core.inventory_locations (id),
  location_id      uuid not null references core.inventory_locations (id),  -- the cooking area
  batch_id         uuid references core.incubation_batches (id),          -- optional: which batch the balut came from
  raw_in           integer not null check (raw_in > 0),
  cooked_out       integer not null check (cooked_out >= 0),
  losses           integer generated always as (raw_in - cooked_out) stored,
  note             text,
  movement_id      uuid not null references core.stock_movements (id),
  created_by       uuid not null references hr.employees (id),
  created_at       timestamptz not null default clock_timestamp(),
  constraint cookings_out_le_in check (cooked_out <= raw_in)
);
create index cookings_day_idx        on core.cookings (cooked_on desc, ref_no desc);
create index cookings_from_idx       on core.cookings (from_location_id);
create index cookings_location_idx   on core.cookings (location_id);
create index cookings_batch_idx      on core.cookings (batch_id);
create index cookings_movement_idx   on core.cookings (movement_id);
create index cookings_created_by_idx on core.cookings (created_by);
create trigger cookings_audit after insert or update or delete on core.cookings for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('production.cook', 'Record cooking: raw balut in, cooked balut out, losses');
insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'production.cook'), ('coo', 'production.cook'), ('production_supervisor', 'production.cook'),
  ('production_staff', 'production.cook'), ('cooking_staff', 'production.cook'), ('cooking_staff', 'production.view')
) as p (role_code, code) on p.role_code = r.code;

-- The one active product of a category (raw balut, penoy, cooked balut).
create function core.product_of(p_category core.product_category)
returns core.products
language plpgsql
stable
set search_path = ''
as $$
declare v core.products;
begin
  select * into v from core.products where category = p_category and is_active order by created_at limit 1;
  if not found then
    raise exception 'No active % product. Add one under Products.', replace(p_category::text, '_', ' ');
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- Harvest a batch.
-- ---------------------------------------------------------------------
create function core.harvest_batch(
  p_batch_id     uuid,
  p_harvested_on date,
  p_balut        integer,
  p_penoy        integer,
  p_location_id  uuid,
  p_note         text default null
)
returns core.harvests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_batch core.incubation_batches;
  v_loc   core.inventory_locations;
  v_inf   integer;
  v_dead  integer;
  v_left  integer;
  v_mov   core.stock_movements;
  v_row   core.harvests;
begin
  if v_me is null then
    raise exception 'Only active employees can harvest' using errcode = '42501';
  end if;
  select * into v_batch from core.incubation_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Batch not found';
  end if;
  if exists (select 1 from core.harvests where batch_id = p_batch_id) then
    raise exception '% has already been harvested', v_batch.ref_no;
  end if;
  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active or v_loc.kind not in ('production', 'cooking', 'warehouse') then
    raise exception 'The output goes to an open production area, cooking area or warehouse';
  end if;
  if not hr.has_permission('production.record', v_loc.branch_id) then
    raise exception 'You are not allowed to record production at %', v_loc.name using errcode = '42501';
  end if;
  if p_harvested_on is null or p_harvested_on < v_batch.loaded_on or p_harvested_on > (core.manila_now())::date then
    raise exception 'The harvest is between the loading day and today';
  end if;
  if p_harvested_on < (core.manila_now())::date - 7 then
    raise exception 'Harvests older than a week can''t be added';
  end if;

  select coalesce(sum(infertile), 0), coalesce(sum(dead), 0) into v_inf, v_dead from core.candlings where batch_id = p_batch_id;
  v_left := v_batch.eggs - v_inf - v_dead;
  if p_balut is null or p_penoy is null or p_balut < 0 or p_penoy < 0 then
    raise exception 'Enter the balut and penoy (0 if none)';
  end if;
  if p_balut > v_left then
    raise exception 'Only % eggs are left in %', v_left, v_batch.ref_no;
  end if;
  if p_penoy > v_inf then
    raise exception 'Penoy comes from the infertile eggs candling took out: % in %', v_inf, v_batch.ref_no;
  end if;

  if p_balut + p_penoy > 0 then
    insert into core.stock_movements (kind, occurred_on, note, created_by)
    values ('harvest', p_harvested_on, 'Harvest of ' || v_batch.ref_no, v_me) returning * into v_mov;
    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    select v_mov.id, p_location_id, x.product_id, x.qty, p_harvested_on
    from (values ((core.product_of('raw_balut')).id, p_balut), ((core.product_of('penoy')).id, p_penoy)) as x (product_id, qty)
    where x.qty > 0
    order by x.product_id;
  end if;

  insert into core.harvests (batch_id, harvested_on, balut, penoy, rejects, location_id, movement_id, note, created_by)
  values (p_batch_id, p_harvested_on, p_balut, p_penoy, v_batch.eggs - p_balut - p_penoy, p_location_id, v_mov.id,
          nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Cook raw balut.
-- ---------------------------------------------------------------------
create function core.record_cooking(
  p_from_location_id uuid,
  p_location_id      uuid,
  p_cooked_on        date,
  p_raw_in           integer,
  p_cooked_out       integer,
  p_batch_id         uuid default null,
  p_note             text default null
)
returns core.cookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := hr.current_employee_id();
  v_from   core.inventory_locations;
  v_loc    core.inventory_locations;
  v_raw    core.products := core.product_of('raw_balut');
  v_cooked core.products := core.product_of('cooked_balut');
  v_on     integer;
  v_ref    text;
  v_mov    core.stock_movements;
  v_row    core.cookings;
begin
  if v_me is null then
    raise exception 'Only active employees can record cooking' using errcode = '42501';
  end if;
  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active or v_loc.kind <> 'cooking' then
    raise exception 'Cooking is recorded at an open cooking area';
  end if;
  select * into v_from from core.inventory_locations where id = p_from_location_id;
  if not found or not v_from.is_active or v_from.kind not in ('production', 'cooking', 'warehouse') then
    raise exception 'Raw balut comes from an open production area, cooking area or warehouse';
  end if;
  if not hr.has_permission('production.cook', v_loc.branch_id) or not hr.has_permission('production.cook', v_from.branch_id) then
    raise exception 'You are not allowed to record cooking here' using errcode = '42501';
  end if;
  if p_cooked_on is null or p_cooked_on > (core.manila_now())::date or p_cooked_on < (core.manila_now())::date - 7 then
    raise exception 'The cooking date is within the last week';
  end if;
  if p_raw_in is null or p_raw_in <= 0 or p_cooked_out is null or p_cooked_out < 0 or p_cooked_out > p_raw_in then
    raise exception 'Enter the raw balut cooked (at least 1) and how many came out good (no more than went in)';
  end if;
  if p_batch_id is not null and not exists (select 1 from core.harvests where batch_id = p_batch_id) then
    raise exception 'That batch has not been harvested';
  end if;
  select qty into v_on from core.stock_balances where location_id = p_from_location_id and product_id = v_raw.id for update;
  if coalesce(v_on, 0) < p_raw_in then
    raise exception 'Only % raw balut on hand at %', coalesce(v_on, 0), v_from.name;
  end if;

  v_ref := core.format_ref('CKG', nextval('core.cooking_ref_seq'));
  insert into core.stock_movements (kind, occurred_on, note, created_by)
  values ('cooking', p_cooked_on, 'Cooking ' || v_ref || ': ' || p_raw_in || ' in, ' || p_cooked_out || ' out', v_me) returning * into v_mov;
  insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
  select v_mov.id, x.location_id, x.product_id, x.qty, p_cooked_on
  from (values (p_from_location_id, v_raw.id, -p_raw_in), (p_location_id, v_cooked.id, p_cooked_out)) as x (location_id, product_id, qty)
  where x.qty <> 0
  order by x.product_id, x.location_id;

  insert into core.cookings (ref_no, cooked_on, from_location_id, location_id, batch_id, raw_in, cooked_out, note, movement_id, created_by)
  values (v_ref, p_cooked_on, p_from_location_id, p_location_id, p_batch_id, p_raw_in, p_cooked_out, nullif(btrim(p_note), ''), v_mov.id, v_me)
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Reading. v_batches gains the harvest (new columns at the end); a
-- harvested batch has nothing left in the incubator.
-- ---------------------------------------------------------------------
create or replace view core.v_batches with (security_invoker = true) as
select b.id, b.ref_no, b.loaded_on, b.created_at, b.eggs, b.note,
       b.incubator_id, i.name as incubator_name, b.supplier_id, s.name as supplier_name,
       b.location_id, l.name as location_name,
       c.candlings, c.infertile, c.dead,
       case when h.batch_id is null then b.eggs - c.infertile - c.dead else 0 end as in_incubator,
       ((core.manila_now())::date - b.loaded_on) as day,
       case when h.batch_id is null then case c.candlings when 0 then b.loaded_on + 7 when 1 then b.loaded_on + 14 end end as next_candling_on,
       b.loaded_on + 17 as ready_on,
       c.results, n.full_name as loaded_by,
       h.harvested_on, h.balut, h.penoy, h.rejects,
       round((h.balut + h.penoy) * 100.0 / b.eggs, 1) as recovery
from core.incubation_batches b
join core.incubators i on i.id = b.incubator_id
join core.suppliers s on s.id = b.supplier_id
join core.inventory_locations l on l.id = b.location_id
cross join lateral (
  select count(*)::integer as candlings, coalesce(sum(x.infertile), 0)::integer as infertile, coalesce(sum(x.dead), 0)::integer as dead,
         coalesce(jsonb_agg(jsonb_build_object('candled_on', x.candled_on, 'day', x.candled_on - b.loaded_on, 'infertile', x.infertile,
                                               'dead', x.dead, 'note', x.note, 'by', cn.full_name) order by x.candled_on, x.created_at), '[]') as results
  from core.candlings x
  left join hr.v_staff_names cn on cn.id = x.created_by
  where x.batch_id = b.id
) c
left join core.harvests h on h.batch_id = b.id
left join hr.v_staff_names n on n.id = b.created_by;

create view core.v_cookings with (security_invoker = true) as
select k.id, k.ref_no, k.cooked_on, k.created_at, k.raw_in, k.cooked_out, k.losses, k.note,
       k.from_location_id, f.name as from_name, k.location_id, l.name as location_name,
       k.batch_id, b.ref_no as batch_ref, n.full_name as cooked_by
from core.cookings k
join core.inventory_locations f on f.id = k.from_location_id
join core.inventory_locations l on l.id = k.location_id
left join core.incubation_batches b on b.id = k.batch_id
left join hr.v_staff_names n on n.id = k.created_by;

alter table core.harvests enable row level security;
alter table core.cookings enable row level security;
create policy harvests_read on core.harvests for select to authenticated using ((select hr.has_permission('production.view')));
create policy cookings_read on core.cookings for select to authenticated using ((select hr.has_permission('production.view')));
revoke all on core.harvests, core.cookings, core.v_cookings from anon, authenticated;
grant select on core.harvests, core.cookings, core.v_cookings to authenticated;
grant all on core.harvests, core.cookings, core.v_cookings to service_role;
grant usage on sequence core.cooking_ref_seq to service_role;

-- ---------------------------------------------------------------------
-- Recovery per supplier, by harvest date (runs as the caller).
-- ---------------------------------------------------------------------
create function core.recovery_by_supplier(p_from date, p_to date)
returns table (supplier_id uuid, supplier_name text, batches integer, eggs integer, balut integer, penoy integer, rejects integer)
language sql
stable
set search_path = ''
as $$
  select b.supplier_id, s.name, count(*)::integer, sum(b.eggs)::integer, sum(h.balut)::integer, sum(h.penoy)::integer, sum(h.rejects)::integer
  from core.harvests h
  join core.incubation_batches b on b.id = h.batch_id
  join core.suppliers s on s.id = b.supplier_id
  where h.harvested_on between p_from and p_to
  group by b.supplier_id, s.name
$$;

-- Cooking totals over a period (runs as the caller).
create function core.cooking_totals(p_from date, p_to date)
returns table (cookings integer, raw_in integer, cooked_out integer, losses integer)
language sql
stable
set search_path = ''
as $$
  select count(*)::integer, coalesce(sum(raw_in), 0)::integer, coalesce(sum(cooked_out), 0)::integer, coalesce(sum(losses), 0)::integer
  from core.cookings where cooked_on between p_from and p_to
$$;

-- record_stock must not post harvests or cooking by hand (same as 20261207000001 with two more kinds).
do $$
declare v_src text;
begin
  select pg_get_functiondef('core.record_stock(core.movement_kind, uuid, date, jsonb, text, uuid)'::regprocedure) into v_src;
  v_src := replace(v_src, $q$p_kind::text in ('count', 'sale', 'incubation')$q$, $q$p_kind::text in ('count', 'sale', 'incubation', 'harvest', 'cooking')$q$);
  if v_src not like '%''harvest'', ''cooking'')%' then
    raise exception 'record_stock guard not found';
  end if;
  execute v_src;
end $$;

-- The day summary counts production: harvests as received, incubation loads and cooking by direction.
create or replace function core.stock_day_summary(p_location_id uuid, p_day date)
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
           sum(sl.qty) filter (where m.kind::text in ('opening', 'receipt', 'harvest')) as received,
           sum(sl.qty) filter (where m.kind::text in ('transfer', 'return', 'incubation', 'cooking') and sl.qty > 0) as moved_in,
           -sum(sl.qty) filter (where m.kind::text in ('transfer', 'return', 'incubation', 'cooking') and sl.qty < 0) as moved_out,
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

revoke all on function core.product_of(core.product_category), core.harvest_batch(uuid, date, integer, integer, uuid, text),
                       core.record_cooking(uuid, uuid, date, integer, integer, uuid, text),
                       core.recovery_by_supplier(date, date), core.cooking_totals(date, date) from public, anon;
grant execute on function core.product_of(core.product_category), core.harvest_batch(uuid, date, integer, integer, uuid, text),
                          core.record_cooking(uuid, uuid, date, integer, integer, uuid, text),
                          core.recovery_by_supplier(date, date), core.cooking_totals(date, date) to authenticated, service_role;

-- A harvested batch is closed: no more candling.
create function core.check_batch_open()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from core.harvests where batch_id = new.batch_id) then
    raise exception 'That batch has been harvested';
  end if;
  return new;
end;
$$;
create trigger candlings_batch_open before insert on core.candlings for each row execute function core.check_batch_open();
