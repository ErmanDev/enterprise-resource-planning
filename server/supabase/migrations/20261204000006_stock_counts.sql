-- =====================================================================
-- Physical counts and balances per location (sprint plan M3, Sprint 9).
--
-- A physical count records, for every product at one location, what the
-- system expected and what was actually there. Any difference is posted as
-- a 'count' movement, so stock on hand then matches the shelf and the
-- discrepancy stays on record per location and per branch.
--
-- core.stock_day_summary gives one location's day per product: start,
-- received, moved in and out, damaged, adjusted, count corrections, end.
-- =====================================================================

alter type core.movement_kind add value 'count';

create sequence core.stock_count_ref_seq;

create table core.stock_counts (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text not null unique default core.format_ref('CNT', nextval('core.stock_count_ref_seq')),
  location_id uuid not null references core.inventory_locations (id),
  counted_on  date not null,
  note        text,
  movement_id uuid references core.stock_movements (id),   -- the correction; null when nothing was off
  created_by  uuid not null references hr.employees (id),
  created_at  timestamptz not null default clock_timestamp()
);
create index stock_counts_location_idx on core.stock_counts (location_id, created_at desc);
create index stock_counts_created_idx  on core.stock_counts (created_at desc);
create index stock_counts_movement_idx on core.stock_counts (movement_id);
create index stock_counts_created_by_idx on core.stock_counts (created_by);

create table core.stock_count_lines (
  count_id   uuid not null references core.stock_counts (id),
  product_id uuid not null references core.products (id),
  expected   integer not null,
  counted    integer not null check (counted >= 0),
  difference integer generated always as (counted - expected) stored,
  primary key (count_id, product_id)
);
create index stock_count_lines_product_idx on core.stock_count_lines (product_id);

-- One location's day (stock_day_summary) without walking every product's history.
create index stock_lines_location_day_idx on core.stock_movement_lines (location_id, occurred_on);

create trigger stock_counts_audit after insert or update or delete on core.stock_counts for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('stock.count', 'Do a physical count; differences correct stock on hand');

insert into hr.role_permissions (role_id, permission_code)
select r.id, 'stock.count'
from hr.roles r
where r.code in ('ceo', 'coo', 'warehouse_supervisor', 'branch_manager', 'warehouse_staff');

-- record_stock must not post count corrections by hand.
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
  if p_kind::text = 'count' then
    raise exception 'Count corrections come from a physical count, not from here';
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

-- ---------------------------------------------------------------------
-- Record a physical count at one location.
-- p_lines: [{"product_id": "...", "counted": 120}, ...] covering every
-- product on hand there (stock found that wasn't on record may be added).
-- ---------------------------------------------------------------------
create function core.record_count(p_location_id uuid, p_lines jsonb, p_note text default null)
returns core.stock_counts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me      uuid := hr.current_employee_id();
  v_loc     core.inventory_locations;
  v_count   core.stock_counts;
  v_mov     core.stock_movements;
  v_today   date := (core.manila_now())::date;
  v_missing text;
begin
  if v_me is null then
    raise exception 'Only active employees can count stock' using errcode = '42501';
  end if;
  select * into v_loc from core.inventory_locations where id = p_location_id;
  if not found or not v_loc.is_active then
    raise exception 'Location not found or closed' using errcode = 'P0002';
  end if;
  if not hr.has_permission('stock.count', v_loc.branch_id) then
    raise exception 'You are not allowed to count stock at %', v_loc.name using errcode = '42501';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one product';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where (x ->> 'counted') is null or (x ->> 'counted')::integer < 0
  ) then
    raise exception 'Enter what you counted for every product (0 if none)';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where not exists (select 1 from core.products p where p.id = (x ->> 'product_id')::uuid and p.is_active)
  ) then
    raise exception 'Product not found or no longer active' using errcode = 'P0002';
  end if;

  -- Hold this location's balances so nothing moves between reading and correcting.
  perform 1 from core.stock_balances where location_id = p_location_id order by product_id for update;

  select string_agg(p.name, ', ' order by p.name) into v_missing
  from core.stock_balances b
  join core.products p on p.id = b.product_id
  where b.location_id = p_location_id and b.qty > 0
    and not exists (select 1 from jsonb_array_elements(p_lines) x where (x ->> 'product_id')::uuid = b.product_id);
  if v_missing is not null then
    raise exception 'Count every product on hand. Missing: %', v_missing;
  end if;

  insert into core.stock_counts (location_id, counted_on, note, created_by)
  values (p_location_id, v_today, nullif(btrim(p_note), ''), v_me)
  returning * into v_count;

  insert into core.stock_count_lines (count_id, product_id, expected, counted)
  select v_count.id, (x ->> 'product_id')::uuid,
         coalesce((select b.qty from core.stock_balances b
                   where b.location_id = p_location_id and b.product_id = (x ->> 'product_id')::uuid), 0),
         (x ->> 'counted')::integer
  from jsonb_array_elements(p_lines) x;

  if exists (select 1 from core.stock_count_lines where count_id = v_count.id and difference <> 0) then
    insert into core.stock_movements (kind, occurred_on, note, created_by)
    values ('count', v_today, 'Physical count ' || v_count.ref_no, v_me)
    returning * into v_mov;

    insert into core.stock_movement_lines (movement_id, location_id, product_id, qty, occurred_on)
    select v_mov.id, p_location_id, product_id, difference, v_today
    from core.stock_count_lines
    where count_id = v_count.id and difference <> 0
    order by product_id;

    update core.stock_counts set movement_id = v_mov.id where id = v_count.id
    returning * into v_count;
  end if;

  return v_count;
