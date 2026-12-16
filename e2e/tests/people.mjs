// Employees, approvals, tasks, decisions, attendance and the setup lists.
import { change, count, fill, form, id, main, openForm, person, PHOTO, press, row, set, sleep, submit } from "../harness.mjs";

/** Ana's login as HR sees it once: { id, password }. She signs in with it later (money.mjs). */
export const slip = {};

const profile = (first, tab) => () => `/employees/${id("hr.employees", `first_name='${first}'`)}?tab=${tab}`;

export async function employees() {
  await change({
    page: "Register employee", op: "Create", what: "Register an employee", who: "hr", go: "/employees/new",
    ui: async (p, t) => {
      await fill(main(p), { "First name": "Testa", "Last name": t.tag, "Mobile number": t.pick("09175550001", "09175550002"), Position: "Vendor", Branch: "Kibawe" });
      await main(p).getByRole("checkbox").check();
      await press(main(p), "Register for approval");
    },
    db: (t) => count("hr.employees", `first_name='Testa' and last_name='${t.tag}'`),
  });

  const ana = { page: "Employee profile", who: "hr" };
  await change({
    ...ana, go: profile("Ana", "requests"), op: "Create", what: "Ask for a role",
    ui: async (p, t) => {
      await press(main(p), "Grant role");
      await fill(main(p), { Role: "Delivery Driver", Reason: `Role ${t.tag}` });
      await press(main(p), "Send for approval");
    },
    db: (t) => count("hr.change_requests", `reason='Role ${t.tag}'`),
  });
  await change({
    ...ana, go: profile("Ana", "requests"), op: "Delete", what: "Withdraw a request",
    ui: async (p) => press(main(p), "Withdraw"),
    db: () => count("hr.change_requests", "reason='Role Online' and status='cancelled'"),
  });
  await change({
    ...ana, go: profile("Ana", "overview"), op: "Update", what: "Edit details", offFirst: true,
    ui: async (p, t) => {
      await press(main(p), "Edit details");
      await set(main(p), "Position", `Vendor ${t.tag}`);
      await press(main(p), "Save changes");
    },
    db: (t) => count("hr.employees", `first_name='Ana' and position_title='Vendor ${t.tag}'`),
  });
  await change({
    ...ana, go: profile("Pedro", "documents"), op: "Create", what: "Add a document",
    ui: async (p, t) => {
      await press(main(p), "Add document");
      const f = form(p, "Add document");
      await fill(f, { Type: "Contract", "Document number": `DOC-${t.tag}` });
      await submit(f);
    },
    db: (t) => count("hr.employee_documents", `doc_number='DOC-${t.tag}'`),
  });
  const pedro = { ...ana, go: profile("Pedro", "documents") };
  await change({
    ...pedro, op: "Create", what: "Add an ID with a photo",
    ui: async (p, t) => {
      await press(main(p), "Add document");
      const f = form(p, "Add document");
      await fill(f, { Type: "Passport", "ID number": `PASS-${t.tag}` });
      await f.getByLabel("Add a photo of the front of the Passport").setInputFiles(PHOTO);
      await submit(f);
    },
    db: (t) => count("hr.employee_documents", `doc_number='PASS-${t.tag}' and file_path is not null`),
  });
  await change({
    ...pedro, op: "Update", what: "Add the other photo of an ID", offFirst: true,
    ui: async (p) => main(p).getByLabel("Add a photo of the back of the Passport").setInputFiles(PHOTO),
    db: () => count("hr.employee_documents", "doc_number='PASS-Online' and back_path is not null"),
  });
  await change({
    ...pedro, op: "Update", what: "Open an ID (who and why is logged)", offFirst: true,
    ui: async (p, t) => {
      await press(main(p), "Open the Passport");
      await set(main(p), "Purpose", `Check ${t.tag}`);
      await press(main(p), "Open ID");
    },
    db: (t) => count("audit.sensitive_access_log", `purpose like '%Check ${t.tag}'`),
  });
  await change({
    ...ana, go: profile("Ana", "documents"), op: "Delete", what: "Archive a document",
    ui: async (p) => main(p).getByRole("button", { name: /^Archive/ }).first().click(),
    db: () => count("hr.employee_documents", `employee_id=${person("Ana")} and not is_active`),
  });
  await change({
    ...ana, go: profile("Ana", "restricted"), op: "Update", what: "Edit restricted HR details", offFirst: true,
    ui: async (p, t) => {
      await set(main(p), "Purpose", "Test run");
      await press(main(p), "View restricted record");
      if (t.off) return sleep(1_000); // the record can't be opened offline, so there is nothing to edit
      await main(p).getByRole("button", { name: /^(Edit|Add restricted details)$/ }).click();
      await set(main(p), "Town / city", `Town ${t.tag}`);
      await press(main(p), "Save restricted details");
    },
    db: (t) => count("hr.employee_sensitive", `employee_id=${person("Ana")} and town='Town ${t.tag}'`),
  });
  await change({
    ...ana, go: profile("Ana", "roles"), op: "Delete", what: "Ask to remove a role",
    ui: async (p, t) => {
      await press(main(p), "Request removal");
      await set(main(p), "Reason for revoking", `Revoke ${t.tag}`);
      await press(main(p), "Send");
    },
    db: (t) => count("hr.change_requests", `reason='Revoke ${t.tag}' and request_type='role_revoke'`),
  });
  await change({
    ...ana, go: profile("Ana", "overview"), op: "Create", what: "Create a login", offFirst: true,
    ui: async (p, t) => {
      await press(main(p), "Create login");
      if (t.off) return;
      const shown = main(p).locator("dd.font-mono");
      slip.id = await shown.nth(0).innerText();
      slip.password = await shown.nth(1).innerText();
    },
    db: () => count("hr.employees", "first_name='Ana' and auth_user_id is not null"),
  });
  await change({
    ...ana, go: profile("Arnel", "overview"), op: "Update", what: "Reset a password", offFirst: true,
    ui: async (p) => {
      await press(main(p), "Reset password");
      await press(main(p), "Reset password");
    },
    db: () => count("auth.users", "email like 'warehouse.staff@%' and raw_user_meta_data->>'must_change_password'='true'"),
  });
}

