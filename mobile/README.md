# IBMS Mobile

Field app for vendors, drivers and branch staff. React Native (Expo) + TypeScript.

## What it does now

One screen behind sign-in, for every staff member:

- Sign in with the EMP number (or email) and password; a temporary password from HR must be changed first
- **Several roles**: someone with more than one role picks the one they work as, and can switch in the menu without signing out (needs internet). Only that role's cards show; what was saved offline is sent in the role it was made in
- **My shift**: clock in / clock out (the time comes from the server, Manila time)
- **My tasks**: open tasks assigned to me, with Start and Done. New ones show up by themselves while the app is open
- **Sell** (kiosk attendants): tap + / − per product, enter cash received and/or GCash, see the change, complete the sale at today's price. Works offline: products and prices are kept from the last time the phone was online, and sales wait on the phone and send by themselves (always before the day's report, so nothing is counted twice). **Return a sale** takes items back from a sale of the past week (can sell again or damaged) and refunds them at the sale's price, in cash or GCash; returns need a connection.
- **Today's report** (vendors and kiosk attendants): per product, how many are left, damaged and returned; the app works out what was sold, the accounted sales at the day's price, and how the cash and GCash compare. Works offline: the day's stock is kept from the last time the phone was online, the form is saved as it's typed, and a finished report waits on the phone and sends by itself when the connection is back.
- **Goods coming to you** (vendors and kiosk attendants): count in what the driver brings; a short count needs a reason, and the whole delivery can be rejected with a reason (it goes back to where it came from). Works offline.
- **Deductions** (vendors and kiosk attendants): salaries or other costs paid from the day's sales, with the reason. They come off the remittance once management approves them. Entering one works offline; adding a photo needs a connection.
- **My remittance** (menu, vendors and kiosk attendants): expected and paid per day, balut and penoy separately, for their own stock only.
- **My deliveries** (drivers): confirm the hand-over or report a problem, and record money picked up. Works offline.
- **Messages** (menu): conversations, groups and new messages, full screen. New ones show up by themselves while the app is open (no notifications when it is closed). Works offline: messages wait on the phone and send by themselves.
- **Waiting for your approval** (company-wide approvers, e.g. the CEO): approve, or reject with a reason; requests about yourself need another approver

The app always opens on Home, online or offline, also when it was left on another screen a moment ago. A message, concern, equipment report or rejection reason someone was still writing is kept until they go back to it (not if the phone closes the app completely).

Signing out, or another person signing in on the same phone, starts from empty screens.

Next: one-branch trial, then go-live at every branch.

## Run

```powershell
pnpm install
copy .env.example .env.local   # then fill in the Supabase URL and anon key
npx expo start          # or: npx expo start --web  (browser preview)
```

Tests: `node --test src/lib/time.test.mjs src/lib/report.test.mjs src/lib/sale.test.mjs`

Add packages with `npx expo install <package>` so versions match the Expo SDK.
See `AGENTS.md` for Expo-specific notes.
