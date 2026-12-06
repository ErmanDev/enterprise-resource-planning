-- =====================================================================
-- Incubation (sprint plan M2, Sprint 17): incubators, batches, candling.
--
-- A batch is fresh eggs from one supplier set into one incubator on a day.
-- Loading takes the eggs out of stock (they are in the incubator now, not on
-- a shelf). Candling takes out infertile eggs (they become penoy) and dead
-- ones (rejects); what is left stays in the incubator for balut. Balut and
-- penoy output, and the recovery rate, come with Sprint 18.
--
-- Schedule: candle on day 7 and day 14, balut ready on day 17.
-- Batches and candlings are never edited.
-- =====================================================================

alter type core.movement_kind add value 'incubation';

create table core.incubators (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (btrim(name) <> ''),
  location_id uuid not null references core.inventory_locations (id),
  capacity    integer not null check (capacity > 0),   -- eggs
  is_active   boolean not null default true,
  created_at  timestamptz not null default clock_timestamp()
);
create unique index incubators_name_key on core.incubators (lower(btrim(name)));
create index incubators_location_idx on core.incubators (location_id);
create trigger incubators_audit after insert or update or delete on core.incubators for each row execute function audit.log_change();

create sequence core.batch_ref_seq;

create table core.incubation_batches (
  id           uuid primary key default gen_random_uuid(),
  ref_no       text not null unique,
  incubator_id uuid not null references core.incubators (id),
  supplier_id  uuid not null references core.suppliers (id),
  product_id   uuid not null references core.products (id),
  location_id  uuid not null references core.inventory_locations (id),  -- where the eggs came out of stock
  eggs         integer not null check (eggs > 0),
  loaded_on    date not null,
  note         text,
  movement_id  uuid not null references core.stock_movements (id),
  created_by   uuid not null references hr.employees (id),
  created_at   timestamptz not null default clock_timestamp()
);
create index batches_loaded_idx    on core.incubation_batches (loaded_on desc, ref_no desc);
create index batches_incubator_idx on core.incubation_batches (incubator_id, loaded_on);
create index batches_supplier_idx  on core.incubation_batches (supplier_id, loaded_on);
create index batches_product_idx   on core.incubation_batches (product_id);
create index batches_location_idx  on core.incubation_batches (location_id);
create index batches_movement_idx  on core.incubation_batches (movement_id);
create index batches_created_by_idx on core.incubation_batches (created_by);
create trigger batches_audit after insert or update or delete on core.incubation_batches for each row execute function audit.log_change();

create table core.candlings (
  id         uuid primary key default gen_random_uuid(),
  batch_id   uuid not null references core.incubation_batches (id),
  candled_on date not null,
  infertile  integer not null check (infertile >= 0),   -- no embryo: set aside for penoy
  dead       integer not null check (dead >= 0),        -- embryo died: reject
  note       text,
  created_by uuid not null references hr.employees (id),
  created_at timestamptz not null default clock_timestamp()
);
create index candlings_batch_idx      on core.candlings (batch_id, candled_on);
create index candlings_created_by_idx on core.candlings (created_by);
create trigger candlings_audit after insert or update or delete on core.candlings for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('production.view',   'See incubators, batches and candling results'),
  ('production.record', 'Load eggs into an incubator and record candling'),
  ('production.manage', 'Add incubators and take them out of use');

insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'production.view'), ('ceo', 'production.record'), ('ceo', 'production.manage'),
  ('coo', 'production.view'), ('coo', 'production.record'), ('coo', 'production.manage'),
  ('production_supervisor', 'production.view'), ('production_supervisor', 'production.record'), ('production_supervisor', 'production.manage'),
  ('production_staff', 'production.view'), ('production_staff', 'production.record'),
  ('procurement_supervisor', 'production.view')
) as p (role_code, code) on p.role_code = r.code;

