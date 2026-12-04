# IBMS Mobile

Field app for vendors, drivers and branch staff. React Native (Expo) + TypeScript.

## What it does now

One screen behind sign-in, for every staff member:

- Sign in with the EMP number (or email) and password; a temporary password from HR must be changed first
- **My shift**: clock in / clock out (the time comes from the server, Manila time)
- **My tasks**: open tasks assigned to me, with Start and Done
- **Waiting for your approval** (company-wide approvers, e.g. the CEO): approve, or reject with a reason; requests about yourself need another approver

Signing out, or another person signing in on the same phone, starts from empty screens.

Next: vendor stock and remittance (waiting on management's inputs).

## Run

```powershell
pnpm install
copy .env.example .env.local   # then fill in the Supabase URL and anon key
npx expo start          # or: npx expo start --web  (browser preview)
```

Tests: `node --test src/lib/time.test.mjs`

Add packages with `npx expo install <package>` so versions match the Expo SDK.
See `AGENTS.md` for Expo-specific notes.
