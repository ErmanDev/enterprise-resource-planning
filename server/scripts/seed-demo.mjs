// Seeds realistic demo HR data into the LOCAL Supabase stack, using the
// real API and the real approval workflow (CEO approves, HR registers...).
//
//   cd server
//   npx supabase db reset      # start clean
//   pnpm seed:demo
//
// Logins are written to server/demo-credentials.md (git-ignored).
// Set DEMO_PASSWORD to choose the password; otherwise one is generated.

import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = join(dirname(fileURLToPath(import.meta.url)), "..");

// ---- connection (local stack; the hosted project only when asked explicitly) ----
// Hosted, for a test run on an EMPTY project (wipe it again afterwards):
//   SEED_HOSTED=yes node --env-file=.env.production.local scripts/seed-demo.mjs
const hosted = process.env.SEED_HOSTED === "yes";
let url, serviceKey, anonKey;
if (hosted) {
  url = process.env.SUPABASE_URL;
  serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  anonKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !serviceKey || !anonKey) throw new Error("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_PUBLISHABLE_KEY (.env.production.local).");
} else {
  const statusText = execSync("npx supabase status -o env", { cwd: serverDir, encoding: "utf8" });
  const env = Object.fromEntries(
    statusText
      .split(/\r?\n/)
      .map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  );
  url = env.API_URL;
  serviceKey = env.SECRET_KEY || env.SERVICE_ROLE_KEY;
  anonKey = env.PUBLISHABLE_KEY || env.ANON_KEY;
  if (!url || !serviceKey || !anonKey) throw new Error("Could not read local Supabase keys. Is `npx supabase start` running?");
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url)) throw new Error(`Refusing to seed a non-local database: ${url}`);
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, serviceKey, noSession);
const password = process.env.DEMO_PASSWORD ?? `Demo-${randomBytes(6).toString("base64url")}`;

// ---- helpers ------------------------------------------------------------
const must = (res, what) => {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
};
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

async function createLogin(email) {
  const data = must(await admin.auth.admin.createUser({ email, password, email_confirm: true }), `create login ${email}`);
  return data.user.id;
}

async function signedIn(email) {
  const c = createClient(url, anonKey, noSession);
  must(await c.auth.signInWithPassword({ email, password }), `sign in ${email}`);
  return c;
}

// ---- reference data -------------------------------------------------------
const existing = await admin.schema("hr").from("employees").select("id", { count: "exact", head: true });
if (existing.count) {
  console.error("Employees already exist. Run `npx supabase db reset` first, then seed again.");
  process.exit(1);
}

const bu = must(await admin.schema("core").from("business_units").select("id").eq("code", "PB").single(), "business unit");
const branchRows = must(await admin.schema("core").from("branches").select("id, name"), "branches");
const deptRows = must(await admin.schema("core").from("departments").select("id, code"), "departments");
const roleRows = must(await admin.schema("hr").from("roles").select("id, code"), "roles");
const branch = Object.fromEntries(branchRows.map((b) => [b.name, b.id]));
const dept = Object.fromEntries(deptRows.map((d) => [d.code, d.id]));
const role = Object.fromEntries(roleRows.map((r) => [r.code, r.id]));

// ---- workflow helpers (act as a signed-in employee) -------------------------
async function register(client, e) {
  const row = must(
    await client
      .schema("hr")
      .from("employees")
      .insert({
        business_unit_id: bu.id,
        branch_id: e.branch ? branch[e.branch] : null,
        department_id: dept[e.dept],
        first_name: e.first,
        last_name: e.last,
        mobile: e.mobile,
        email: e.email ?? null,
        position_title: e.position,
        employment_type: e.type ?? "regular",
        date_hired: e.hired ?? day(-120),
        privacy_consent_version: "2026-12",
        privacy_consent_at: new Date().toISOString(),
      })
      .select("id")
      .single(),
    `register ${e.first}`,
  );
  const req = must(
    await client
      .schema("hr")
      .from("change_requests")
      .select("id")
      .eq("employee_id", row.id)
      .eq("request_type", "new_account")
      .single(),
    `new_account request ${e.first}`,
  );
  return { id: row.id, accountRequest: req.id };
}

async function submit(client, employeeId, type, payload = {}, reason = null) {
  const r = must(
    await client.schema("hr").rpc("submit_request", {
      p_employee_id: employeeId,
      p_type: type,
      p_payload: payload,
      p_reason: reason,
    }),
    `submit ${type}`,
  );
  return r.id;
}

async function approve(client, requestId, note = null) {
  must(await client.schema("hr").rpc("decide_request", { p_request_id: requestId, p_approve: true, p_note: note }), "approve");
}

async function link(employeeId, authUserId) {
  must(await admin.schema("hr").rpc("link_auth_user", { p_employee_id: employeeId, p_auth_user_id: authUserId }), "link login");
}

// ---- 1. CEO -----------------------------------------------------------------
const logins = {
  ceo: "ceo@demo.local",
  hr: "hr@demo.local",
  bm: "valencia.manager@demo.local",
};
const ceoUid = await createLogin(logins.ceo);
must(
  await admin.schema("hr").rpc("bootstrap_ceo", {
    p_auth_user_id: ceoUid,
    p_first_name: "Juan",
    p_last_name: "Dela Cruz",
    p_mobile: "09170000001",
  }),
  "bootstrap CEO",
);
const ceo = await signedIn(logins.ceo);
console.log("✓ CEO Juan Dela Cruz");

// ---- 2. HR officer (registered + approved by CEO) ----------------------------
const hrUid = await createLogin(logins.hr);
const maria = await register(ceo, {
  first: "Maria", last: "Santos", mobile: "09170000002", email: logins.hr,
  position: "HR Officer", dept: "HR", hired: day(-400),
});
await approve(ceo, maria.accountRequest);
await approve(ceo, await submit(ceo, maria.id, "role_grant", { role_id: role.hr_officer }));
await link(maria.id, hrUid);
const hr = await signedIn(logins.hr);
console.log("✓ HR Officer Maria Santos");

// ---- 3. Valencia branch manager ----------------------------------------------
const bmUid = await createLogin(logins.bm);
const pedro = await register(hr, {
  first: "Pedro", last: "Reyes", mobile: "09170000003", email: logins.bm,
  position: "Branch Manager", dept: "VEND", branch: "Valencia", hired: day(-300),
});
const pedroRole = await submit(hr, pedro.id, "role_grant", { role_id: role.branch_manager, branch_id: branch.Valencia });
await approve(ceo, pedro.accountRequest, "Approved");
await approve(ceo, pedroRole);
await link(pedro.id, bmUid);
const bm = await signedIn(logins.bm);
console.log("✓ Branch Manager Pedro Reyes (Valencia)");