-- ---------------------------------------------------------------------
-- Load eggs into an incubator: they leave stock at p_location_id.
-- ---------------------------------------------------------------------
create function core.load_batch(
  p_incubator_id uuid,
  p_supplier_id  uuid,
  p_location_id  uuid,
  p_product_id   uuid,
  p_eggs         integer,
  p_loaded_on    date,
  p_note         text default null
)
returns core.incubation_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me  uuid := hr.current_employee_id();
  v_inc core.incubators;
  v_loc core.inventory_locations;
  v_sup core.suppliers;
  v_on_hand integer;
  v_mov core.stock_movements;
  v_ref text;
  v_row core.incubation_batches;
begin
  if v_me is null then
    raise exception 'Only active employees can load eggs' using errcode = '42501';
  end if;
  select * into v_inc from core.incubators where id = p_incubator_id;
  if not found or not v_inc.is_active then
    raise exception 'Incubator not found or not in use';
  end if;
  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active or v_loc.kind not in ('warehouse', 'production') then
    raise exception 'Eggs come from an open warehouse or production area';
  end if;
  if not hr.has_permission('production.record', v_loc.branch_id) then
    raise exception 'You are not allowed to load eggs from %', v_loc.name using errcode = '42501';
  end if;
  select * into v_sup from core.suppliers where id = p_supplier_id;
  if not found then
    raise exception 'Supplier not found';
  end if;
  if not exists (select 1 from core.products where id = p_product_id and category = 'fresh_egg') then
    raise exception 'Only fresh eggs go into an incubator';
  end if;
  if p_eggs is null or p_eggs <= 0 then
    raise exception 'Enter how many eggs were loaded';
  end if;
  if p_loaded_on is null or p_loaded_on > (core.manila_now())::date then
    raise exception 'The loading date can''t be in the future';
  end if;
  if p_loaded_on < (core.manila_now())::date - 7 then
    raise exception 'Batches loaded more than a week ago can''t be added';
  end if;

  select qty into v_on_hand from core.stock_balances
  where location_id = p_location_id and product_id = p_product_id for update;
  if coalesce(v_on_hand, 0) < p_eggs then
    raise exception 'Only % fresh eggs on hand at %', coalesce(v_on_hand, 0), v_loc.name;
  end if;

  v_ref := core.format_ref('BAT', nextval('core.batch_ref_seq'));
  insert into core.stock_movements (kind, occurred_on, note, created_by)
  values ('incubation', p_loaded_on, 'Batch ' || v_ref || ' into ' || v_inc.name, v_me) returning * into v_mov;
  insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
  values (v_mov.id, p_location_id, p_product_id, -p_eggs, p_loaded_on);

  insert into core.incubation_batches (ref_no, incubator_id, supplier_id, product_id, location_id, eggs, loaded_on, note, movement_id, created_by)
  values (v_ref, p_incubator_id, p_supplier_id, p_product_id, p_location_id, p_eggs, p_loaded_on, nullif(btrim(p_note), ''), v_mov.id, v_me)
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Candling: infertile and dead eggs come out of the batch.
-- ---------------------------------------------------------------------
create function core.record_candling(
  p_batch_id   uuid,
  p_candled_on date,
  p_infertile  integer,
  p_dead       integer,
  p_note       text default null
)
returns core.candlings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_batch core.incubation_batches;
  v_left  integer;
  v_row   core.candlings;
begin
  if v_me is null or not hr.has_permission('production.record') then
    raise exception 'You are not allowed to record candling' using errcode = '42501';
  end if;
  -- Locked so two people candling the same batch can't take out more eggs than it has.
  select * into v_batch from core.incubation_batches where id = p_batch_id for update;
  if not found then
    raise exception 'Batch not found';
  end if;
  if p_infertile is null or p_dead is null or p_infertile < 0 or p_dead < 0 then
    raise exception 'Enter the infertile and dead eggs (0 if none)';
  end if;
  if p_candled_on is null or p_candled_on < v_batch.loaded_on or p_candled_on > (core.manila_now())::date then
    raise exception 'Candling is between the loading day and today';
  end if;
  if p_candled_on < (core.manila_now())::date - 7 then
    raise exception 'Candling older than a week can''t be added';
  end if;
  select v_batch.eggs - coalesce(sum(c.infertile + c.dead), 0) into v_left from core.candlings c where c.batch_id = p_batch_id;
  if p_infertile + p_dead > v_left then
    raise exception 'Only % eggs are left in %', v_left, v_batch.ref_no;
  end if;

  insert into core.candlings (batch_id, candled_on, infertile, dead, note, created_by)
  values (p_batch_id, p_candled_on, p_infertile, p_dead, nullif(btrim(p_note), ''), v_me)
  returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------
