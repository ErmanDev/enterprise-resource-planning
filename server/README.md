# IBMS Server

Supabase project: Postgres schema, access rules (RLS), seed data.
Later: scheduled jobs on the VPS (nightly snapshots, summaries, backups).

## Layout

```
supabase/
  config.jsonc                 exposes the core and hr schemas to the API
  migrations/
    ..._core_hr_foundation.sql business units, branches, departments, employees,
                               roles, approval workflow, restricted HR data, audit
    ..._hr_reference_data.sql  18 roles and their default permissions
  seed.sql                     local dev data: PB business unit, 3 branches, departments
tests/
  hr_workflow_smoke.sql        end-to-end HR/approval checks (rolled back)
```

## Key concepts

| Concept | Where |
|---|---|
| Employees start **pending**; only an approver can activate them | `hr.decide_request()` |
| Role assignments are **scoped to a branch** (null = company-wide) | `hr.employee_roles` |
| Permission checks used by RLS | `hr.has_permission()`, `hr.permitted_branch_ids()` |
| Restricted HR data: no direct table access, **every read logged** | `hr.get_employee_sensitive()`, `audit.sensitive_access_log` |
| Every change recorded (sensitive values redacted) | `audit.activity_log` |
| Readable IDs: EMP-0001, BR-0001, REQ-0001, DOC-0001 | `core.next_ref()` |

## Local development

Requires Docker Desktop running.

```powershell
npx supabase start          # local Postgres + Auth + API
npx supabase db reset       # re-applies migrations + seed.sql
```

Create the first CEO (SQL editor, after creating the CEO's login in Auth):

```sql
select hr.bootstrap_ceo('<auth user id>', 'First', 'Last', '09XXXXXXXXX');
```

Run the smoke test:

```powershell
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f tests/hr_workflow_smoke.sql
```

## Rules for new migrations

- Index every foreign key and every column used to filter, join or sort.
- New tables in `core`/`hr`/`audit` need explicit grants (column-level for workflow-controlled columns) and RLS policies.
- Never grant DELETE on transactional tables; use reversals or `is_active`.
