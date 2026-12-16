# IBMS Server

Supabase project: Postgres schema, access rules (RLS), seed data, and one Edge Function.
There is no separate server to run: scheduled jobs and privileged actions run inside Supabase.

## Layout

```
supabase/
  config.jsonc                    exposes the core and hr schemas to the API; 8-char minimum passwords
  migrations/
    ..._core_hr_foundation.sql    business units, branches, departments, employees, roles,
                                  approval workflow, restricted HR data, audit
    ..._hr_reference_data.sql     18 roles and their default permissions
    ..._dashboard_views.sql       dashboard read models
    ..._employee_directory.sql    employee list / profile read models
    ..._request_queue.sql         approvals queue; rejecting an account closes its other requests
    ..._setup_screens.sql         branch / department / role overviews; CEO role lock
    ..._login_management.sql      hr.login.manage permission, login_target(), login audit
  functions/
    staff-login/                  creates staff logins and resets passwords (service role)
  seed.sql                        local dev data: PB business unit, 3 branches, departments
scripts/
  seed-demo.mjs                   demo staff + requests through the real workflow (local only)
  bootstrap-ceo.mjs               first login (the CEO) on a fresh hosted database
tests/
  hr_workflow_smoke.sql           HR / approval / role-lock checks (rolled back)
  products_smoke.sql              products, price history and price permissions (rolled back)
  inventory_locations_smoke.sql   stock locations, vendor rules and branch permissions (rolled back)
  suppliers_smoke.sql             supplier records and who can see or change them (rolled back)
  stock_ledger_smoke.sql          stock movements, balances that never go negative, who sees which stock (rolled back)
  stock_transfers_smoke.sql       transfers, returns and damages; each side seen only by its branch (rolled back)
  stock_counts_smoke.sql          physical counts, discrepancies, day summary per location (rolled back)
  vendors_kiosks_smoke.sql        vendor and kiosk records; vendors and attendants see only their own stock (rolled back)
  vendor_reports_smoke.sql        vendor daily report, accounted sales, resend after a dropped connection (rolled back)
  collections_smoke.sql           expected vs actual collections, short/over/settled, vendor performance (rolled back)
  settlements_smoke.sql           settling shortages and excess, vendor statements with running balance (rolled back)
  pos_smoke.sql                   counter and kiosk sales, price kept per sale, POS with daily reports and collections (rolled back)
  returns_smoke.sql               returns: resell or damaged, refunds at the sale price, net sales in collections (rolled back)
  procurement_smoke.sql           supplier prices, deliveries with broken eggs, supplier performance (rolled back)
  incubation_smoke.sql            incubators, loading eggs into batches, candling (rolled back)
  production_output_smoke.sql     harvest, recovery rate, cooking losses (rolled back)
  branch_reports_smoke.sql        branch daily reports: stock, counter sales, cash counted (rolled back)
  branch_logistics_smoke.sql      branch performance; delivery assignments and dispatch (rolled back)
  offline_sync_smoke.sql          changes saved offline: applied once, allowed functions only, offline clock in/out (rolled back)
  pilot_feedback_smoke.sql        management's pilot feedback: two-stage candling, CEO-only costs, vendor deductions, dispatch report, branch remittances, pricing (rolled back)
  roles_allocation_smoke.sql      additional requirements: one active role at a time, vendor allocation, dispatch types, reject / cancel, accountability, audit trail, limits of the technical admin (rolled back)
  id_photos_smoke.sql             employee ID photos: who can add and open them, every opening logged, National ID and government IDs hidden from branch managers (rolled back)
  live_tasks_smoke.sql            assignee and assigner are pinged about new, changed and reassigned tasks and progress (rolled back)
  void_payments_smoke.sql         voided payments stay listed but count nowhere, who may void; announcements taken down (rolled back)
  staff_login_test.mjs            staff-login Edge Function checks (local stack)
```

## Key concepts