// ---- 4. Approved staff without logins yet ------------------------------------
const ana = await register(bm, {
  first: "Ana", last: "Lopez", mobile: "09170000004",
  position: "Vendor", dept: "VEND", branch: "Valencia", type: "commission_based",
});
const anaRole = await submit(bm, ana.id, "role_grant", { role_id: role.vendor, branch_id: branch.Valencia });
await approve(ceo, ana.accountRequest);
await approve(ceo, anaRole);

const dan = await register(hr, {
  first: "Dan", last: "Villanueva", mobile: "09170000005",
  position: "Delivery Driver", dept: "LOG", branch: "Valencia",
});
await approve(ceo, dan.accountRequest);
await approve(ceo, await submit(hr, dan.id, "role_grant", { role_id: role.delivery_driver, branch_id: branch.Valencia }));
console.log("✓ Vendor Ana Lopez, Driver Dan Villanueva (approved, no login yet)");

// ---- 5. Things waiting for the CEO --------------------------------------------
const ben = await register(hr, {
  first: "Ben", last: "Castillo", mobile: "09170000006",
  position: "Vendor", dept: "VEND", branch: "Kibawe", type: "commission_based", hired: day(-2),
});
await submit(hr, ben.id, "role_grant", { role_id: role.vendor, branch_id: branch.Kibawe }, "New vendor for Kibawe public market");

const carla = await register(hr, {
  first: "Carla", last: "Mendoza", mobile: "09170000007",
  position: "Kiosk Attendant", dept: "VEND", branch: "Kalilangan", type: "probationary", hired: day(-1),
});
await submit(hr, carla.id, "role_grant", { role_id: role.kiosk_attendant, branch_id: branch.Kalilangan });

const ella = await register(bm, {
  first: "Ella", last: "Garcia", mobile: "09170000008",
  position: "Vendor", dept: "VEND", branch: "Valencia", type: "commission_based", hired: day(0),
});
await submit(bm, ella.id, "role_grant", { role_id: role.vendor, branch_id: branch.Valencia }, "Replacement for the night route");

await submit(hr, dan.id, "suspension", {}, "Unreported fuel expenses under review");
console.log("✓ 3 new registrations, 3 role grants and 1 suspension waiting for approval");

// ---- 6. Documents and restricted data -----------------------------------------
must(
  await hr.schema("hr").from("employee_documents").insert([
    { employee_id: ana.id, doc_type: "health_certificate", doc_number: "HC-VAL-2026-0412", issued_on: day(-355), expires_on: day(10) },
    { employee_id: pedro.id, doc_type: "health_certificate", doc_number: "HC-VAL-2025-1180", issued_on: day(-368), expires_on: day(-3) },
    { employee_id: dan.id, doc_type: "drivers_license", doc_number: "K03-25-004512", issued_on: day(-1800), expires_on: day(25) },
  ]),
  "documents",
);
must(
  await hr.schema("hr").rpc("upsert_employee_sensitive", {
    p_employee_id: pedro.id,
    p_data: {
      birth_date: "1990-04-12", sex: "male", town: "Valencia City", province: "Bukidnon",
      emergency_contact_name: "Rosa Reyes", emergency_contact_relationship: "Spouse", emergency_contact_mobile: "09171230000",
      pay_basis: "monthly", pay_rate: 18000,
    },
  }),
  "restricted data",
);
console.log("✓ 3 documents (1 expired, 2 expiring) and restricted HR data");

// ---- 7. Decision log (recorded by the CEO through the app's permissions) ----------
// Every row names every column: in a multi-row insert a missing key becomes NULL, not the default.
const decisions = must(
  await ceo
    .schema("core")
    .from("decisions")
    .insert([
      {
        business_unit_id: bu.id, category: "pricing", status: "done", decided_on: day(-20), visibility: "leadership",
        title: "Cooked balut price to ₱22",
        decision: "Raise the retail price of cooked balut from ₱20 to ₱22 at all branches and vendors.",
        reason: "Fresh duck egg cost rose about 12% since September.",
      },
      {
        business_unit_id: bu.id, category: "branch", status: "in_progress", decided_on: day(-10), visibility: "leadership",
        title: "Open a kiosk in Maramag",
        decision: "Open one kiosk near the Maramag public market, supplied from Valencia.",
        reason: "Vendors report steady demand from Maramag buyers travelling to Valencia.",
        owner_id: pedro.id, due_on: day(45),
      },
      {
        business_unit_id: bu.id, category: "equipment", status: "open", decided_on: day(-14), visibility: "leadership",
        title: "Replace two incubators",
        decision: "Buy two replacement incubators for the production area; budget up to ₱60,000.",
        reason: "Two units fail to hold temperature, lowering the recovery rate.",
        owner_id: maria.id, due_on: day(-2),
      },
      {
        business_unit_id: bu.id, category: "policy", status: "done", decided_on: day(-5), visibility: "all_staff",
        title: "Daily remittance cut-off at 10 PM",
        decision: "All vendors remit the day's collections to their branch by 10 PM.",
        reason: "Late remittances make next-day stock planning unreliable.",
      },
    ])
    .select("id, title"),
  "decisions",
);
const maramag = decisions.find((d) => d.title.includes("Maramag"));
must(
  await bm.schema("core").rpc("add_decision_note", {
    p_decision_id: maramag.id,
    p_note: "Spoke with the market administrator; stall available from January.",
    p_status: null,
  }),
  "decision note",
);
console.log("✓ 4 decisions (1 overdue, 1 company-wide) with a progress note");

// ---- 8. Tasks (assigned through the app's permissions) --------------------------------
// Every row names every column (multi-row insert: a missing key becomes NULL).
const ceoTasks = must(
  await ceo
    .schema("hr")
    .from("tasks")
    .insert([
      { title: "Follow up Pedro's expired health certificate", details: "Remind him and file the new certificate.",
        assigned_to: maria.id, priority: "high", due_on: day(-1), decision_id: null },
      { title: "Find a stall for the Maramag kiosk", details: "Visit the market office; get the monthly rent in writing.",
        assigned_to: pedro.id, priority: "normal", due_on: day(14), decision_id: maramag.id },
      { title: "Prepare the December payroll list", details: null,
        assigned_to: maria.id, priority: "normal", due_on: day(-3), decision_id: null },
    ])
    .select("id, title"),
  "CEO tasks",
);
must(
  await bm.schema("hr").from("tasks").insert({
    title: "Return the 2 damaged ice boxes", details: "Bring them to the Valencia branch for replacement.",
    assigned_to: ana.id, priority: "high", due_on: day(2),
  }),
  "branch manager task",
);
const stallTask = ceoTasks.find((t) => t.title.includes("stall"));
const payrollTask = ceoTasks.find((t) => t.title.includes("payroll"));
must(await bm.schema("hr").rpc("update_task", { p_task_id: stallTask.id, p_note: "Market office visit set for Friday.", p_status: "in_progress" }), "task update");
must(await hr.schema("hr").rpc("update_task", { p_task_id: payrollTask.id, p_note: "Sent to Finance.", p_status: "done" }), "task done");
console.log("✓ 4 tasks (1 overdue, 1 in progress, 1 done)");

