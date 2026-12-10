// Creates the very first login on a fresh database: the CEO. Run once after deploying.
// Everyone else is then registered in the desktop app (HR registers, CEO approves, HR creates the login).
//
//   cd server
//   node --env-file=.env.production.local scripts/bootstrap-ceo.mjs "Juan" "Dela Cruz" "09170000000"
//
// .env.production.local (git-ignored) holds SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
// (Supabase dashboard → Project Settings → API keys → secret / service_role).
// Prints the login ID (EMP-0001) and a one-time password; the CEO picks their own at first sign-in.

import { createClient } from "@supabase/supabase-js";
import { randomInt } from "node:crypto";

const LOGIN_DOMAIN = "staff.ibms.local"; // same as functions/staff-login

const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see the top of this file).");

const [firstName = "Company", lastName = "CEO", mobile = "00000000000"] = process.argv.slice(2);

/** Same shape as the staff-login function's: K7QM-2XPA-9RTD, no look-alike characters. */
function temporaryPassword() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const chars = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]);
  return [0, 4, 8].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const password = temporaryPassword();

// The EMP number only exists once the employee row does, so the login starts under a
// temporary address and is renamed to <emp-number>@staff.ibms.local right after.
const created = await admin.auth.admin.createUser({
  email: `bootstrap-${Date.now()}@${LOGIN_DOMAIN}`,
  password,
  email_confirm: true,
  user_metadata: { must_change_password: true },
});
if (created.error) throw new Error(`Create login: ${created.error.message}`);
const uid = created.data.user.id;

try {
  const boot = await admin.schema("hr").rpc("bootstrap_ceo", { p_auth_user_id: uid, p_first_name: firstName, p_last_name: lastName, p_mobile: mobile });
  if (boot.error) throw new Error(`Bootstrap CEO: ${boot.error.message}`);
  const emp = boot.data;
  const renamed = await admin.auth.admin.updateUserById(uid, {
    email: `${emp.ref_no.toLowerCase()}@${LOGIN_DOMAIN}`,
    email_confirm: true,
    app_metadata: { employee_id: emp.id },
  });
  if (renamed.error) throw new Error(`Set login ID: ${renamed.error.message}`);
  console.log(`CEO ${firstName} ${lastName} created.`);
  console.log(`  Login ID:           ${emp.ref_no}`);
  console.log(`  One-time password:  ${password}`);
  console.log("Sign in on the desktop app; it will ask for a new password.");
} catch (e) {
  await admin.auth.admin.deleteUser(uid); // never leave an orphan login
  throw e;
}
