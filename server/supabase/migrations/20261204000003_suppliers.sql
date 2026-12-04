-- =====================================================================
-- Suppliers (concept paper, Phase 1: "Establish ... suppliers").
--
-- The supplier record only: who they are, where, what eggs, when they
-- deliver. Purchases, payments, quality/damage and recovery performance are
-- Phase 2 records that point at a supplier and are reported per supplier.
--
-- Contact details of a supplier who is a person are personal data
-- (RA 10173), so reading suppliers needs supplier.view, not just being staff.
-- =====================================================================

create table core.suppliers (
  id                uuid primary key default gen_random_uuid(),
  ref_no            text not null unique,
  name              text not null check (btrim(name) <> ''),
  contact_person    text,
  mobile            text check (mobile ~ '^\+?[0-9]{10,13}$'),
  town              text,
  province          text,
  address           text,
  egg_source        text,     -- e.g. "Own duck farm, 2,000 layers"
  delivery_schedule text,     -- e.g. "Mon, Wed, Fri mornings"
  notes             text,
  is_active         boolean not null default true,
  created_by        uuid references hr.employees (id),
  updated_by        uuid references hr.employees (id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index suppliers_name_key       on core.suppliers (lower(btrim(name)));
create index        suppliers_created_by_idx on core.suppliers (created_by);
create index        suppliers_updated_by_idx on core.suppliers (updated_by);

create trigger suppliers_ref_no before insert on core.suppliers for each row execute function core.assign_ref_no('SUP');
create trigger suppliers_stamp  before insert or update on core.suppliers for each row execute function core.stamp();
create trigger suppliers_audit  after insert or update or delete on core.suppliers for each row execute function audit.log_change();

insert into hr.permissions (code, description) values
  ('supplier.view',   'See suppliers and their contact details'),
  ('supplier.manage', 'Add and edit suppliers, deactivate them');

insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from hr.roles r
join (values
  ('ceo', 'supplier.view'), ('ceo', 'supplier.manage'),
  ('coo', 'supplier.view'), ('coo', 'supplier.manage'),
  ('procurement_supervisor', 'supplier.view'), ('procurement_supervisor', 'supplier.manage'),
  ('egg_collector', 'supplier.view'),
  ('production_supervisor', 'supplier.view'),
  ('warehouse_supervisor', 'supplier.view'),
  ('finance_supervisor', 'supplier.view'),
  ('finance_staff', 'supplier.view')
) as p (role_code, code) on p.role_code = r.code;

-- ---------------------------------------------------------------------
-- RLS and grants. Suppliers are company-wide: only company-wide grants count.
-- ---------------------------------------------------------------------
alter table core.suppliers enable row level security;

create policy suppliers_read on core.suppliers for select to authenticated
  using ((select hr.has_permission('supplier.view')) or (select hr.has_permission('supplier.manage')));
create policy suppliers_add on core.suppliers for insert to authenticated
  with check ((select hr.has_permission('supplier.manage')));
create policy suppliers_edit on core.suppliers for update to authenticated
  using ((select hr.has_permission('supplier.manage')))
  with check ((select hr.has_permission('supplier.manage')));

revoke all on core.suppliers from anon, authenticated;
grant select on core.suppliers to authenticated;
grant insert (name, contact_person, mobile, town, province, address, egg_source, delivery_schedule, notes)
  on core.suppliers to authenticated;
grant update (name, contact_person, mobile, town, province, address, egg_source, delivery_schedule, notes, is_active)
  on core.suppliers to authenticated;
grant all on core.suppliers to service_role;
