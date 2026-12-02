-- =====================================================================
-- Reference data: permissions, roles, and the default role→permission map.
-- These are rows, not code: the CEO can adjust them later (hr.role.manage).
-- =====================================================================

insert into hr.permissions (code, description) values
  ('core.config.manage',     'Add or edit business units, branches and departments'),
  ('hr.role.manage',         'Create roles and change which permissions a role has'),
  ('hr.employee.view',       'View employee profiles (company-wide or for assigned branch)'),
  ('hr.employee.create',     'Register new employees (they start as pending)'),
  ('hr.employee.edit',       'Edit employee profile details'),
  ('hr.request.submit',      'Submit role, transfer, suspension and deactivation requests'),
  ('hr.request.view',        'View all HR change requests'),
  ('hr.request.approve',     'Approve or reject HR change requests'),
  ('hr.request.approve_own', 'Approve requests one submitted personally'),
  ('hr.sensitive.view',      'View restricted HR data (government IDs, pay). Every view is logged'),
  ('hr.sensitive.manage',    'Edit restricted HR data'),
  ('hr.document.view',       'View employee documents (health certificates, licenses, contracts)'),
  ('hr.document.manage',     'Upload and edit employee documents'),
  ('audit.view',             'View the activity log and sensitive-data access log'),
  ('dashboard.ceo.view',     'Open the CEO dashboard');

insert into hr.roles (code, name, tier, description) values
  ('ceo',                    'CEO',                              'executive',       'Strategic direction, approvals, full visibility'),
  ('coo',                    'COO',                              'executive',       'Daily operations; limited finance and strategy access'),
  ('hr_officer',             'HR Officer',                       'department_head', 'Employee records, documents and restricted HR data'),
  ('production_supervisor',  'Production / Incubation Supervisor','department_head','Production batches, recovery, production staff'),
  ('procurement_supervisor', 'Procurement Supervisor',           'department_head', 'Suppliers and purchasing'),
  ('warehouse_supervisor',   'Warehouse Supervisor',             'department_head', 'Warehouse stock, transfers and counts'),
  ('branch_manager',         'Branch Manager',                   'department_head', 'Runs one branch: staff, stock, sales, expenses'),
  ('head_of_vendors',        'Head of Vendors',                  'department_head', 'Vendor accountability, remittances, attendance'),
  ('finance_supervisor',     'Finance Supervisor',               'department_head', 'Expense approval, reconciliation, financial reports'),
  ('production_staff',       'Production Personnel',             'staff',           'Egg loading, candling, recovery, output records'),
  ('cooking_staff',          'Cooking Staff',                    'staff',           'Cooking records and cooking losses'),
  ('egg_collector',          'Egg Collector / Assistant',        'staff',           'Supplier deliveries, quantities, broken eggs'),
  ('warehouse_staff',        'Warehouse Staff',                  'staff',           'Stock in/out at the warehouse'),
  ('vendor',                 'Vendor',                           'staff',           'Own stock, sales, damages, remittance'),
  ('kiosk_attendant',        'Kiosk Attendant',                  'staff',           'Kiosk sales and stock'),
  ('finance_staff',          'Finance Personnel',                'staff',           'Sales consolidation, remittance verification'),
  ('delivery_driver',        'Delivery Driver',                  'staff',           'Deliveries, collections, fuel, vehicle issues'),
  ('system_admin',           'System Administrator',             'system',          'Technical setup and configuration');

-- Default permission map. Branch scoping comes from the role ASSIGNMENT
-- (hr.employee_roles.branch_id), e.g. a Branch Manager of Valencia only
-- sees Valencia employees.
insert into hr.role_permissions (role_id, permission_code)
select r.id, p.code
from (values
  -- CEO: everything
  ('ceo', 'core.config.manage'), ('ceo', 'hr.role.manage'),
  ('ceo', 'hr.employee.view'), ('ceo', 'hr.employee.create'), ('ceo', 'hr.employee.edit'),
  ('ceo', 'hr.request.submit'), ('ceo', 'hr.request.view'),
  ('ceo', 'hr.request.approve'), ('ceo', 'hr.request.approve_own'),
  ('ceo', 'hr.sensitive.view'), ('ceo', 'hr.sensitive.manage'),
  ('ceo', 'hr.document.view'), ('ceo', 'hr.document.manage'),
  ('ceo', 'audit.view'), ('ceo', 'dashboard.ceo.view'),

  -- COO: operations visibility, can raise requests, cannot approve (CEO can delegate later)
  ('coo', 'hr.employee.view'), ('coo', 'hr.request.submit'), ('coo', 'hr.request.view'),

  -- HR Officer: prepares everything, CEO approves
  ('hr_officer', 'hr.employee.view'), ('hr_officer', 'hr.employee.create'), ('hr_officer', 'hr.employee.edit'),
  ('hr_officer', 'hr.request.submit'), ('hr_officer', 'hr.request.view'),
  ('hr_officer', 'hr.sensitive.view'), ('hr_officer', 'hr.sensitive.manage'),
  ('hr_officer', 'hr.document.view'), ('hr_officer', 'hr.document.manage'),

  -- Department heads: see their people, raise requests
  ('production_supervisor',  'hr.employee.view'), ('production_supervisor',  'hr.request.submit'),
  ('procurement_supervisor', 'hr.employee.view'), ('procurement_supervisor', 'hr.request.submit'),
  ('warehouse_supervisor',   'hr.employee.view'), ('warehouse_supervisor',   'hr.request.submit'),
  ('finance_supervisor',     'hr.employee.view'), ('finance_supervisor',     'hr.request.submit'),
  ('head_of_vendors',        'hr.employee.view'), ('head_of_vendors',        'hr.request.submit'),

  -- Branch Manager: register staff for their branch, see their documents
  ('branch_manager', 'hr.employee.view'), ('branch_manager', 'hr.employee.create'),
  ('branch_manager', 'hr.request.submit'), ('branch_manager', 'hr.document.view'),

  -- System Admin: configuration only (no HR approvals, no restricted data)
  ('system_admin', 'core.config.manage'), ('system_admin', 'hr.employee.view')
) as m (role_code, permission_code)
join hr.roles r       on r.code = m.role_code
join hr.permissions p on p.code = m.permission_code;
