# IBMS Desktop

Office app for the CEO, COO, HR, Finance and managers.
Tauri 2 (Rust shell) + React + TypeScript + Vite.

## First features (CEO + HR)

- Sign in
- CEO home: pending approvals, headcount by branch, expiring documents
- Employees: list, profile, register (starts as pending)
- Approvals: approve / reject account, role, transfer, suspension, deactivation requests
- Restricted HR tab (purpose required, every view logged)

## Roles, allocation and dispatch

- Someone with several roles picks one after signing in and switches under **Working as** in the sidebar
- Logistics: dispatches (wholesale, retail, branch, vendor), release, confirm, reject, cancel; daily and monthly report
- Vendors & kiosks: allocate balut and penoy to a vendor; history; accountability per vendor
- Branch operations: the same accountability per branch
- Audit trail: who did what, in which role, when, with the old and new values

## Run

```powershell
pnpm install
copy .env.example .env.local   # then fill in the Supabase URL and anon key
pnpm tauri dev
```

Requires Rust (stable) and the Tauri prerequisites for Windows (WebView2, MSVC build tools).
