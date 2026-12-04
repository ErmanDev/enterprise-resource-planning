-- =====================================================================
-- Stock ledger (concept paper D. Inventory; sprint plan M3 "Stock ledger").
--
-- Stock is never overwritten. Every change is a movement with its own
-- reference number, date and responsible person; each movement has lines
-- (location, product, signed quantity). A transfer, later, is one movement
-- with a minus line and a plus line.
--
-- Current stock comes from core.stock_balances, kept up to date by a trigger
-- on every line, so reading stock never sums the whole history. Balances can
-- never go below zero: you can't move stock that isn't there.
--
-- Ledger rows are never edited or deleted. A mistake is fixed with an
-- adjustment movement that says why.
-- =====================================================================

-- More kinds arrive with their screens (transfer, damage, return, sale, count).
create type core.movement_kind as enum ('opening', 'receipt', 'adjustment');

-- High-volume reference numbers come from a sequence, not core.next_ref: a
-- single counter row would make every movement wait on one row lock, and it
-- failed under bulk load in testing. Sequences may skip a number after a
-- failed save; movement numbers don't need to be gapless.
create sequence core.stock_movement_ref_seq;

create function core.format_ref(p_prefix text, p_n bigint)
returns text
language sql
immutable
set search_path = ''
as $$ select p_prefix || '-' || lpad(p_n::text, greatest(4, length(p_n::text)), '0') $$;

create table core.stock_movements (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text not null unique default core.format_ref('MOV', nextval('core.stock_movement_ref_seq')),
  kind        core.movement_kind not null,
  occurred_on date not null,
  note        text,
  created_by  uuid not null references hr.employees (id),
  created_at  timestamptz not null default clock_timestamp()
);
create index stock_movements_occurred_on_idx on core.stock_movements (occurred_on);
create index stock_movements_created_by_idx  on core.stock_movements (created_by);

create table core.stock_movement_lines (
  id          bigint generated always as identity primary key,
  movement_id uuid not null references core.stock_movements (id),
  location_id uuid not null references core.inventory_locations (id),
  product_id  uuid not null references core.products (id),
  qty         integer not null check (qty <> 0),   -- in the product's unit; minus = out
  occurred_on date not null,                       -- copied from the movement for indexed history
  created_at  timestamptz not null default clock_timestamp(),
  unique (movement_id, location_id, product_id)
);
create index stock_lines_history_idx  on core.stock_movement_lines (location_id, product_id, occurred_on);
create index stock_lines_recent_idx   on core.stock_movement_lines (location_id, created_at desc);
create index stock_lines_created_idx  on core.stock_movement_lines (created_at desc);  -- "latest changes" across locations: 4 s -> 3 ms at 300k lines
create index stock_lines_product_idx  on core.stock_movement_lines (product_id);

create table core.stock_balances (
  location_id      uuid not null references core.inventory_locations (id),
  product_id       uuid not null references core.products (id),
  qty              integer not null check (qty >= 0),
  last_movement_at timestamptz not null,
  primary key (location_id, product_id)
);
create index stock_balances_product_idx on core.stock_balances (product_id);

-- One audit entry per movement; the lines themselves are the stock history.
create trigger stock_movements_audit after insert or update or delete on core.stock_movements for each row execute function audit.log_change();

create function core.apply_stock_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Minus lines only update: a CHECK runs on the proposed insert row before ON CONFLICT.
  if new.qty > 0 then
    insert into core.stock_balances as b (location_id, product_id, qty, last_movement_at)
    values (new.location_id, new.product_id, new.qty, new.created_at)
    on conflict (location_id, product_id)
    do update set qty = b.qty + excluded.qty, last_movement_at = excluded.last_movement_at;
  else
    update core.stock_balances
    set qty = qty + new.qty, last_movement_at = new.created_at
    where location_id = new.location_id and product_id = new.product_id;
    if not found then
      raise exception 'Not enough stock: none on hand' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger stock_lines_apply after insert on core.stock_movement_lines for each row execute function core.apply_stock_line();

insert into hr.permissions (code, description) values
  ('stock.view',   'See stock on hand and stock history (company-wide, or for an assigned branch)'),
  ('stock.record', 'Record opening stock and stock received'),
  ('stock.adjust', 'Correct stock with an adjustment (a reason is required)');

insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'stock.view'), ('ceo', 'stock.record'), ('ceo', 'stock.adjust'),
  ('coo', 'stock.view'), ('coo', 'stock.record'), ('coo', 'stock.adjust'),
  ('warehouse_supervisor', 'stock.view'), ('warehouse_supervisor', 'stock.record'), ('warehouse_supervisor', 'stock.adjust'),
  ('branch_manager', 'stock.view'), ('branch_manager', 'stock.record'), ('branch_manager', 'stock.adjust'),
  ('warehouse_staff', 'stock.view'), ('warehouse_staff', 'stock.record'),
  ('production_supervisor', 'stock.view'),
  ('head_of_vendors', 'stock.view'),
  ('finance_supervisor', 'stock.view'),
  ('finance_staff', 'stock.view')
) as p (role_code, code) on p.role_code = r.code;