export async function approvals() {
  const decidedNow = (t, status) => count("hr.change_requests", `status='${status}' and decided_at >= '${t.since}'`);
  await change({
    page: "Dashboard", op: "Update", what: "Approve a request from the dashboard", who: "ceo", go: "/", offFirst: true,
    ui: async (p) => press(main(p), "Approve"),
    db: (t) => decidedNow(t, "approved"),
  });
  const queue = { page: "Approvals", who: "ceo", go: "/approvals", offFirst: true };
  await change({
    ...queue, op: "Update", what: "Approve a request",
    ui: async (p) => press(row(p, "REQ-0011"), "Approve"),
    db: () => count("hr.change_requests", "ref_no='REQ-0011' and status='approved'"),
  });
  await change({
    ...queue, op: "Update", what: "Reject a request",
    ui: async (p, t) => {
      await press(row(p, "REQ-0015"), "Reject");
      await set(main(p), "Reason for rejecting", `Rejected ${t.tag}`);
      await submit(openForm(main(p)));
    },
    db: () => count("hr.change_requests", "ref_no='REQ-0015' and status='rejected'"),
  });
  await change({
    page: "Approvals", op: "Delete", what: "Withdraw my request", who: "valencia.manager", go: "/approvals?tab=mine",
    ui: async (p) => press(row(p, "REQ-0014"), "Withdraw"),
    db: () => count("hr.change_requests", "ref_no='REQ-0014' and status='cancelled'"),
  });
  const phone = { app: "Phone", page: "Approvals", who: "ceo", go: "Approvals", offFirst: true };
  await change({ ...phone, op: "Update", what: "Approve a request", ui: async (p) => press(p, "Approve"), db: (t) => decidedNow(t, "approved") });
  await change({
    ...phone, op: "Update", what: "Reject a request",
    ui: async (p, t) => {
      await press(p, "Reject");
      await set(p, "Reason for rejecting", `Phone ${t.tag}`);
      await press(p, "Reject");
    },
    db: (t) => count("hr.change_requests", `decision_note='Phone ${t.tag}' and status='rejected'`),
  });
}

