-- =====================================================================
-- Equipment reports (sprint plan M16, Sprint 26): any employee reports
-- damaged, missing, defective or insufficient equipment or supplies, and
-- can ask for a repair, a replacement or more supplies.
--
-- The report goes to whoever manages equipment at that branch. A
-- replacement needs the CEO's or COO's approval (asset.approve); a repair
-- or more supplies can be handled by the branch directly. Resolving a report
-- records what was done (and what it cost) and the item's new condition:
-- the reports on an item are its maintenance history.
-- =====================================================================

create sequence core.equipment_report_ref_seq;

create table core.equipment_reports (
  id              uuid primary key default gen_random_uuid(),
  ref_no          text not null unique default core.format_ref('EQR', nextval('core.equipment_report_ref_seq')),
  kind            text not null check (kind in ('damaged', 'missing', 'defective', 'insufficient')),
  request         text not null default 'none' check (request in ('none', 'repair', 'replacement', 'supplies')),
  equipment_id    uuid references core.equipment (id),
  supply_id       uuid references core.supplies (id),
  branch_id       uuid references core.branches (id),   -- null = head office
  description     text not null check (btrim(description) <> ''),
  status          text not null default 'open' check (status in ('open', 'approved', 'rejected', 'resolved')),
  reported_by     uuid not null references hr.employees (id),
  reported_at     timestamptz not null default clock_timestamp(),
  decided_by      uuid references hr.employees (id),
  decided_at      timestamptz,
  decision_note   text,
  resolved_by     uuid references hr.employees (id),
  resolved_at     timestamptz,
  resolution_note text,
  resolution_cost numeric(12, 2) check (resolution_cost >= 0),
  check (equipment_id is null or supply_id is null)
);
create index equipment_reports_branch_idx    on core.equipment_reports (branch_id, status, reported_at desc);
create index equipment_reports_open_idx      on core.equipment_reports (reported_at desc) where status in ('open', 'approved');
create index equipment_reports_equipment_idx on core.equipment_reports (equipment_id, reported_at desc);
create index equipment_reports_supply_idx    on core.equipment_reports (supply_id);
create index equipment_reports_reporter_idx  on core.equipment_reports (reported_by, reported_at desc);
create index equipment_reports_decided_idx   on core.equipment_reports (decided_by);
create index equipment_reports_resolved_idx  on core.equipment_reports (resolved_by);
create trigger equipment_reports_audit after insert or update or delete on core.equipment_reports for each row execute function audit.log_change();

insert into hr.permissions (code, description) values ('asset.approve', 'Approve equipment replacements');
insert into hr.role_permissions (role_id, permission_code)
select r.id, 'asset.approve' from hr.roles r where r.code in ('ceo', 'coo');

alter table core.equipment_reports enable row level security;
create policy equipment_reports_read on core.equipment_reports for select to authenticated
  using (reported_by = hr.current_employee_id() or core.can_see_assets(branch_id) or hr.has_permission('asset.approve'));
revoke all on core.equipment_reports from anon, authenticated;
grant select on core.equipment_reports to authenticated;
grant all on core.equipment_reports to service_role;
grant usage on sequence core.equipment_report_ref_seq to service_role;

-- ---------------------------------------------------------------------
-- What this employee can report on: equipment and supplies at their
-- branch (head office staff: head office), plus anything they are
-- responsible for. A short list, so no paging.
-- ---------------------------------------------------------------------
create function core.my_report_items()
returns table (item text, id uuid, label text, branch_name text)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select e.id, e.branch_id from hr.employees e where e.id = hr.current_employee_id())
  select 'equipment', q.id, q.name || ' (' || q.ref_no || ')', coalesce(b.name, 'Head office')
  from core.equipment q cross join me
  left join core.branches b on b.id = q.branch_id
  where q.status = 'in_use' and (q.branch_id is not distinct from me.branch_id or q.responsible_id = me.id)
  union all
  select 'supply', s.id, s.name, coalesce(b.name, 'Head office')
  from core.supplies s cross join me
  left join core.branches b on b.id = s.branch_id
  where s.is_active and s.branch_id is not distinct from me.branch_id
  order by 1, 3