exception
  when unique_violation then
    raise exception 'The same product is listed twice';
end;
$$;

-- ---------------------------------------------------------------------
-- One location's day, per product. End = stock on hand minus anything
-- dated after the day; start = end minus the day's changes. Runs as the
-- caller, so it only returns locations the caller may see.
-- ---------------------------------------------------------------------
create function core.stock_day_summary(p_location_id uuid, p_day date)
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
  end_qty      integer
)
language sql
stable
set search_path = ''
as $$
  with day as (
    select sl.product_id,
           sum(sl.qty) as net,
           sum(sl.qty) filter (where m.kind::text in ('opening', 'receipt')) as received,
           sum(sl.qty) filter (where m.kind::text in ('transfer', 'return') and sl.qty > 0) as moved_in,
           -sum(sl.qty) filter (where m.kind::text in ('transfer', 'return') and sl.qty < 0) as moved_out,
           -sum(sl.qty) filter (where m.kind::text = 'damage') as damaged,
           sum(sl.qty) filter (where m.kind::text = 'adjustment') as adjusted,
           sum(sl.qty) filter (where m.kind::text = 'count') as count_fix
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
           d.net, d.received, d.moved_in, d.moved_out, d.damaged, d.adjusted, d.count_fix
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
         r.end_qty
  from per_product r
  where r.end_qty <> 0 or r.net is not null or r.end_qty - coalesce(r.net, 0) <> 0
  order by r.product_name
$$;

-- ---------------------------------------------------------------------
-- Read models (security_invoker: RLS decides)
-- ---------------------------------------------------------------------
create view core.v_stock_counts with (security_invoker = true) as
select c.id, c.ref_no, c.location_id, l.name as location_name, coalesce(br.name, 'Central') as branch_name,
       c.counted_on, c.note, c.created_at, s.full_name as counted_by,
       (select count(*) from core.stock_count_lines cl where cl.count_id = c.id)::integer as products,
       (select coalesce(jsonb_agg(jsonb_build_object('product', p.name, 'expected', cl.expected,
                                                     'counted', cl.counted, 'difference', cl.difference) order by p.name), '[]')
        from core.stock_count_lines cl join core.products p on p.id = cl.product_id
        where cl.count_id = c.id and cl.difference <> 0) as discrepancies
from core.stock_counts c
join core.inventory_locations l on l.id = c.location_id
left join core.branches br on br.id = l.branch_id
left join hr.v_staff_names s on s.id = c.created_by;

alter table core.stock_counts      enable row level security;
alter table core.stock_count_lines enable row level security;

create policy stock_counts_read on core.stock_counts for select to authenticated
  using (location_id = any ((select core.permitted_location_ids('stock.view'))::uuid[]));
create policy stock_count_lines_read on core.stock_count_lines for select to authenticated
  using (exists (select 1 from core.stock_counts c where c.id = stock_count_lines.count_id));

revoke all on core.stock_counts, core.stock_count_lines, core.v_stock_counts from anon, authenticated;
grant select on core.stock_counts, core.stock_count_lines, core.v_stock_counts to authenticated;
grant all on core.stock_counts, core.stock_count_lines, core.v_stock_counts to service_role;
grant usage on sequence core.stock_count_ref_seq to service_role;

revoke all on function core.record_count(uuid, jsonb, text), core.stock_day_summary(uuid, date) from public, anon;
grant execute on function core.record_count(uuid, jsonb, text), core.stock_day_summary(uuid, date) to authenticated, service_role;