export async function work() {
  const task = (title) => () => `/tasks/${id("hr.tasks", `title='${title}'`)}`;
  await change({
    page: "Tasks", op: "Create", what: "Assign a task", who: "ceo", go: "/tasks",
    ui: async (p, t) => {
      await press(main(p), "Assign task");
      const f = openForm(main(p));
      await fill(f, { Task: `Task ${t.tag}`, "Assign to": "Nida", Priority: "High" });
      await submit(f);
    },
    db: (t) => count("hr.tasks", `title='Task ${t.tag}'`),
  });
  await change({
    page: "Tasks", op: "Update", what: "Start / finish my task", who: "hr", go: "/tasks", keeps: true,
    ui: async (p, t) => press(row(p, "Follow up Pedro"), t.pick("Start", "Done")),
    db: (t) => count("hr.tasks", `ref_no='TASK-0001' and status='${t.pick("in_progress", "done")}'`),
  });
  await change({
    page: "Task detail", op: "Update", what: "Edit a task", who: "ceo", go: task("Task Online"), offFirst: true,
    ui: async (p, t) => {
      await press(main(p), "Edit");
      const f = main(p).locator("form").first();
      await set(f, "Details", `Edited ${t.tag}`);
      await submit(f);
    },
    db: (t) => count("hr.tasks", `title='Task Online' and details='Edited ${t.tag}'`),
  });
  await change({
    page: "Task detail", op: "Create", what: "Post an update", who: "ceo", go: task("Task Online"), keeps: true,
    ui: async (p, t) => {
      await set(main(p), "Add an update", `Note ${t.tag}`);
      await press(main(p), "Post update");
    },
    db: (t) => count("hr.task_updates", `note='Note ${t.tag}'`),
  });
  await change({
    app: "Phone", page: "Home: My tasks", op: "Update", what: "Start / finish a task", who: "cooking.staff", go: "Home", keeps: true,
    ui: async (p, t) => press(p, t.pick("Start", "Done")),
    db: (t) => count("hr.tasks", `title='Task Online' and status='${t.pick("in_progress", "done")}'`),
  });
  const cancelled = (t) => `ref_no='${t.pick("TASK-0002", "TASK-0004")}'`;
  await change({
    page: "Task detail", op: "Delete", what: "Cancel a task", who: "ceo", keeps: true,
    go: (t) => `/tasks/${id("hr.tasks", cancelled(t))}`,
    ui: async (p) => {
      await set(main(p), "Change status", "Cancelled");
      await press(main(p), "Post update");
    },
    db: (t) => count("hr.tasks", `${cancelled(t)} and status='cancelled'`),
  });

  const decision = { who: "ceo", go: () => `/decisions/${id("core.decisions", "title='Decision Online'")}`, page: "Decision detail", offFirst: true };
  await change({
    page: "Decisions", op: "Create", what: "Record a decision", who: "ceo", go: "/decisions",
    ui: async (p, t) => {
      await press(main(p), "Record decision");
      const f = openForm(main(p));
      await fill(f, { Title: `Decision ${t.tag}`, "What was decided": "Test decision" });
      await submit(f);
    },
    db: (t) => count("core.decisions", `title='Decision ${t.tag}'`),
  });
  await change({
    ...decision, op: "Update", what: "Edit a decision",
    ui: async (p, t) => {
      await press(main(p), "Edit");
      const f = main(p).locator("form").first();
      await set(f, "Why", `Why ${t.tag}`);
      await submit(f);
    },
    db: (t) => count("core.decisions", `title='Decision Online' and reason='Why ${t.tag}'`),
  });
  await change({
    ...decision, op: "Create", what: "Post a progress note",
    ui: async (p, t) => {
      await set(main(p), "Note", `Progress ${t.tag}`);
      await press(main(p), "Post update");
    },
    db: (t) => count("core.decision_notes", `note='Progress ${t.tag}'`),
  });
  await change({
    ...decision, op: "Delete", what: "Cancel a decision",
    ui: async (p) => {
      await set(main(p), "Note", "No longer needed");
      await set(main(p), "Change status", "Cancelled");
      await press(main(p), "Post update");
    },
    db: () => count("core.decisions", "title='Decision Online' and status='cancelled'"),
  });

  const shift = (who, done) => count("hr.attendance", `employee_id=${person(who)} and time_in > now() - interval '2 hours' and time_out is ${done ? "not " : ""}null`);
  for (const s of [
    { app: "Desktop", page: "Attendance", go: "/attendance?tab=mine", who: ["valencia.manager", "procurement.supervisor"], names: ["Pedro", "Grace"] },
    { app: "Phone", page: "Home: My shift", go: "Home", who: ["vendor", "kiosk.attendant"], names: ["Mario", "Joan"] },
  ]) {
    const { names, ...at } = s;
    await change({ ...at, op: "Create", what: "Clock in", keeps: true, ui: async (p) => press(p, "Clock in"), db: (t) => shift(t.pick(...names), false) });
    await change({ ...at, op: "Update", what: "Clock out", keeps: true, ui: async (p) => press(p, "Clock out"), db: (t) => shift(t.pick(...names), true) });
  }
  await change({
    page: "Attendance", op: "Update", what: "Record someone's attendance", who: "hr", go: "/attendance?tab=today", keeps: true,
    ui: async (p, t) => {
      await press(row(p, t.pick("Nestor Ramos", "Ramon Cruz")), "Record");
      const f = openForm(main(p));
      await fill(f, { Status: "On leave", Reason: `Leave ${t.tag}` });
      await submit(f);
    },
    db: (t) => count("hr.attendance", `note='Leave ${t.tag}' and status='on_leave'`),
  });
}

