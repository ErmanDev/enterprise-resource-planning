// staff-login: create a login for an employee, or reset their password.
//
// POST { action: "create" | "reset", employee_id: "<uuid>" }
//   with the caller's own access token in Authorization.
//
// The caller's permission is checked by hr.login_target() running AS THE
// CALLER, so the database decides (hr.login.manage, branch-scoped). Only
// after that does this function use the service role to touch Auth.
//
// Login ID = the employee's EMP number. Under the hood the Auth address is
// <emp-number>@staff.ibms.local: no email is ever sent (there is no domain).
// The temporary password is returned once, to be handed over in person; the
// employee must choose their own password at first sign-in.

import { createClient } from "npm:@supabase/supabase-js@2";

const LOGIN_DOMAIN = "staff.ibms.local";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

/** 12 characters in 3 groups, no look-alikes (0/O, 1/I/L): e.g. K7QM-2XPA-9RTD. */
function temporaryPassword(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]);
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8, 12)].map((g) => g.join("")).join("-");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  let action: unknown, employeeId: unknown;
  try {
    ({ action, employee_id: employeeId } = await req.json());
  } catch {
    return json({ error: "Body must be JSON" }, 400);
  }
  if ((action !== "create" && action !== "reset") || typeof employeeId !== "string") {
    return json({ error: 'Send { action: "create" | "reset", employee_id }' }, 400);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Not signed in" }, 401);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const noSession = { persistSession: false, autoRefreshToken: false };

  // 1. As the caller: may they manage this employee's login?
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } }, auth: noSession });
  const check = await caller.schema("hr").rpc("login_target", { p_employee_id: employeeId });
  if (check.error) return json({ error: check.error.message }, 403);
  const target = (check.data as {
    employee_id: string;
    ref_no: string;
    full_name: string;
    auth_user_id: string | null;
    actor_employee_id: string;
  }[])[0];

  // 2. With the service role: act on Auth.
  const admin = createClient(url, serviceKey, { auth: noSession });
  const password = temporaryPassword();
  let loginId = target.ref_no;

  if (action === "create") {
    if (target.auth_user_id) return json({ error: "This employee already has a login. Use Reset password instead." }, 409);
    const created = await admin.auth.admin.createUser({
      email: `${target.ref_no.toLowerCase()}@${LOGIN_DOMAIN}`,
      password,
      email_confirm: true,
      user_metadata: { must_change_password: true },
      app_metadata: { employee_id: target.employee_id },
    });
    if (created.error) return json({ error: created.error.message }, 400);
    const linked = await admin.schema("hr").rpc("link_auth_user", {
      p_employee_id: target.employee_id,
      p_auth_user_id: created.data.user.id,
    });
    if (linked.error) {
      await admin.auth.admin.deleteUser(created.data.user.id); // undo: never leave an orphan login
      return json({ error: linked.error.message }, 400);
    }
  } else {
    if (!target.auth_user_id) return json({ error: "This employee has no login yet. Use Create login instead." }, 409);
    const updated = await admin.auth.admin.updateUserById(target.auth_user_id, {
      password,
      user_metadata: { must_change_password: true },
    });
    if (updated.error) return json({ error: updated.error.message }, 400);
    // Logins made before this feature (e.g. an email address) keep that ID.
    const email = updated.data.user.email ?? "";
    if (!email.endsWith(`@${LOGIN_DOMAIN}`)) loginId = email;
  }

  await admin.schema("hr").rpc("record_login_event", {
    p_employee_id: target.employee_id,
    p_actor: target.actor_employee_id,
    p_event: action === "create" ? "created" : "password_reset",
  });

  return json({ login_id: loginId, temporary_password: password, employee_name: target.full_name });
});
