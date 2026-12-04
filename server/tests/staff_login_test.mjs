// Tests the staff-login Edge Function against the LOCAL stack.
// Needs: `npx supabase start`, `pnpm seed:demo` (fresh). Run: node tests/staff_login_test.mjs
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const env = execSync("npx supabase status -o env", { encoding: "utf8" });
const pick = (k) => env.match(new RegExp(`${k}="([^"]+)"`))[1];
const API = pick("API_URL");
const KEY = pick("PUBLISHABLE_KEY");
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(API)) throw new Error("local stack only");
const PASSWORD = readFileSync(new URL("../demo-credentials.md", import.meta.url), "utf8").match(/Password[^`]*`([^`]+)`/)[1];
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

async function as(email) {
  const c = createClient(API, KEY, noSession);
  const r = await c.auth.signInWithPassword({ email, password: PASSWORD });
  if (r.error) throw new Error(`sign in ${email}: ${r.error.message}`);
  return c;
}

async function call(client, action, employeeId) {
  const r = await client.functions.invoke("staff-login", { body: { action, employee_id: employeeId } });
  if (r.error) {
    const body = await r.error.context?.json?.().catch(() => null);
    return { error: body?.error ?? r.error.message };
  }
  return r.data;
}

const hr = await as("hr@demo.local");
const bm = await as("valencia.manager@demo.local");
const ana = (await hr.schema("hr").from("employees").select("id, ref_no").eq("first_name", "Ana").single()).data;
const me = (await hr.schema("hr").rpc("my_profile")).data[0];

// 1. HR creates Ana's login
const created = await call(hr, "create", ana.id);
check("HR creates a login", !created.error && created.login_id === ana.ref_no, created.error ?? `login ${created.login_id}`);
check("temporary password looks like XXXX-XXXX-XXXX", /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(created.temporary_password ?? ""));

// 2. Ana signs in with her EMP number
const anaClient = createClient(API, KEY, noSession);
const signIn = await anaClient.auth.signInWithPassword({
  email: `${ana.ref_no.toLowerCase()}@staff.ibms.local`,
  password: created.temporary_password,
});
check("employee signs in with EMP number + temporary password", !signIn.error, signIn.error?.message);
check("first sign-in requires a new password", signIn.data.user?.user_metadata?.must_change_password === true);
const prof = (await anaClient.schema("hr").rpc("my_profile")).data?.[0];
check("login is linked to the employee record", prof?.ref_no === ana.ref_no);

// 3. A second create is refused
const again = await call(hr, "create", ana.id);
check("second 'create' is refused", Boolean(again.error), again.error);

// 4. HR resets the password; the old one stops working
const reset = await call(hr, "reset", ana.id);
check("HR resets the password", !reset.error && reset.temporary_password !== created.temporary_password, reset.error);
const old = await createClient(API, KEY, noSession).auth.signInWithPassword({
  email: `${ana.ref_no.toLowerCase()}@staff.ibms.local`,
  password: created.temporary_password,
});
check("old temporary password no longer works", Boolean(old.error));

// 5. Not allowed
const bmTry = await call(bm, "reset", ana.id);
check("branch manager (no permission) is refused", Boolean(bmTry.error), bmTry.error);
const selfTry = await call(hr, "reset", me.employee_id);
check("HR can't reset their own password this way", Boolean(selfTry.error), selfTry.error);
const anon = await createClient(API, KEY, noSession).functions.invoke("staff-login", { body: { action: "create", employee_id: ana.id } });
check("signed-out request is refused", Boolean(anon.error));

console.log(failures ? `\n${failures} FAILED` : "\nALL STAFF-LOGIN CHECKS PASSED");
process.exit(failures ? 1 : 0);