$$;

-- ---------------------------------------------------------------------
-- Report a problem. Damaged or defective equipment is marked "needs
-- repair" (if it was good or fair); missing equipment is marked missing.
-- ---------------------------------------------------------------------
create function core.report_equipment_problem(p_kind text, p_request text, p_equipment_id uuid, p_supply_id uuid, p_description text)
returns core.equipment_reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me     uuid := hr.current_employee_id();
  v_home   uuid;
  v_branch uuid;
  v_eq     core.equipment;
  v_row    core.equipment_reports;
begin
  if v_me is null then
    raise exception 'Only staff can report equipment problems' using errcode = '42501';
  end if;
  select branch_id into v_home from hr.employees where id = v_me;
  if p_equipment_id is not null then
    select * into v_eq from core.equipment where id = p_equipment_id and status = 'in_use' for update;
    if not found then
      raise exception 'Equipment not found';
    end if;
    if v_eq.branch_id is distinct from v_home and v_eq.responsible_id is distinct from v_me and not core.can_see_assets(v_eq.branch_id) then
      raise exception 'You can report equipment at your own branch only' using errcode = '42501';
    end if;
    v_branch := v_eq.branch_id;
  elsif p_supply_id is not null then
    select branch_id into v_branch from core.supplies where id = p_supply_id and is_active;
    if not found then
      raise exception 'Supply not found';
    end if;
    if v_branch is distinct from v_home and not core.can_see_assets(v_branch) then
      raise exception 'You can report supplies at your own branch only' using errcode = '42501';
    end if;
  else
    v_branch := v_home;
  end if;
  if nullif(btrim(p_description), '') is null then
    raise exception 'Say what is wrong';
  end if;
  if p_request = 'supplies' and p_equipment_id is not null then
    raise exception 'Ask for supplies on a supply, or with no item picked';
  end if;
  if p_request in ('repair', 'replacement') and p_supply_id is not null then
    raise exception 'Supplies are not repaired or replaced; ask for more supplies';
  end if;

  insert into core.equipment_reports (kind, request, equipment_id, supply_id, branch_id, description, reported_by)
  values (p_kind, coalesce(p_request, 'none'), p_equipment_id, p_supply_id, v_branch, btrim(p_description), v_me)
  returning * into v_row;

  if v_eq.id is not null then
    if p_kind = 'missing' then
      update core.equipment set condition = 'missing' where id = v_eq.id;
    elsif p_kind in ('damaged', 'defective') and v_eq.condition in ('good', 'fair') then
      update core.equipment set condition = 'needs_repair' where id = v_eq.id;
    end if;
  end if;
  return v_row;
end;
$$;

-- CEO or COO: approve or turn down a replacement (turning down says why).
create function core.decide_equipment_request(p_id uuid, p_approve boolean, p_note text default null)
returns core.equipment_reports
language plpgsql
security definer
set search_path = ''
as $$
declare v_row core.equipment_reports;
begin
  select * into v_row from core.equipment_reports where id = p_id for update;
  if not found then
    raise exception 'Report not found';
  end if;
  if hr.current_employee_id() is null or not hr.has_permission('asset.approve') then
    raise exception 'Only the CEO or COO decides equipment requests' using errcode = '42501';
  end if;
  if v_row.status <> 'open' or v_row.request <> 'replacement' then
    raise exception '% has no replacement waiting for a decision (repairs and supplies are handled by the branch)', v_row.ref_no;
  end if;
  if not p_approve and nullif(btrim(p_note), '') is null then
    raise exception 'Say why the request is turned down';
  end if;
  update core.equipment_reports
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = hr.current_employee_id(), decided_at = clock_timestamp(), decision_note = nullif(btrim(p_note), '')
  where id = p_id returning * into v_row;
  return v_row;