// ---- 9. Attendance (recorded by HR for the past week) -------------------------------
must(
  await ceo.schema("core").from("branches").update({ shift_start: "17:00", grace_minutes: 15 }).eq("id", branch.Valencia),
  "Valencia shift",
);
const at = (offset, hhmm) => `${day(offset)}T${hhmm}:00+08:00`;
const week = [
  [pedro.id, -6, "present", "16:50", "23:40", "Regular shift"],
  [pedro.id, -5, "late", "17:40", "23:55", "Late: supplier delivery ran over"],
  [pedro.id, -4, "present", "16:55", "23:30", "Regular shift"],
  [ana.id, -6, "present", "16:58", "23:50", "Regular shift"],
  [ana.id, -5, "absent", null, null, "Sick, texted at 3 PM"],
  [ana.id, -4, "present", "17:05", "23:45", "Regular shift"],
  [dan.id, -6, "day_off", null, null, "Weekly day off"],
  [dan.id, -5, "present", "06:00", "14:00", "Morning delivery run"],
];
for (const [emp, d, status, tin, tout, note] of week) {
  must(
    await hr.schema("hr").rpc("record_attendance", {
      p_employee_id: emp,
      p_work_date: day(d),
      p_status: status,
      p_time_in: tin ? at(d, tin) : null,
      p_time_out: tout ? at(d, tout) : null,
      p_note: note,
    }),
    "attendance",
  );
}
console.log("✓ Valencia shift 5 PM (+15 min) and 8 attendance records");

// ---- 10. Products and prices (demo amounts, set by the CEO like in the app) --------
// Manila date: set_price refuses dates before today in Manila, which can be a day ahead of UTC.
const manilaDay = (offset) => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const products = must(
  await ceo.schema("core").from("products").insert([
    { name: "Cooked balut", category: "cooked_balut", unit: "piece" },
    { name: "Penoy", category: "penoy", unit: "piece" },
    { name: "Raw balut", category: "raw_balut", unit: "piece" },
    { name: "Fresh duck egg", category: "fresh_egg", unit: "piece" },
  ]).select("id, name"),
  "products",
);
const prd = Object.fromEntries(products.map((x) => [x.name, x.id]));
const prices = [
  [prd["Cooked balut"], "retail", 20, 0, null, "Starting price"],
  [prd["Cooked balut"], "retail", 22, 0, branch.Valencia, "Valencia: higher rent at the terminal"],
  [prd["Cooked balut"], "retail", 21, 7, null, "Feed cost increase"],
  [prd["Penoy"], "retail", 18, 0, null, "Starting price"],
  [prd["Raw balut"], "retail", 15, 0, null, "Starting price"],
  [prd["Raw balut"], "wholesale", 13, 0, null, "Starting price"],
  [prd["Fresh duck egg"], "wholesale", 8.5, 0, null, "Starting price"],
];
for (const [id, channel, price, offset, branchId, note] of prices) {
  must(
    await ceo.schema("core").rpc("set_price", {
      p_product_id: id, p_channel: channel, p_price: price, p_effective_from: manilaDay(offset), p_branch_id: branchId, p_note: note,
    }),
    "price",
  );
}
console.log("✓ 4 products, 7 prices (1 Valencia price, 1 scheduled change)");

// ---- 11. Stock locations (central by the CEO, Valencia's own by its manager) -------
must(
  await ceo.schema("core").from("inventory_locations").insert([
    { name: "Main warehouse", kind: "warehouse" },
    { name: "Production area", kind: "production" },
    { name: "Cooking area", kind: "cooking" },
    { name: "Wholesale stock", kind: "wholesale" },
    { name: "Kalilangan store", kind: "branch_store", branch_id: branch.Kalilangan },
    { name: "Kibawe store", kind: "branch_store", branch_id: branch.Kibawe },
    { name: "Kalilangan public market kiosk", kind: "kiosk", branch_id: branch.Kalilangan },
  ]),
  "central locations",
);
must(
  await bm.schema("core").from("inventory_locations").insert([
    { name: "Valencia store", kind: "branch_store", branch_id: branch.Valencia },
    { name: "Ana Lopez (vendor)", kind: "vendor", branch_id: branch.Valencia, employee_id: ana.id },
  ]),
  "Valencia locations",
);
console.log("✓ 9 stock locations (1 vendor)");