-- Locations whose stock the user may see or change: all of them with a
-- company-wide grant, otherwise those in the branches the grant covers.
-- Returned as an array so RLS computes it once per query.
create function core.permitted_location_ids(p_permission text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(l.id), '{}')
  from core.inventory_locations l
  where hr.has_permission(p_permission)
     or l.branch_id = any (hr.permitted_branch_ids(p_permission))
$$;

-- ---------------------------------------------------------------------
-- Record opening stock, stock received, or an adjustment at one location.
-- p_lines: [{"product_id": "...", "qty": 120}, ...]
-- ---------------------------------------------------------------------
create function core.record_stock(
  p_kind        core.movement_kind,
  p_location_id uuid,
  p_occurred_on date,
  p_lines       jsonb,
  p_note        text default null
)
returns core.stock_movements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_loc   core.inventory_locations;
  v_mov   core.stock_movements;
  v_line  record;
  v_have  integer;
  v_note  text := nullif(btrim(p_note), '');
begin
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
  if p_occurred_on is null or p_occurred_on > (core.manila_now())::date then
    raise exception 'The date can''t be in the future';
  end if;
  if p_kind = 'adjustment' and v_note is null then
    raise exception 'Say why the stock is being adjusted';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one product';
  end if;

  insert into core.stock_movements (kind, occurred_on, note, created_by)
  values (p_kind, p_occurred_on, v_note, v_me)
  returning * into v_mov;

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
    if v_line.qty < 0 then
      select qty into v_have from core.stock_balances
      where location_id = p_location_id and product_id = v_line.product_id
      for update;
      if coalesce(v_have, 0) + v_line.qty < 0 then
        raise exception 'Not enough stock: % on hand, can''t take away %', coalesce(v_have, 0), -v_line.qty;
      end if;
    end if;

    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    values (v_mov.id, p_location_id, v_line.product_id, v_line.qty, p_occurred_on);
  end loop;

  return v_mov;
exception
  when unique_violation then
    raise exception 'The same product is listed twice';
end;
$$;

-- ---------------------------------------------------------------------
-- Read models (security_invoker: RLS decides)
-- ---------------------------------------------------------------------
create view core.v_stock_on_hand with (security_invoker = true) as
select b.location_id, l.name as location_name, l.kind as location_kind, l.branch_id,
       coalesce(br.name, 'Central') as branch_name,
       b.product_id, p.name as product_name, p.unit,
       b.qty, b.last_movement_at
from core.stock_balances b
join core.inventory_locations l on l.id = b.location_id
join core.products p on p.id = b.product_id
left join core.branches br on br.id = l.branch_id;

create view core.v_stock_history with (security_invoker = true) as
select sl.id, m.id as movement_id, m.ref_no, m.kind, sl.occurred_on, m.note,
       sl.location_id, l.name as location_name,
       sl.product_id, p.name as product_name, p.unit,
       sl.qty, sl.created_at,
       s.full_name as recorded_by
from core.stock_movement_lines sl
join core.stock_movements m on m.id = sl.movement_id
join core.inventory_locations l on l.id = sl.location_id
join core.products p on p.id = sl.product_id
left join hr.v_staff_names s on s.id = m.created_by;

-- ---------------------------------------------------------------------
-- RLS and grants: read by location; write only through record_stock.
-- ---------------------------------------------------------------------
alter table core.stock_movements      enable row level security;
alter table core.stock_movement_lines enable row level security;
alter table core.stock_balances       enable row level security;

create policy stock_lines_read on core.stock_movement_lines for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('stock.view'))::uuid[]));
create policy stock_balances_read on core.stock_balances for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('stock.view'))::uuid[]));
create policy stock_movements_read on core.stock_movements for select to authenticated
  using (exists (select 1 from core.stock_movement_lines sl where sl.movement_id = stock_movements.id));

revoke all on core.stock_movements, core.stock_movement_lines, core.stock_balances,
  core.v_stock_on_hand, core.v_stock_history from anon, authenticated;
grant select on core.stock_movements, core.stock_movement_lines, core.stock_balances,
  core.v_stock_on_hand, core.v_stock_history to authenticated;
grant all on core.stock_movements, core.stock_movement_lines, core.stock_balances,
  core.v_stock_on_hand, core.v_stock_history to service_role;

revoke all on function core.apply_stock_line() from public, anon, authenticated;
revoke all on function core.permitted_location_ids(text), core.record_stock(core.movement_kind, uuid, date, jsonb, text) from public, anon;
grant execute on function core.permitted_location_ids(text), core.record_stock(core.movement_kind, uuid, date, jsonb, text) to authenticated, service_role;
grant usage on sequence core.stock_movement_ref_seq to service_role;