export async function setup() {
  const product = { page: "Products & prices", who: "ceo", go: () => `/products/${id("core.products", "name='Product Online'")}` };
  await change({
    ...product, go: "/products?new=1", op: "Create", what: "Add a product",
    ui: async (p, t) => {
      await set(main(p), "Name", `Product ${t.tag}`);
      await press(main(p), "Add product");
    },
    db: (t) => count("core.products", `name='Product ${t.tag}'`),
  });
  await change({
    ...product, op: "Update", what: "Set a price", offFirst: true,
    ui: async (p, t) => {
      await fill(main(p), { "Price (₱)": "12.50", Note: `Price ${t.tag}` });
      await press(main(p), "Save price");
    },
    db: (t) => count("core.product_prices", `note='Price ${t.tag}'`),
  });
  await change({
    ...product, op: "Delete", what: "Deactivate a product",
    ui: async (p) => press(main(p), "Deactivate"),
    db: () => count("core.products", "name='Product Online' and not is_active"),
  });

  // Branches, departments and stock locations work alike: add, edit in the row, switch off.
  const viaForm = (button, values) => async (p, t) => {
    await press(main(p), button);
    const f = openForm(main(p));
    await fill(f, values(t));
    await submit(f);
  };
  const lists = [
    { tab: "branches", thing: "branch", table: "core.branches", name: "Branch", off: "Deactivate",
      add: viaForm("Add branch", (t) => ({ "Branch name": `Branch ${t.tag}` })),
      edit: viaForm("Edit Branch Online", (t) => ({ "Town / city": `Town ${t.tag}` })), edited: (t) => `town='Town ${t.tag}'` },
    { tab: "departments", thing: "department", table: "core.departments", name: "Dept", off: "Deactivate",
      add: viaForm("Add department", (t) => ({ "Department name": `Dept ${t.tag}`, "Short code": t.pick("EON", "EOF") })),
      edit: viaForm("Edit Dept Online", (t) => ({ "Department name": `Dept Online ${t.tag}` })), edited: (t) => `name='Dept Online ${t.tag}'` },
    { tab: "locations", thing: "stock location", table: "core.inventory_locations", name: "Place", off: "Close",
      add: viaForm("Add location", (t) => ({ Type: "Warehouse", Name: `Place ${t.tag}` })),
      edit: viaForm("Rename Place Online", (t) => ({ Name: `Place Online ${t.tag}` })), edited: (t) => `name='Place Online ${t.tag}'` },
  ];
  for (const l of lists) {
    const base = { page: "Branches & setup", who: "ceo", go: `/setup?tab=${l.tab}` };
    await change({ ...base, op: "Create", what: `Add a ${l.thing}`, ui: l.add, db: (t) => count(l.table, `name='${l.name} ${t.tag}'`) });
    await change({ ...base, op: "Update", what: `Edit a ${l.thing}`, offFirst: true, ui: l.edit, db: (t) => count(l.table, l.edited(t)) });
    await change({ ...base, op: "Delete", what: `${l.off} a ${l.thing}`, ui: async (p) => press(row(p, `${l.name} Online`), l.off), db: () => count(l.table, `name like '${l.name} Online%' and not is_active`) });
  }

  const roles = { page: "Branches & setup", who: "ceo", go: "/setup?tab=roles" };
  const pickRole = (p) => p.getByRole("list", { name: "Roles" }).getByRole("button", { name: /Role Online/ }).click();
  const tick = async (p) => {
    await pickRole(p);
    await main(p).locator("label").filter({ hasText: /stock\.view$/ }).getByRole("checkbox").click();
  };
  const granted = "from hr.role_permissions where role_id=(select id from hr.roles where name='Role Online') and permission_code='stock.view'";
  await change({ ...roles, op: "Create", what: "Add a role", ui: viaForm("New role", (t) => ({ "Role name": `Role ${t.tag}` })), db: (t) => count("hr.roles", `name='Role ${t.tag}'`) });
  await change({
    ...roles, op: "Update", what: "Edit a role", offFirst: true,
    ui: async (p, t) => {
      await pickRole(p);
      await set(main(p), "Description", `About ${t.tag}`);
      await press(main(p), "Save");
    },
    db: (t) => count("hr.roles", `description='About ${t.tag}'`),
  });
  await change({ ...roles, op: "Update", what: "Give a role a permission", offFirst: true, ui: tick, db: () => `select count(*) ${granted}` });
  await change({ ...roles, op: "Delete", what: "Take a permission away", ui: tick, db: () => `select 1 - count(*) ${granted}` });
  await change({
    ...roles, op: "Delete", what: "Switch a role off",
    ui: async (p) => {
      await pickRole(p);
      await press(main(p), "Switch role off");
    },
    db: () => count("hr.roles", "name='Role Online' and not is_active"),
  });
}