// ---- 12. One login for every other role (HR registers, the CEO approves) -----------
// [role, first, last, position, department, branch (null = company-wide)]
const roleStaff = [
  ["coo", "Rosa", "Aquino", "Chief Operating Officer", "EXEC", null],
  ["system_admin", "Leo", "Bautista", "System Administrator", "EXEC", null],
  ["production_supervisor", "Nestor", "Ramos", "Production Supervisor", "PROD", null],
  ["procurement_supervisor", "Grace", "Flores", "Procurement Supervisor", "PROC", null],
  ["warehouse_supervisor", "Ramon", "Cruz", "Warehouse Supervisor", "WH", null],
  ["head_of_vendors", "Liza", "Navarro", "Head of Vendors", "VEND", null],
  ["finance_supervisor", "Joy", "Mercado", "Finance Supervisor", "FIN", null],
  ["finance_staff", "Mark", "Torres", "Finance Clerk", "FIN", null],
  ["production_staff", "Jun", "Pascual", "Production Personnel", "PROD", null],
  ["cooking_staff", "Nida", "Salazar", "Cook", "PROD", null],
  ["egg_collector", "Rey", "Domingo", "Egg Collector", "PROC", null],
  ["warehouse_staff", "Arnel", "Gomez", "Warehouse Staff", "WH", null],
  ["kiosk_attendant", "Joan", "Rivera", "Kiosk Attendant", "VEND", "Kalilangan"],
  ["vendor", "Mario", "Castro", "Vendor", "VEND", "Valencia"],
  ["delivery_driver", "Tony", "Lim", "Delivery Driver", "LOG", "Valencia"],
];
// Ana Lopez and Dan Villanueva (section 4) stay without logins: the staff-login test creates one.
// Where each demo login is meant to be tried. Every login works in both apps;
// this says where the role's work is.
const D = "Desktop", P = "Phone", DP = "Desktop + phone";
const useFor = {
  ceo: [DP, "Everything; approvals and dashboards; approve on the phone too"],
  hr: [D, "Employees, approvals, attendance, logins"],
  branch_manager: [D, "Branch operations: close today at the Valencia store, staff & stock, performance; Sales: ring up a sale or take a return; staff, attendance, stock, counts, send stock to vendors or another branch (Logistics), stock accountability, collections; Expenses: record one for Valencia; Equipment & supplies: the scale needs repair, egg trays are low, resolve the ice box once approved; Communication: post to Valencia, answer Mario's late-eggs concern, the Valencia team group"],
  coo: [D, "Same areas as the CEO; Equipment & supplies → Reports: approve or turn down the Valencia ice box replacement"],
  system_admin: [D, "Branches & setup, roles and permissions"],
  production_supervisor: [D, "Production: incubators, load eggs, candle, harvest BAT-0001, recovery per supplier; Stock (view); Logistics: prepare and release dispatches, release wholesale orders, dispatch report"],
  procurement_supervisor: [D, "Suppliers: agreed prices per egg, deliveries, supplier performance; Production (view)"],
  warehouse_supervisor: [D, "Logistics: assign and dispatch deliveries, vehicles; Wholesale: customers, deliver WSO-0002; Suppliers: receive eggs; Stock: record, transfer, adjust, count; Equipment & supplies: register, dispose"],
  head_of_vendors: [D, "Vendors & kiosks: daily reports, performance, selling areas; allocate stock to a vendor, allocation history, accountability; collections (view)"],
  finance_supervisor: [D, "Collections: settle the kiosk's ₱64 shortage, print a vendor statement; Expenses: approve the diesel and firewood, Budget tab (head-office electricity is over); Costs & profit: product costs, profit by branch and product, rates"],
  finance_staff: [D, "Collections: record money received, see what's short, turn over money drivers picked up; Wholesale: record what Malaybalay pays"],
  production_staff: [DP, "Desktop: load eggs, candle, harvest a batch · Phone: clock in/out, tasks"],
  cooking_staff: [DP, "Desktop: Production → Cooking (raw in, cooked out, losses) · Phone: clock in/out, tasks"],
  egg_collector: [P, "Clock in/out, tasks"],
  warehouse_staff: [DP, "Desktop: record and count stock · Phone: clock in/out, tasks"],
  kiosk_attendant: [P, "Sell at the kiosk (works offline), returns, daily report, clock in/out, tasks"],
  vendor: [P, "Today's report (works offline), clock in/out, tasks; acknowledge Valencia's thank-you; follow the ice box report; read the CEO's message; follow the late-eggs concern"],
  delivery_driver: [P, "My deliveries (40 cooked balut to Kalilangan); record money picked up from the Kalilangan kiosk; clock in/out, tasks"],
};
const accounts = [
  { role: "CEO", name: "Juan Dela Cruz", login: logins.ceo, branch: "All", use: useFor.ceo },
  { role: "HR Officer", name: "Maria Santos", login: logins.hr, branch: "All", use: useFor.hr },
  { role: "Branch Manager", name: "Pedro Reyes", login: logins.bm, branch: "Valencia", use: useFor.branch_manager },
];
const roleName = Object.fromEntries(must(await admin.schema("hr").from("roles").select("code, name"), "role names").map((r) => [r.code, r.name]));
const loginFor = (code) => `${code.replaceAll("_", ".")}@demo.local`;

for (const [i, [code, first, last, position, deptCode, branchName]] of roleStaff.entries()) {
  const p = await register(hr, {
    first, last, position, dept: deptCode, branch: branchName,
    mobile: `091700001${String(i).padStart(2, "0")}`, email: loginFor(code),
  });
  await approve(ceo, p.accountRequest);
  await approve(ceo, await submit(hr, p.id, "role_grant", { role_id: role[code], branch_id: branchName ? branch[branchName] : null }));
  await link(p.id, await createLogin(loginFor(code)));
  accounts.push({ role: roleName[code], name: `${first} ${last}`, login: loginFor(code), branch: branchName ?? "All", use: useFor[code] });
}
// One account with two roles: after signing in, Nina chooses which one she works as, and can switch.
{
  const login = "two.roles@demo.local";
  const p = await register(hr, { first: "Nina", last: "Flores", position: "Production and Vendor Supervisor", dept: "PROD", mobile: "09170000199", email: login });
  await approve(ceo, p.accountRequest);
  for (const code of ["production_supervisor", "head_of_vendors"]) await approve(ceo, await submit(hr, p.id, "role_grant", { role_id: role[code], branch_id: null }));
  await link(p.id, await createLogin(login));
  accounts.push({
    role: "Production Supervisor + Head of Vendors", name: "Nina Flores", login, branch: "All",
    use: [DP, "Choose a role after signing in, then switch at the bottom of the menu. As Production Supervisor: Logistics. As Head of Vendors: Vendors & kiosks → Allocations"],
  });
}
console.log(`✓ ${roleStaff.length + 1} more staff, so every role has a login, and one has two roles (${accounts.length} logins)`);

// ---- 13. Suppliers (added by the procurement supervisor) -------------------------
const procurement = await signedIn(loginFor("procurement_supervisor"));
must(
  await procurement.schema("core").from("suppliers").insert([
    { name: "Dalisay Duck Farm", contact_person: "Rodel Dalisay", mobile: "09181110001", town: "Maramag", province: "Bukidnon",
      egg_source: "Own duck farm, about 3,000 layers", delivery_schedule: "Mon, Wed, Fri mornings" },
    { name: "Sumilao Duck Raisers Association", contact_person: "Elena Bagsican", mobile: "09181110002", town: "Sumilao", province: "Bukidnon",
      egg_source: "Pooled from member backyard raisers", delivery_schedule: "Tuesdays and Saturdays" },
    { name: "Pangantucan Egg Traders", contact_person: "Romy Saway", town: "Pangantucan", province: "Bukidnon",
      egg_source: "Trader, buys from several farms", delivery_schedule: "On call", notes: "Backup when farm supply is short." },
  ]),
  "suppliers",
);
console.log("✓ 3 suppliers");

// ---- 14. Stock: opening counts yesterday, then today's movements -------------------
const locRows = must(await admin.schema("core").from("inventory_locations").select("id, name"), "locations");
const loc = Object.fromEntries(locRows.map((l) => [l.name, l.id]));
const warehouse = await signedIn(loginFor("warehouse_supervisor"));
const stock = async (client, kind, where, offset, lines, note = null, to = null) =>
  must(
    await client.schema("core").rpc("record_stock", {
      p_kind: kind, p_location_id: loc[where], p_occurred_on: manilaDay(offset),
      p_lines: lines.map(([name, qty]) => ({ product_id: prd[name], qty })), p_note: note,
      p_to_location_id: to && loc[to],
    }),
    `stock ${kind} ${where}`,
  );
