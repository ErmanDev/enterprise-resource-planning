# IBMS Mobile

Field app for vendors, drivers and branch staff. React Native (Expo) + TypeScript.

## First features (CEO + HR)

- Sign in
- CEO on the go: approve / reject pending HR requests
- Employee self-service: my profile, my documents and their expiry, who viewed my restricted data

Vendor reporting, stock and remittance screens come in the next phase.

## Run

```powershell
pnpm install
copy .env.example .env.local   # then fill in the Supabase URL and anon key
npx expo start
```

Add packages with `npx expo install <package>` so versions match the Expo SDK.
See `AGENTS.md` for Expo-specific notes.