| Concept | Where |
|---|---|
| Employees start **pending**; only an approver can activate them | `hr.decide_request()` |
| Role assignments are **scoped to a branch** (null = company-wide) | `hr.employee_roles` |
| Someone with several roles works in **one at a time**: only that role's permissions count, per sign-in. One role is used automatically; several and none chosen = no permissions | `hr.set_active_role()`, `hr.my_roles()`, `hr.active_role_id()` |
| A change saved offline is applied and recorded in the role it was made in | `core.run_once(…, p_role_id)` |
| Permission checks used by RLS | `hr.has_permission()`, `hr.permitted_branch_ids()` |
| Restricted HR data: no direct table access, **every read logged** | `hr.get_employee_sensitive()`, `audit.sensitive_access_log` |
| Every change recorded with the active role (sensitive values redacted); management reads it in the Audit trail | `audit.activity_log`, `hr.v_audit_trail` |
| Only someone who can change role assignments may create or reset the login of a person with money or approval rights, so a technical admin can't sign in as them | `hr.login_target()` |
| Readable IDs: EMP-0001, BR-0001, REQ-0001, DOC-0001 | `core.next_ref()` |
| First candling sorts every egg loaded, final candling only the balut that was left: no egg is deducted twice | `core.first_candling()`, `core.final_candling()` |
| Costs, purchase prices and profit are for the CEO only; give the role **Cost and profit viewer** to let someone else see them | `costing.view`, `profit.view`, `procurement.price` |
| Final expected remittance = sales − approved salary − approved other deductions | `core.submit_deduction()`, `core.decide_deduction()`, `core.v_collections` |
| The driver confirms the hand-over, the receiver counts the goods; only the count moves stock | `core.confirm_dropoff()`, `core.receive_delivery()` |
| Goods for a vendor, kiosk or another branch always go as a **dispatch**: released by one person, confirmed by another. A draft moves nothing; a cancelled or rejected one returns everything and stays in the history | `core.assign_delivery()`, `core.allocate_to_vendor()`, `core.dispatch_out()`, `core.cancel_delivery()`, `core.reject_delivery()` |
| Beginning + received − sold − damaged − returned = expected ending, per vendor, kiosk and branch; shortages, excess and unconfirmed goods stand out | `core.stock_accountability()` |
| A mistyped payment is **voided** with a reason (CEO, COO, finance supervisor), never edited or deleted. Any new total over `core.collections`, `core.branch_remittances` or `core.wholesale_payments` must skip rows with `voided_at` | `core.void_collection()`, `core.void_branch_remittance()`, `core.void_wholesale_payment()` |
| An announcement can be taken down by its poster or a company-wide announcer; its audience stops seeing it, the acknowledgements stay | `core.take_down_announcement()` |
| Suggested prices (cost + at least ₱4 raw, ₱7 cooked) never change the real prices | `core.pricing_inputs()` |
| The CEO role can't be stripped or switched off from the app | `hr.protect_ceo_role()` |
| New messages reach the apps at once: each member gets a ping (no text) on their own private Realtime topic | `core.ping_members()` |
| New and changed tasks, and their progress, reach the assignee and the assigner at once, with the same kind of ping | `hr.ping_task_people()` |
| Staff log in with their **EMP number**; HR hands over a one-time password | `functions/staff-login`, `hr.login_target()` |

## Staff logins

There is no email domain, so no email is ever sent. HR clicks **Create login** (or **Reset password**)
in the desktop app; the `staff-login` function:

1. checks, **as the signed-in user**, that they hold `hr.login.manage` for that employee's branch
   (`hr.login_target()`), and that the employee is active and not themselves;
2. with the service role, creates the Auth user `<emp-number>@staff.ibms.local` (or resets its
   password) with a random temporary password such as `K7QM-2XPA-9RTD`, flagged `must_change_password`;
3. links it to the employee and writes an audit entry.

The temporary password is shown to HR once, to hand over in person. The app makes the employee
choose their own password at first sign-in.

## Local development