await stock(warehouse, "opening", "Main warehouse", -1, [["Fresh duck egg", 1200], ["Raw balut", 300], ["Penoy", 80]]);
await stock(warehouse, "opening", "Cooking area", -1, [["Cooked balut", 60]]);
await stock(ceo, "opening", "Kalilangan store", -1, [["Cooked balut", 90], ["Penoy", 25]]);
await stock(bm, "opening", "Valencia store", -1, [["Cooked balut", 150], ["Penoy", 40]]);
await stock(warehouse, "receipt", "Main warehouse", 0, [["Fresh duck egg", 600]], "Morning delivery");
// Goods for another place: released by one person, counted in by another.
const send = async (from, receiver, where, to, lines) => {
  const items = lines.map(([name, qty]) => ({ product_id: prd[name], qty }));
  const d = must(
    await from.schema("core").rpc("assign_delivery", {
      p_from_location_id: loc[where], p_to_location_id: loc[to], p_driver_id: null, p_planned_on: manilaDay(0), p_lines: items,
    }),
    `delivery to ${to}`,
  );
  must(await from.schema("core").rpc("dispatch_out", { p_dispatch_id: d.id }), `dispatch to ${to}`);
  if (!receiver) return;
  must(
    await receiver.schema("core").rpc("receive_delivery", { p_dispatch_id: d.id, p_lines: items.map((x) => ({ product_id: x.product_id, received: x.qty })) }),
    `receive at ${to}`,
  );
};
await send(warehouse, bm, "Cooking area", "Valencia store", [["Cooked balut", 40]]);
await stock(bm, "damage", "Valencia store", 0, [["Cooked balut", 3]], "Cracked while unloading");
await stock(bm, "return", "Valencia store", 0, [["Penoy", 10]], "Unsold at closing", "Main warehouse");
await stock(warehouse, "adjustment", "Main warehouse", 0, [["Raw balut", -2]], "Recount: two fewer than the opening count");
console.log("✓ Stock: 4 opening counts, 1 receipt, 1 delivery, 1 damage, 1 return, 1 adjustment");
must(
  await bm.schema("core").rpc("record_count", {
    p_location_id: loc["Valencia store"],
    p_lines: [{ product_id: prd["Cooked balut"], counted: 185 }, { product_id: prd["Penoy"], counted: 30 }],
    p_note: "End-of-day count",
  }),
  "count Valencia store",
);
console.log("✓ Stock: 1 physical count (Valencia store, 2 cooked balut short)");

// ---- 15. Vendors and kiosks: records by the head of vendors, morning stock issued ---
const staffId = async (code) =>
  must(await admin.schema("hr").from("employees").select("id").eq("email", loginFor(code)).single(), code).id;
const mario = must(
  await bm.schema("core").from("inventory_locations")
    .insert({ name: "Mario Castro (vendor)", kind: "vendor", branch_id: branch.Valencia, employee_id: await staffId("vendor") })
    .select("id").single(),
  "Mario's location",
);
loc["Mario Castro (vendor)"] = mario.id;
const headOfVendors = await signedIn(loginFor("head_of_vendors"));
const outlet = async (where, area, attendant = null) =>
  must(await headOfVendors.schema("core").rpc("update_outlet", { p_location_id: loc[where], p_area: area, p_attendant_id: attendant }), `outlet ${where}`);
await outlet("Ana Lopez (vendor)", "Poblacion, along the national highway");
await outlet("Mario Castro (vendor)", "Valencia public plaza, evenings");
await outlet("Kalilangan public market kiosk", "Public market, stall 12", await staffId("kiosk_attendant"));
const vendor = await signedIn(loginFor("vendor"));
const attendant = await signedIn(loginFor("kiosk_attendant"));
await send(headOfVendors, vendor, "Valencia store", "Mario Castro (vendor)", [["Cooked balut", 50], ["Penoy", 10]]);
await send(headOfVendors, bm, "Valencia store", "Ana Lopez (vendor)", [["Cooked balut", 40]]); // Ana has no login, so her manager confirms
await send(headOfVendors, attendant, "Kalilangan store", "Kalilangan public market kiosk", [["Cooked balut", 30], ["Penoy", 10]]);
console.log("✓ Vendors & kiosks: 2 vendors and 1 kiosk with selling areas, morning stock allocated to each and confirmed");

// ---- 16. Daily report from the kiosk (Mario's is left for the phone demo) ----------
must(
  await attendant.schema("core").rpc("submit_vendor_report", {
    p_client_id: crypto.randomUUID(), p_location_id: loc["Kalilangan public market kiosk"], p_report_date: manilaDay(0),
    p_lines: [
      { product_id: prd["Cooked balut"], ending: 4, damaged: 1, returned: 0 },
      { product_id: prd["Penoy"], ending: 2, damaged: 0, returned: 0 },
    ],
    p_cash: 520, p_gcash: 60, p_concerns: "Ran out of small bags by 4 PM",
  }),
  "kiosk report",
);
console.log("✓ Daily report: Kalilangan kiosk sent today's (Mario Castro's left to send from the phone)");

// ---- 17. Collection: finance receives the kiosk's money (₱64 short of accounted) ---
const finance = await signedIn(loginFor("finance_staff"));
const kioskReport = must(
  await admin.schema("core").from("vendor_reports").select("id").eq("location_id", loc["Kalilangan public market kiosk"]).single(),
  "kiosk report id",
);
must(
  await finance.schema("core").rpc("record_collection", {
    p_report_id: kioskReport.id, p_cash: 520, p_gcash: 60, p_received_on: manilaDay(0), p_note: "Counted at the Kalilangan store",
  }),
  "kiosk collection",
);
must(
  await attendant.schema("core").rpc("submit_deduction", {
    p_location_id: loc["Kalilangan public market kiosk"], p_day: manilaDay(0), p_category: "other", p_amount: 50, p_description: "Ice and vinegar for the kiosk",
  }),
  "deduction",
);
console.log("✓ Collection: ₱580 received from the Kalilangan kiosk (₱64 short); a ₱50 deduction waits for approval");

// ---- 18. Counter sales at the Valencia store (rung up by the branch manager) -------
const sale = async (lines, cash, gcash) =>
  must(
    await bm.schema("core").rpc("record_sale", {
      p_client_id: crypto.randomUUID(), p_location_id: loc["Valencia store"],
      p_lines: lines.map(([name, qty]) => ({ product_id: prd[name], qty })), p_cash: cash, p_gcash: gcash, p_sold_at: null,
    }),
    "sale",
  );
await sale([["Cooked balut", 3]], 66, 0);
const gcashSale = await sale([["Cooked balut", 2], ["Penoy", 2]], 0, 80);
await sale([["Penoy", 1]], 18, 0);
must(
  await bm.schema("core").rpc("record_return", {
    p_client_id: crypto.randomUUID(), p_sale_id: gcashSale.id,
    p_lines: [{ product_id: prd["Penoy"], qty: 1, condition: "damaged" }],
    p_refund_cash: 0, p_refund_gcash: 18, p_reason: "Customer found it spoiled",
  }),
  "return",
);
console.log("✓ Sales: 3 counter sales at the Valencia store (₱164), 1 spoiled penoy returned (₱18 back by GCash)");

