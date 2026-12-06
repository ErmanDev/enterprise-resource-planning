-- =====================================================================
-- Equipment and supplies (sprint plan M16, Sprint 25): the equipment
-- registry and consumable supplies.
--
-- Equipment is either a durable asset (tables, chairs, ice boxes) or
-- repairable equipment (incubators, scales, phones). Each item has its
-- branch (or head office), the employee responsible, ownership, condition,
-- serial number, acquisition date and cost, and replacement cost. An item
-- is never deleted: it is disposed of with a reason.
--
-- Supplies (egg trays, packaging, cleaning supplies) are kept per branch
-- with a small ledger of what came in, what was used and counts. One at or
-- below its reorder level is low.
--
-- asset.view sees, asset.manage registers and updates; both can be held
-- for a branch (a branch manager looks after their branch).
-- =====================================================================

create sequence core.equipment_ref_seq;

create table core.equipment (
  id               uuid primary key default gen_random_uuid(),
  ref_no           text not null unique default core.format_ref('EQP', nextval('core.equipment_ref_seq')),
  name             text not null check (btrim(name) <> ''),
  type             text,                 -- e.g. Incubator, Weighing scale, Ice box
  asset_class      text not null check (asset_class in ('durable', 'repairable')),
  branch_id        uuid references core.branches (id),          -- null = head office
  responsible_id   uuid references hr.employees (id),
  ownership        text not null default 'company' check (ownership in ('company', 'leased', 'borrowed')),
  condition        text not null default 'good' check (condition in ('good', 'fair', 'needs_repair', 'broken', 'missing')),
  serial_no        text,
  acquired_on      date,
  purchase_cost    numeric(12, 2) check (purchase_cost >= 0),
  replacement_cost numeric(12, 2) check (replacement_cost >= 0),
  note             text,
  status           text not null default 'in_use' check (status in ('in_use', 'disposed')),
  disposed_on      date,
  disposal_note    text,
  created_at       timestamptz not null default clock_timestamp()
);
create index equipment_branch_idx      on core.equipment (branch_id, status, name);
create index equipment_responsible_idx on core.equipment (responsible_id);
create index equipment_condition_idx   on core.equipment (condition) where status = 'in_use';
create trigger equipment_audit after insert or update or delete on core.equipment for each row execute function audit.log_change();

create table core.supplies (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (btrim(name) <> ''),
  unit          text not null default 'pcs' check (btrim(unit) <> ''),
  branch_id     uuid references core.branches (id),   -- null = head office
  reorder_level integer not null default 0 check (reorder_level >= 0),
  is_active     boolean not null default true,
  created_at    timestamptz not null default clock_timestamp()
);
create unique index supplies_name_key on core.supplies (lower(btrim(name)), coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
create trigger supplies_audit after insert or update or delete on core.supplies for each row execute function audit.log_change();

create table core.supply_movements (
  id          bigint generated always as identity primary key,
  supply_id   uuid not null references core.supplies (id),
  kind        text not null check (kind in ('received', 'used', 'count')),
  qty         integer not null check (qty <> 0),       -- signed: + in, − out
  occurred_on date not null,
  note        text,
  created_by  uuid not null references hr.employees (id),
  created_at  timestamptz not null default clock_timestamp()
);
create index supply_movements_supply_idx on core.supply_movements (supply_id, occurred_on desc);
create index supply_movements_created_by_idx on core.supply_movements (created_by);
create trigger supply_movements_audit after insert or update or delete on core.supply_movements for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('asset.view', 'See equipment and supplies'),
  ('asset.manage', 'Register and update equipment and supplies');
insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'asset.view'), ('ceo', 'asset.manage'),
  ('coo', 'asset.view'), ('coo', 'asset.manage'),
  ('warehouse_supervisor', 'asset.view'), ('warehouse_supervisor', 'asset.manage'),
  ('production_supervisor', 'asset.view'), ('production_supervisor', 'asset.manage'),
  ('branch_manager', 'asset.view'), ('branch_manager', 'asset.manage'),
  ('finance_supervisor', 'asset.view'),
  ('finance_staff', 'asset.view')
) as p (role_code, code) on p.role_code = r.code;