Requires Docker Desktop running.

```powershell
npx supabase start          # local Postgres + Auth + API + Edge Functions
npx supabase db reset       # re-applies migrations + seed.sql
pnpm seed:demo              # one login per role -> demo-credentials.md (git-ignored)
```

Tests:

```powershell
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/hr_workflow_smoke.sql   # fresh DB
node tests/staff_login_test.mjs                                                                 # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/products_smoke.sql       # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/inventory_locations_smoke.sql  # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/suppliers_smoke.sql            # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/stock_ledger_smoke.sql         # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/stock_transfers_smoke.sql      # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/stock_counts_smoke.sql         # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/vendors_kiosks_smoke.sql       # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/vendor_reports_smoke.sql       # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/collections_smoke.sql          # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/settlements_smoke.sql          # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/pos_smoke.sql                  # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/returns_smoke.sql              # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/procurement_smoke.sql          # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/incubation_smoke.sql           # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/production_output_smoke.sql    # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/branch_reports_smoke.sql       # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/branch_logistics_smoke.sql     # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/logistics_receiving_smoke.sql  # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/wholesale_smoke.sql            # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/costing_smoke.sql              # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/expenses_smoke.sql             # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/profit_smoke.sql               # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/budgets_equipment_smoke.sql    # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/equipment_reports_smoke.sql     # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/messages_smoke.sql              # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/pilot_feedback_smoke.sql        # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/roles_allocation_smoke.sql      # after seed:demo
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/id_photos_smoke.sql             # after seed:demo
```

## Deploying to the cloud project

One-time setup for a new hosted project (region: Southeast Asia / Singapore). Run from `server/`.

```powershell
# SUPABASE_DB_PASSWORD must be set (it is in .env.production.local)
npx supabase link --project-ref <project-ref>
npx supabase config push --yes                          # API schemas (core, hr), auth: no public sign-up, 8-char passwords
npx supabase db push --remote --include-seed --yes      # all migrations + seed.sql (business unit, 3 branches, departments)
npx supabase functions deploy staff-login --remote=<project-ref> --yes
```

Then create the first login, the CEO. Put the project URL and the **secret** key (dashboard →
Project Settings → API keys, or `npx supabase projects api-keys --reveal`) in
`server/.env.production.local` (git-ignored, never commit):

```
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=sb_secret_...
```

```powershell
node --env-file=.env.production.local scripts/bootstrap-ceo.mjs "First" "Last" "09XXXXXXXXX"
```

It prints login ID `EMP-0001` and a one-time password; the CEO chooses their own at first sign-in.
A second run is refused (`A CEO already exists`). Everyone else goes through the app: HR registers,
the CEO approves, HR clicks **Create login**.

Never run `seed:demo` against the hosted project (it refuses non-local URLs anyway).

Later schema changes: `npx supabase db push --remote --yes` (and `functions deploy` if the function changed).
Without `--remote`, `db push` targets the local stack.

### Pointing the apps at it

The apps only ever get the project URL and the **publishable** key (safe to ship inside an app).

- **Desktop:** `desktop/.env.production.local` with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`,
  then `pnpm tauri build` in `desktop/`.
- **Phone (Android APK):** the `preview` profile in `mobile/eas.json` holds `EXPO_PUBLIC_SUPABASE_URL`
  and `EXPO_PUBLIC_SUPABASE_ANON_KEY`. In `mobile/`: `npx eas-cli@latest login` (once), then
  `npx eas-cli@latest build -p android --profile preview`. EAS prints a link to download the `.apk`.

## Rules for new migrations

- Index every foreign key and every column used to filter, join or sort.
- New tables in `core`/`hr`/`audit` need explicit grants (column-level for workflow-controlled columns) and RLS policies.
- Never grant DELETE on transactional tables; use reversals or `is_active`.
- A trigger that checks **who is calling** must be `SECURITY INVOKER`: under `SECURITY DEFINER`,
  `current_user` is the owner and the check lets everyone through.
