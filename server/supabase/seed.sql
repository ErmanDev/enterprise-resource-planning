-- =====================================================================
-- Local development seed (runs on `supabase db reset`).
-- Production: enter these through the admin screens, or run this file
-- once in the SQL editor.
-- =====================================================================

insert into core.business_units (code, name) values
  ('PB', 'Panoy Balutan');

insert into core.branches (business_unit_id, name, town, province)
select bu.id, b.name, b.town, 'Bukidnon'
from core.business_units bu
cross join (values
  ('Valencia',   'Valencia City'),
  ('Kalilangan', 'Kalilangan'),
  ('Kibawe',     'Kibawe')
) as b (name, town)
where bu.code = 'PB';

insert into core.departments (business_unit_id, code, name)
select bu.id, d.code, d.name
from core.business_units bu
cross join (values
  ('EXEC',  'Executive'),
  ('HR',    'Human Resources and Administration'),
  ('PROD',  'Production and Incubation'),
  ('PROC',  'Procurement'),
  ('WH',    'Warehouse'),
  ('VEND',  'Vendors and Kiosks'),
  ('FIN',   'Finance'),
  ('LOG',   'Logistics and Delivery')
) as d (code, name)
where bu.code = 'PB';