create view core.v_batches with (security_invoker = true) as
select b.id, b.ref_no, b.loaded_on, b.created_at, b.eggs, b.note,
       b.incubator_id, i.name as incubator_name, b.supplier_id, s.name as supplier_name,
       b.location_id, l.name as location_name,
       c.candlings, c.infertile, c.dead, b.eggs - c.infertile - c.dead as in_incubator,
       ((core.manila_now())::date - b.loaded_on) as day,
       case c.candlings when 0 then b.loaded_on + 7 when 1 then b.loaded_on + 14 end as next_candling_on,
       b.loaded_on + 17 as ready_on,
       c.results, n.full_name as loaded_by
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
left join hr.v_staff_names n on n.id = b.created_by;

create view core.v_incubators with (security_invoker = true) as
select i.id, i.name, i.location_id, l.name as location_name, i.capacity, i.is_active,
       coalesce((select sum(b.in_incubator) from core.v_batches b where b.incubator_id = i.id), 0)::integer as eggs_in
from core.incubators i
join core.inventory_locations l on l.id = i.location_id;

alter table core.incubators enable row level security;
alter table core.incubation_batches enable row level security;
alter table core.candlings enable row level security;
create policy incubators_read on core.incubators for select to authenticated using ((select hr.has_permission('production.view')));
create policy incubators_add on core.incubators for insert to authenticated with check ((select hr.has_permission('production.manage')));
create policy incubators_edit on core.incubators for update to authenticated
  using ((select hr.has_permission('production.manage'))) with check ((select hr.has_permission('production.manage')));
-- Whoever loads eggs picks the supplier, so they can read supplier names (not prices or deliveries).
drop policy suppliers_read on core.suppliers;
create policy suppliers_read on core.suppliers for select to authenticated
  using ((select hr.has_permission('supplier.view')) or (select hr.has_permission('supplier.manage'))
         or (select hr.has_permission('production.view')));
create policy batches_read on core.incubation_batches for select to authenticated using ((select hr.has_permission('production.view')));
create policy candlings_read on core.candlings for select to authenticated using ((select hr.has_permission('production.view')));

revoke all on core.incubators, core.incubation_batches, core.candlings, core.v_batches, core.v_incubators from anon, authenticated;
grant select on core.incubators, core.incubation_batches, core.candlings, core.v_batches, core.v_incubators to authenticated;
grant insert (name, location_id, capacity) on core.incubators to authenticated;
grant update (name, capacity, is_active) on core.incubators to authenticated;
grant all on core.incubators, core.incubation_batches, core.candlings, core.v_batches, core.v_incubators to service_role;
grant usage on sequence core.batch_ref_seq to service_role;

-- An incubator sits in a production area.
create function core.check_incubator_location()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from core.inventory_locations where id = new.location_id and kind = 'production') then
    raise exception 'An incubator is in a production area';
  end if;
  return new;
end;
$$;
create trigger incubators_location before insert on core.incubators for each row execute function core.check_incubator_location();

revoke all on function core.load_batch(uuid, uuid, uuid, uuid, integer, date, text), core.record_candling(uuid, date, integer, integer, text) from public, anon;
grant execute on function core.load_batch(uuid, uuid, uuid, uuid, integer, date, text), core.record_candling(uuid, date, integer, integer, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- record_stock must not post incubation loads by hand either (they come from load_batch).
-- Same as 20261204000008, with incubation added to the refused kinds.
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
  if p_kind::text in ('count', 'sale', 'incubation') then
    raise exception 'Counts, sales and incubation loads come from their own screens, not from here';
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