create function core.can_see_assets(p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select hr.has_permission('asset.view', p_branch_id) or hr.has_permission('asset.manage', p_branch_id) $$;

alter table core.equipment enable row level security;
create policy equipment_read on core.equipment for select to authenticated using (core.can_see_assets(branch_id));
create policy equipment_add on core.equipment for insert to authenticated
  with check (hr.has_permission('asset.manage', branch_id) and status = 'in_use');
create policy equipment_edit on core.equipment for update to authenticated
  using (hr.has_permission('asset.manage', branch_id) and status = 'in_use')
  with check (hr.has_permission('asset.manage', branch_id) and status = 'in_use');
revoke all on core.equipment from anon, authenticated;
grant select on core.equipment to authenticated;
grant insert (name, type, asset_class, branch_id, responsible_id, ownership, condition, serial_no, acquired_on, purchase_cost, replacement_cost, note)
  on core.equipment to authenticated;
grant update (name, type, asset_class, branch_id, responsible_id, ownership, condition, serial_no, acquired_on, purchase_cost, replacement_cost, note)
  on core.equipment to authenticated;
grant all on core.equipment to service_role;
grant usage on sequence core.equipment_ref_seq to authenticated, service_role;

alter table core.supplies enable row level security;
create policy supplies_read on core.supplies for select to authenticated using (core.can_see_assets(branch_id));
create policy supplies_add on core.supplies for insert to authenticated with check (hr.has_permission('asset.manage', branch_id));
create policy supplies_edit on core.supplies for update to authenticated
  using (hr.has_permission('asset.manage', branch_id)) with check (hr.has_permission('asset.manage', branch_id));
revoke all on core.supplies from anon, authenticated;
grant select on core.supplies to authenticated;
grant insert (name, unit, branch_id, reorder_level) on core.supplies to authenticated;
grant update (name, unit, reorder_level, is_active) on core.supplies to authenticated;
grant all on core.supplies to service_role;

alter table core.supply_movements enable row level security;
create policy supply_movements_read on core.supply_movements for select to authenticated
  using (exists (select 1 from core.supplies s where s.id = supply_id));
revoke all on core.supply_movements from anon, authenticated;
grant select on core.supply_movements to authenticated;
grant all on core.supply_movements to service_role;

-- ---------------------------------------------------------------------
-- Dispose of an item: kept on record with the reason.
-- ---------------------------------------------------------------------
create function core.dispose_equipment(p_id uuid, p_note text)
returns core.equipment
language plpgsql
security definer
set search_path = ''
as $$
declare v_row core.equipment;
begin
  select * into v_row from core.equipment where id = p_id for update;
  if not found then
    raise exception 'Equipment not found';
  end if;
  if hr.current_employee_id() is null or not hr.has_permission('asset.manage', v_row.branch_id) then
    raise exception 'You are not allowed to dispose of %', v_row.name using errcode = '42501';
  end if;
  if v_row.status = 'disposed' then
    raise exception '% was already disposed of', v_row.ref_no;
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'Say why and how it was disposed of';
  end if;
  update core.equipment set status = 'disposed', disposed_on = (core.manila_now())::date, disposal_note = btrim(p_note)
  where id = p_id returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Supplies: received (+), used (−, not below zero), or a count (sets on hand).
-- ---------------------------------------------------------------------
create function core.record_supply(p_supply_id uuid, p_kind text, p_qty integer, p_note text default null)
returns integer   -- new on hand
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me    uuid := hr.current_employee_id();
  v_sup   core.supplies;
  v_have  integer;
  v_delta integer;
begin
  select * into v_sup from core.supplies where id = p_supply_id for update;
  if not found or not v_sup.is_active then
    raise exception 'Supply not found or not in use';
  end if;
  if v_me is null or not hr.has_permission('asset.manage', v_sup.branch_id) then
    raise exception 'You are not allowed to record supplies here' using errcode = '42501';
  end if;
  select coalesce(sum(qty), 0) into v_have from core.supply_movements where supply_id = p_supply_id;
  if p_kind = 'received' and coalesce(p_qty, 0) > 0 then
    v_delta := p_qty;
  elsif p_kind = 'used' and coalesce(p_qty, 0) > 0 then
    if p_qty > v_have then
      raise exception 'Only % % of % on hand', v_have, v_sup.unit, v_sup.name;
    end if;
    v_delta := -p_qty;
  elsif p_kind = 'count' and coalesce(p_qty, -1) >= 0 then
    v_delta := p_qty - v_have;
    if v_delta = 0 then
      return v_have;   -- the count matches: nothing to record
    end if;
  else
    raise exception 'Enter a quantity: received or used more than zero, a count of zero or more';
  end if;
  insert into core.supply_movements (supply_id, kind, qty, occurred_on, note, created_by)
  values (p_supply_id, p_kind, v_delta, (core.manila_now())::date, nullif(btrim(p_note), ''), v_me);
  return v_have + v_delta;
end;
$$;

-- ---------------------------------------------------------------------
-- Views
-- ---------------------------------------------------------------------
create view core.v_equipment with (security_invoker = true) as
select e.id, e.ref_no, e.name, e.type, e.asset_class, e.branch_id, coalesce(b.name, 'Head office') as branch_name,
       e.responsible_id, r.full_name as responsible_name, e.ownership, e.condition, e.serial_no, e.acquired_on,
       e.purchase_cost, e.replacement_cost, e.note, e.status, e.disposed_on, e.disposal_note,
       hr.has_permission('asset.manage', e.branch_id) and e.status = 'in_use' as can_manage
from core.equipment e
left join core.branches b on b.id = e.branch_id
left join hr.v_staff_names r on r.id = e.responsible_id;

create view core.v_supplies with (security_invoker = true) as
select s.id, s.name, s.unit, s.branch_id, coalesce(b.name, 'Head office') as branch_name, s.reorder_level, s.is_active,
       coalesce(m.on_hand, 0)::integer as on_hand,
       s.is_active and coalesce(m.on_hand, 0) <= s.reorder_level as low,
       m.last_on,
       hr.has_permission('asset.manage', s.branch_id) and s.is_active as can_manage
from core.supplies s
left join core.branches b on b.id = s.branch_id
left join lateral (select sum(sm.qty) as on_hand, max(sm.occurred_on) as last_on from core.supply_movements sm where sm.supply_id = s.id) m on true;

revoke all on core.v_equipment, core.v_supplies from anon, authenticated;
grant select on core.v_equipment, core.v_supplies to authenticated;
grant all on core.v_equipment, core.v_supplies to service_role;

revoke all on function core.can_see_assets(uuid), core.dispose_equipment(uuid, text), core.record_supply(uuid, text, integer, text) from public, anon;
grant execute on function core.can_see_assets(uuid), core.dispose_equipment(uuid, text), core.record_supply(uuid, text, integer, text) to authenticated, service_role;