// ---- 19. Supplier prices (CEO only) and egg deliveries -----------------------------
// The warehouse records eggs, never prices. Prices start today (they can't be back-dated),
// so the CEO fills in what yesterday's delivery cost.
const sup = Object.fromEntries(must(await admin.schema("core").from("suppliers").select("id, name"), "suppliers").map((r) => [r.name, r.id]));
const price = async (supplier, product, amount) =>
  must(
    await ceo.schema("core").rpc("set_supplier_price", {
      p_supplier_id: sup[supplier], p_product_id: prd[product], p_price: amount, p_effective_from: manilaDay(0), p_note: "Agreed price",
    }),
    `price ${supplier}`,
  );
await price("Dalisay Duck Farm", "Fresh duck egg", 8);
await price("Dalisay Duck Farm", "Raw balut", 9);
await price("Sumilao Duck Raisers Association", "Fresh duck egg", 7.75);
const delivery = async (supplier, offset, lines, note = null) =>
  must(
    await warehouse.schema("core").rpc("record_delivery", {
      p_supplier_id: sup[supplier], p_location_id: loc["Main warehouse"], p_received_on: manilaDay(offset),
      p_lines: lines.map(([name, delivered, broken]) => ({ product_id: prd[name], delivered, broken })),
      p_note: note,
    }),
    `delivery ${supplier}`,
  );
const pangantucan = await delivery("Pangantucan Egg Traders", -1, [["Fresh duck egg", 300, 5]]);
must(await ceo.schema("core").rpc("set_delivery_cost", { p_delivery_id: pangantucan.id, p_product_id: prd["Fresh duck egg"], p_unit_cost: 8.5 }), "delivery cost");
await delivery("Dalisay Duck Farm", 0, [["Fresh duck egg", 500, 12], ["Raw balut", 100, 0]], "Two trays cracked");
await delivery("Sumilao Duck Raisers Association", 0, [["Fresh duck egg", 240, 18]], "Loose packing, many cracked");
console.log("✓ Procurement: 3 agreed prices, 3 deliveries (35 eggs broken on arrival)");

// ---- 20. Incubation: incubators by the production supervisor, batches by production staff ---
const prodSup = await signedIn(loginFor("production_supervisor"));
must(
  await prodSup.schema("core").from("incubators").insert([
    { name: "Incubator 1", location_id: loc["Production area"], capacity: 1500 },
    { name: "Incubator 2", location_id: loc["Production area"], capacity: 1500 },
  ]),
  "incubators",
);
const inc = Object.fromEntries(must(await prodSup.schema("core").from("incubators").select("id, name"), "incubators").map((r) => [r.name, r.id]));
const prodStaff = await signedIn(loginFor("production_staff"));
const loadBatch = async (incubator, supplier, eggs, offset, note = null) =>
  must(
    await prodStaff.schema("core").rpc("load_batch", {
      p_incubator_id: inc[incubator], p_supplier_id: sup[supplier], p_location_id: loc["Main warehouse"],
      p_product_id: prd["Fresh duck egg"], p_eggs: eggs, p_loaded_on: manilaDay(offset), p_note: note,
    }),
    `batch ${incubator}`,
  );
const firstBatch = await loadBatch("Incubator 1", "Dalisay Duck Farm", 1000, -7, "Morning load");
await loadBatch("Incubator 2", "Sumilao Duck Raisers Association", 400, -2);
await loadBatch("Incubator 1", "Dalisay Duck Farm", 300, 0);
must(
  await prodStaff.schema("core").rpc("first_candling", {
    p_batch_id: firstBatch.id, p_candled_on: manilaDay(0), p_balut: 903, p_penoy: 85, p_rejected: 12, p_location_id: loc["Production area"], p_note: "Clear eggs set aside for penoy",
  }),
  "first candling",
);
console.log("✓ Incubation: 2 incubators, 3 batches (1,700 eggs), first candling on day 7: 903 balut, 85 penoy, 12 rejected (90.3% recovery)");
// One batch already through its final candling so costs and profit have something to go on.
const doneBatch = await loadBatch("Incubator 2", "Sumilao Duck Raisers Association", 500, -7, "Early test batch");
must(await prodStaff.schema("core").rpc("first_candling", { p_batch_id: doneBatch.id, p_candled_on: manilaDay(-1), p_balut: 450, p_penoy: 40, p_rejected: 10, p_location_id: loc["Production area"], p_note: null }), "candling 4");
must(
  await prodStaff.schema("core").rpc("final_candling", {
    p_batch_id: doneBatch.id, p_candled_on: manilaDay(0), p_balut: 430, p_penoy: 0, p_rejected: 20, p_location_id: loc["Production area"], p_note: "Early test batch",
  }),
  "final candling 4",
);
console.log("✓ BAT-0004 (500 Sumilao eggs) final candling: 430 raw balut + 40 penoy in the production area");

// ---- 21. Cooking (cooking staff) and a closed day at the Valencia store ---------------
// BAT-0001 waits for its final candling; try that from the app.
const cookStaff = await signedIn(loginFor("cooking_staff"));
must(
  await cookStaff.schema("core").rpc("record_cooking", {
    p_from_location_id: loc["Main warehouse"], p_location_id: loc["Cooking area"], p_cooked_on: manilaDay(0),
    p_raw_in: 120, p_cooked_out: 116, p_batch_id: null, p_note: "Morning pot",
  }),
  "cooking",
);
must(
  await bm.schema("core").rpc("submit_branch_report", {
    p_location_id: loc["Valencia store"], p_day: manilaDay(-1), p_cash_counted: 0, p_concerns: "First day on the system: opening count only.",
  }),
  "branch report",
);
console.log("✓ Cooking: 120 raw balut in, 116 cooked out (4 lost); Valencia store closed yesterday (today left to close)");

// ---- 22. Deliveries: one on the road to Kalilangan, one planned for tomorrow to Valencia ---
const drivers = must(await warehouse.schema("core").rpc("drivers"), "drivers");
const tony = drivers.find((d) => d.full_name === "Tony Lim").id;
const van = must(
  await warehouse.schema("core").from("vehicles").insert({ plate_no: "MAB 1234", description: "Multicab" }).select("id").single(),
  "vehicle",
).id;
const assign = async (from, to, offset, lines, note = null) =>
  must(
    await warehouse.schema("core").rpc("assign_delivery", {
      p_from_location_id: loc[from], p_to_location_id: loc[to], p_driver_id: tony, p_planned_on: manilaDay(offset),
      p_lines: lines.map(([name, qty]) => ({ product_id: prd[name], qty })), p_note: note, p_vehicle_id: van,
    }),
    `delivery to ${to}`,
  );
const run = await assign("Cooking area", "Kalilangan store", 0, [["Cooked balut", 40]], "Afternoon run");
must(await warehouse.schema("core").rpc("dispatch_out", { p_dispatch_id: run.id }), "dispatch");
await assign("Cooking area", "Valencia store", 1, [["Cooked balut", 30]]);
console.log("✓ Logistics: multicab MAB 1234; 40 cooked balut on the road to Kalilangan with Tony Lim; 30 planned for Valencia tomorrow");