end;
$$;

-- Whoever manages equipment at the branch: record what was done. A
-- replacement must be approved first. The equipment gets its new condition.
create function core.resolve_equipment_report(p_id uuid, p_note text, p_condition text default null, p_cost numeric default null)
returns core.equipment_reports
language plpgsql
security definer
set search_path = ''
as $$
declare v_row core.equipment_reports;
begin
  select * into v_row from core.equipment_reports where id = p_id for update;
  if not found then
    raise exception 'Report not found';
  end if;
  if hr.current_employee_id() is null or not hr.has_permission('asset.manage', v_row.branch_id) then
    raise exception 'You are not allowed to resolve reports here' using errcode = '42501';
  end if;
  if v_row.status not in ('open', 'approved') then
    raise exception '% is already %', v_row.ref_no, v_row.status;
  end if;
  if v_row.request = 'replacement' and v_row.status = 'open' then
    raise exception 'A replacement needs the CEO''s or COO''s approval first';
  end if;
  if nullif(btrim(p_note), '') is null then
    raise exception 'Say what was done';
  end if;
  if p_cost is not null and p_cost < 0 then
    raise exception 'The cost can''t be negative';
  end if;
  update core.equipment_reports
  set status = 'resolved', resolved_by = hr.current_employee_id(), resolved_at = clock_timestamp(),
      resolution_note = btrim(p_note), resolution_cost = p_cost
  where id = p_id returning * into v_row;
  if v_row.equipment_id is not null and p_condition is not null then
    update core.equipment set condition = p_condition where id = v_row.equipment_id and status = 'in_use';
  end if;
  return v_row;
end;
$$;

-- Runs with its owner's rights so a reporter (a vendor, say) sees the name of
-- the item they reported; the where clause applies the same rule as the
-- table's read policy.
create view core.v_equipment_reports as
select r.id, r.ref_no, r.kind, r.request, r.status, r.description,
       r.equipment_id, q.ref_no as equipment_ref, q.name as equipment_name, q.condition as equipment_condition,
       r.supply_id, s.name as supply_name,
       r.branch_id, coalesce(b.name, 'Head office') as branch_name,
       r.reported_by, rp.full_name as reported_by_name, r.reported_at,
       dc.full_name as decided_by_name, r.decided_at, r.decision_note,
       rs.full_name as resolved_by_name, r.resolved_at, r.resolution_note, r.resolution_cost,
       r.reported_by = hr.current_employee_id() as is_mine,
       r.status = 'open' and r.request = 'replacement' and hr.has_permission('asset.approve') as can_decide,
       r.status in ('open', 'approved') and not (r.request = 'replacement' and r.status = 'open')
         and hr.has_permission('asset.manage', r.branch_id) as can_resolve
from core.equipment_reports r
left join core.equipment q on q.id = r.equipment_id
left join core.supplies s on s.id = r.supply_id
left join core.branches b on b.id = r.branch_id
left join hr.v_staff_names rp on rp.id = r.reported_by
left join hr.v_staff_names dc on dc.id = r.decided_by
left join hr.v_staff_names rs on rs.id = r.resolved_by
where r.reported_by = hr.current_employee_id() or core.can_see_assets(r.branch_id) or hr.has_permission('asset.approve');

revoke all on core.v_equipment_reports from anon, authenticated;
grant select on core.v_equipment_reports to authenticated;
grant all on core.v_equipment_reports to service_role;

revoke all on function core.my_report_items(), core.report_equipment_problem(text, text, uuid, uuid, text),
  core.decide_equipment_request(uuid, boolean, text), core.resolve_equipment_report(uuid, text, text, numeric) from public, anon;
grant execute on function core.my_report_items(), core.report_equipment_problem(text, text, uuid, uuid, text),
  core.decide_equipment_request(uuid, boolean, text), core.resolve_equipment_report(uuid, text, text, numeric) to authenticated, service_role;
