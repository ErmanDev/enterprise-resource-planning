-- =====================================================================
-- Transfers, returns and damages (sprint plan M3, Sprint 8).
--
-- A transfer or return is one movement with two lines: minus at the
-- location the stock leaves, plus at the location it arrives. A return is a
-- transfer that sends stock back (e.g. unsold stock from a store to the main
-- warehouse); it is kept apart so wastage and returns can be reported.
-- A damage takes broken or spoiled stock off one location.
--
-- The person types positive quantities for all three; record_stock signs them.
-- =====================================================================

alter type core.movement_kind add value 'transfer';
alter type core.movement_kind add value 'return';
alter type core.movement_kind add value 'damage';

-- Set only for transfers and returns, so each side can show where stock came from or went.
alter table core.stock_movements
  add column from_location_id uuid references core.inventory_locations (id),
  add column to_location_id   uuid references core.inventory_locations (id),
  add constraint stock_movements_two_places check (from_location_id is distinct from to_location_id or from_location_id is null);

drop function core.record_stock(core.movement_kind, uuid, date, jsonb, text);

-- ---------------------------------------------------------------------
-- Record stock at one location, or move it to another.
-- p_lines: [{"product_id": "...", "qty": 120}, ...]
-- p_to_location_id: only for a transfer or return.
-- ---------------------------------------------------------------------
create function core.record_stock(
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

revoke all on function core.record_stock(core.movement_kind, uuid, date, jsonb, text, uuid) from public, anon;
grant execute on function core.record_stock(core.movement_kind, uuid, date, jsonb, text, uuid) to authenticated, service_role;

-- History shows the other side of a transfer or return. Locations are
-- readable by all staff, so the name shows even when that side's line isn't.
create or replace view core.v_stock_history with (security_invoker = true) as
select sl.id, m.id as movement_id, m.ref_no, m.kind, sl.occurred_on, m.note,
       sl.location_id, l.name as location_name,
       sl.product_id, p.name as product_name, p.unit,
       sl.qty, sl.created_at,
       s.full_name as recorded_by,
       o.name as other_location_name
from core.stock_movement_lines sl
join core.stock_movements m on m.id = sl.movement_id
join core.inventory_locations l on l.id = sl.location_id
join core.products p on p.id = sl.product_id
left join hr.v_staff_names s on s.id = m.created_by
left join core.inventory_locations o
  on o.id = case when sl.location_id = m.from_location_id then m.to_location_id else m.from_location_id end;