// ---- 23. Wholesale: two resellers, one order delivered and part-paid, one to deliver tomorrow ---
must(
  await warehouse.schema("core").from("wholesale_customers").insert([
    { name: "Malaybalay Balut Traders", contact_name: "Rosa Gomez", phone: "09171234567", address: "Public market, Malaybalay City", terms_days: 15, credit_limit: 10000, min_order_qty: 100 },
    { name: "Maramag Market Resellers", contact_name: "Ben Cruz", phone: "09181234567", address: "Maramag public market", terms_days: 0, min_order_qty: 50 },
  ]),
  "wholesale customers",
);
const wsCustomers = Object.fromEntries(must(await admin.schema("core").from("wholesale_customers").select("id, name"), "customers").map((c) => [c.name, c.id]));
const wholesaleOrder = async (customer, offset, qty, fee, note = null) =>
  must(
    await warehouse.schema("core").rpc("create_wholesale_order", {
      p_customer_id: wsCustomers[customer], p_location_id: loc["Main warehouse"], p_deliver_on: manilaDay(offset),
      p_lines: [{ product_id: prd["Raw balut"], qty }], p_delivery_fee: fee, p_note: note,
    }),
    `wholesale order for ${customer}`,
  );
const wso1 = await wholesaleOrder("Malaybalay Balut Traders", 0, 120, 60, "Deliver with the morning run");
must(await warehouse.schema("core").rpc("deliver_wholesale_order", { p_order_id: wso1.id }), "deliver wholesale");
must(
  await finance.schema("core").rpc("record_wholesale_payment", { p_order_id: wso1.id, p_amount: 600, p_method: "gcash", p_reference: "GC 5521 0098", p_note: "Down payment" }),
  "wholesale payment",
);
await wholesaleOrder("Maramag Market Resellers", 1, 60, 0);
console.log("✓ Wholesale: Malaybalay Balut Traders got 120 raw balut (₱1,620, ₱600 paid, rest due in 15 days); Maramag orders 60 for tomorrow");

// ---- 24. Cost rates (CEO only) -----------------------------------------------------
const finSup = await signedIn(loginFor("finance_supervisor"));
for (const [code, amount, note] of [
  ["incubation_per_egg", 0.8, "Power, water and labour"],
  ["overhead_per_egg", 0.5, "Rent and admin"],
  ["delivery_per_unit", 0.3, "Fuel and driver time"],
  ["cooking_per_piece", 0.4, "Firewood, vinegar and labour"],
]) {
  must(await ceo.schema("core").rpc("set_cost_rate", { p_code: code, p_amount: amount, p_effective_from: manilaDay(0), p_note: note }), `rate ${code}`);
}
console.log("✓ Costing: incubation ₱0.80 and overhead ₱0.50 per egg, delivery ₱0.30 per unit, cooking ₱0.40 per piece");

// ---- 25. Expenses: one approved, two waiting (one with a receipt) ------------------
const cat = Object.fromEntries(must(await admin.schema("core").from("expense_categories").select("id, name"), "categories").map((c) => [c.name, c.id]));
const expense = async (client, branchName, category, amount, description, payee, paidWith, noReceipt = null) =>
  must(
    await client.schema("core").rpc("submit_expense", {
      p_spent_on: manilaDay(0), p_category_id: cat[category], p_branch_id: branchName ? branch[branchName] : null, p_amount: amount,
      p_description: description, p_payee: payee, p_paid_with: paidWith, p_no_receipt_reason: noReceipt,
    }),
    `expense ${description}`,
  );
await expense(bm, "Valencia", "Firewood or cooking fuel", 450, "Firewood for the cooking pot", "Market stall", "cash", "Market vendor gives no receipts");
const power = await expense(finance, null, "Electricity", 3250, "November electricity, head office", "BUSECO", "bank", "Bill to follow by email");
must(await finSup.schema("core").rpc("decide_expense", { p_expense_id: power.id, p_approve: true, p_note: null }), "approve expense");
const diesel = await expense(warehouse, null, "Fuel", 1200, "Diesel for the multicab MAB 1234", "Petron Valencia", "cash");
// A one-page PDF receipt so the receipt viewer has something to open.
const receiptPdf = (() => {
  const text = "BT /F1 14 Tf 40 120 Td (PETRON VALENCIA - OFFICIAL RECEIPT) Tj 0 -24 Td (Diesel 21.5 L) Tj 0 -24 Td (Total PHP 1,200.00) Tj ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 180] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objs.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
})();
const receiptPath = `${diesel.id}/petron-receipt.pdf`;
must(await warehouse.storage.from("receipts").upload(receiptPath, receiptPdf, { contentType: "application/pdf" }), "upload receipt");
must(await warehouse.schema("core").rpc("attach_receipt", { p_expense_id: diesel.id, p_path: receiptPath }), "attach receipt");
console.log("✓ Expenses: electricity ₱3,250 approved; Valencia firewood ₱450 and diesel ₱1,200 (with receipt) waiting");

// ---- 26. Budgets (finance supervisor), equipment and supplies ----------------------
const month = `${manilaDay(0).slice(0, 7)}-01`;
for (const [branchName, category, amount] of [
  ["Valencia", "Firewood or cooking fuel", 3000],
  ["Valencia", "Chili", 500],
  ["Valencia", "Electricity", 2500],
  [null, "Electricity", 3000],
  [null, "Fuel", 2000],
]) {
  must(
    await finSup.schema("core").rpc("set_budget", { p_month: month, p_branch_id: branchName ? branch[branchName] : null, p_category_id: cat[category], p_amount: amount }),
    `budget ${category}`,
  );
}
const equipment = async (client, row) => must(await client.schema("core").from("equipment").insert(row).select("ref_no").single(), `equipment ${row.name}`);
for (const n of [1, 2]) {
  await equipment(warehouse, {
    name: `Incubator No. ${n}`, type: "Incubator", asset_class: "repairable", serial_no: `INC-2024-00${n}`,
    acquired_on: day(-400), purchase_cost: 85000, replacement_cost: 95000,
  });
}
await equipment(bm, { name: "Ice box, 100 L", type: "Ice box", asset_class: "durable", branch_id: branch.Valencia, acquired_on: day(-200), purchase_cost: 3500, replacement_cost: 4000 });
await equipment(bm, {
  name: "Weighing scale", type: "Weighing scale", asset_class: "repairable", branch_id: branch.Valencia, responsible_id: pedro.id,
  condition: "needs_repair", note: "Reads 20 g heavy", acquired_on: day(-150), purchase_cost: 1500, replacement_cost: 1800,
});
await equipment(bm, { name: "POS phone", type: "Phone", asset_class: "repairable", branch_id: branch.Valencia, responsible_id: pedro.id, serial_no: "IMEI 3567 8901 2345 678", acquired_on: day(-90), purchase_cost: 7990, replacement_cost: 7990 });
const supply = async (client, name, unit, branchName, reorder, moves) => {
  const s = must(
    await client.schema("core").from("supplies").insert({ name, unit, branch_id: branchName ? branch[branchName] : null, reorder_level: reorder }).select("id").single(),
    `supply ${name}`,
  );
  for (const [kind, qty, note] of moves) must(await client.schema("core").rpc("record_supply", { p_supply_id: s.id, p_kind: kind, p_qty: qty, p_note: note ?? null }), `supply ${name} ${kind}`);
};
await supply(bm, "Egg trays", "pcs", "Valencia", 50, [["received", 200, "From the warehouse"], ["used", 170]]);
await supply(bm, "Packaging bags", "packs", "Valencia", 5, [["received", 20]]);
await supply(warehouse, "Cleaning supplies", "sets", null, 2, [["received", 6], ["used", 1]]);
console.log("✓ Budgets for this month (head-office electricity ₱3,000, spent ₱3,250); 5 pieces of equipment (Valencia scale needs repair); egg trays low at Valencia");

