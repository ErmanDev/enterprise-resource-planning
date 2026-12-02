# Panoy Balutan IBMS

Integrated Business Management System for Panoy Balutan.

| Folder | What it is | Stack |
|---|---|---|
| [`server/`](server/) | Database schema, access rules (RLS), seed data, later the scheduled jobs | Supabase (Postgres) |
| [`desktop/`](desktop/) | Office app for CEO, COO, HR, Finance, managers | Tauri 2 (Rust) + React + TypeScript |
| [`mobile/`](mobile/) | Field app for vendors, drivers, branch staff | React Native (Expo) + TypeScript |

## Current focus: CEO + HR

1. Employee records, roles and branch-scoped role assignments
2. Employee account approval (pending → active → suspended → deactivated)
3. Restricted HR data (government IDs, pay) with view logging (RA 10173)
4. Audit log of every change

## Ground rules

- **Never hard-code branches, roles or products** — they are rows in the database.
- **Never delete transactions or employees** — deactivate or reverse instead.
- **Index for millions of rows** — every FK and every filtered column gets an index.
- **Access rules live in the database** (Row Level Security), not only in the apps.

## Getting started

See each folder's README.