// ---- 27. Announcements and equipment reports ---------------------------------------
const coo = await signedIn(loginFor("coo"));
const announce = async (client, kind, title, body, branchName = null, deptCode = null) =>
  must(
    await client.schema("core").rpc("post_announcement", {
      p_kind: kind, p_title: title, p_body: body, p_branch_id: branchName ? branch[branchName] : null, p_department_id: deptCode ? dept[deptCode] : null, p_requires_ack: true,
    }),
    `announcement ${title}`,
  );
const clockIn = await announce(ceo, "instruction", "Clock in on the phone from Monday", "From Monday, everyone clocks in and out on the IBMS phone app. Ask your manager if you can't sign in.");
await announce(bm, "recognition", "Thank you, Mario", "Mario sold the most balut at the Valencia store this week. Salamat!", "Valencia");
await announce(hr, "announcement", "Payroll cut-off on the 13th", "Send your timesheets to HR by the 13th so pay isn't late.", null, "FIN");
for (const client of [vendor, attendant]) must(await client.schema("core").rpc("acknowledge_announcement", { p_id: clockIn.id }), "acknowledge");
const eq = Object.fromEntries(must(await admin.schema("core").from("equipment").select("id, name"), "equipment").map((e) => [e.name, e.id]));
const reportProblem = async (client, kind, request, equipmentName, description) =>
  must(
    await client.schema("core").rpc("report_equipment_problem", {
      p_kind: kind, p_request: request, p_equipment_id: equipmentName ? eq[equipmentName] : null, p_supply_id: null, p_description: description,
    }),
    `report ${description}`,
  );
await reportProblem(vendor, "defective", "replacement", "Ice box, 100 L", "The lid doesn't close; the ice melts by noon");
const cracked = await reportProblem(vendor, "damaged", "repair", "POS phone", "Cracked screen after a fall");
must(await bm.schema("core").rpc("resolve_equipment_report", { p_id: cracked.id, p_note: "Screen replaced at the phone shop", p_condition: "good", p_cost: 850 }), "resolve report");
await reportProblem(attendant, "insufficient", "supplies", null, "Running out of paper bags at the kiosk");
console.log("✓ Announcements: the CEO's clock-in instruction (3 acknowledged), Valencia's thank-you, HR to finance; equipment reports: ice box replacement waiting for the COO, POS phone repaired, kiosk needs bags");

// ---- 28. Concerns and messages -----------------------------------------------------
const [vendorId, driverId, finSupId] = [await staffId("vendor"), await staffId("delivery_driver"), await staffId("finance_supervisor")];
const late = must(await vendor.schema("core").rpc("submit_concern", { p_kind: "concern", p_subject: "Eggs arrive late", p_body: "The morning delivery came at 10 two days in a row, so we start selling late.", p_confidential: false }), "concern");
must(await bm.schema("core").rpc("reply_to_concern", { p_id: late.id, p_body: "I'll ask the warehouse to load Valencia first." }), "reply");
const vinegar = must(await attendant.schema("core").rpc("submit_concern", { p_kind: "suggestion", p_subject: "Free vinegar with 5 balut", p_body: "Customers keep asking for it; other stalls give it.", p_confidential: false }), "suggestion");
must(await coo.schema("core").rpc("resolve_concern", { p_id: vinegar.id, p_note: "Yes, from next week. Vinegar sachets come with the Friday delivery." }), "resolve");
must(await prodStaff.schema("core").rpc("submit_concern", { p_kind: "question", p_subject: "My SSS contribution", p_body: "My payslip shows a lower SSS contribution than last month. Can HR check?", p_confidential: true }), "confidential");
const dm = must(await ceo.schema("core").rpc("start_conversation", { p_member_ids: [vendorId], p_body: "Good work this week, Mario. Keep it up.", p_title: null }), "dm");
must(await vendor.schema("core").rpc("send_message", { p_conversation_id: dm, p_body: "Salamat po, sir!" }), "dm reply");
must(await bm.schema("core").rpc("start_conversation", { p_member_ids: [vendorId, driverId], p_body: "Truck arrives at 6 tomorrow. Please be at the store by 5:45.", p_title: "Valencia team" }), "group");
must(await coo.schema("core").rpc("start_conversation", { p_member_ids: [finSupId], p_body: "Can you send me December's budget vs actual by Friday?", p_title: null }), "coo dm");
console.log("✓ Concerns: late eggs (Valencia, being looked at), free vinegar (resolved by the COO), a confidential SSS question for HR; messages: CEO to Mario, the Valencia team group, COO to finance");

// ---- credentials ---------------------------------------------------------------
writeFileSync(
  join(serverDir, hosted ? "demo-credentials.hosted.md" : "demo-credentials.md"),
  [
    "# Demo logins (local only)",
    "",
    "Made by `pnpm seed:demo`. Local development only: never reuse these anywhere else. This file is git-ignored.",
    "",
    `Password for every login: \`${password}\``,
    "",
    "| Role | Name | Login | Branch | Use on | What to try |",
    "| --- | --- | --- | --- | --- | --- |",
    ...accounts.map((a) => `| ${a.role} | ${a.name} | ${a.login} | ${a.branch} | ${a.use[0]} | ${a.use[1]} |`),
    "",
    "Every login works in both apps; \"Use on\" is where that role's work is. Desktop: `pnpm tauri dev` (or `pnpm dev`, http://localhost:1420) in `desktop/`. Phone: `npx expo start` in `mobile/` (Expo Go, or `--web` for a browser preview).",
    "",
    "Ana Lopez and Dan Villanueva have no login yet (create one from their employee page).",
    "",
  ].join("\n"),
);
console.log(`\nDone. Logins written to server/${hosted ? "demo-credentials.hosted.md" : "demo-credentials.md"}`);
