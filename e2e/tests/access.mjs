// Signing in, roles, passwords, and opening every screen with and without a connection.
import { as, change, count, form, freshWindow, home, id, lines, look, main, menu, open, place, press, record, set, fill, settled, signIn, sleep, sql, TELLS, waiting } from "../harness.mjs";

export async function signingIn() {
  for (const app of ["Desktop", "Phone"]) {
    const w = await freshWindow(app);
    const base = { app, page: "Sign in", op: "Open" };
    await record({ ...base, what: "First sign-in on a new device", mode: "Offline" }, w, async () => {
      await w.p.goto(w.origin);
      await w.ctx.setOffline(true);
      await signIn(w, "coo@demo.local");
      await w.p.getByText(/hasn't been used on this (computer|phone) before/).waitFor();
      return "Needs internet";
    });
    await w.ctx.setOffline(false);
    await record({ ...base, what: "Wrong password", mode: "Online" }, w, async () => {
      await w.p.reload();
      await signIn(w, "coo@demo.local", "not-the-password");
      await w.p.getByText("Wrong login ID or password.").waitFor();
      return "Refused";
    });
    await record({ ...base, what: "Sign in", mode: "Online" }, w, async () => {
      await signIn(w, "coo@demo.local");
      await home(w).waitFor();
      await settled(w.p);
      await sleep(1_500); // the sign-in is kept for offline use once the person's details have loaded
      return "Works";
    });
    const out = async () => {
      if (app === "Desktop") await home(w).click();
      else await menu(w.p, "Sign out");
      await w.p.getByLabel("Password", { exact: true }).waitFor();
    };
    await record({ ...base, what: "Sign out, then sign in again", mode: "Offline" }, w, async () => {
      await w.ctx.setOffline(true);
      await out();
      await signIn(w, "coo@demo.local");
      await home(w).waitFor();
      return "Works";
    });
    await record({ ...base, what: "Wrong password", mode: "Offline" }, w, async () => {
      await out();
      await signIn(w, "coo@demo.local", "not-the-password");
      await w.p.getByText(/wrong/i).first().waitFor();
      if (await home(w).count()) throw new Error("A wrong password opened the app.");
      return "Refused";
    });
    await w.ctx.close();
  }
}

export async function choosingRole() {
  for (const app of ["Desktop", "Phone"]) {
    const w = await freshWindow(app);
    const base = { app, page: "Choose role", op: "Update" };
    const active = () => sql("select r.code from hr.active_roles a join hr.roles r on r.id = a.role_id order by a.chosen_at desc limit 1")[0]?.[0];
    const pick = async (name) => {
      if (app === "Desktop") return w.p.locator("aside select").selectOption({ label: name });
      await w.p.getByLabel("Open menu").click();
      await w.p.getByRole("radio", { name }).click();
    };
    await record({ ...base, what: "Choose a role after signing in", mode: "Online" }, w, async () => {
      await signIn(w, "two.roles@demo.local");
      await w.p.getByText(/Which role are you working as/).waitFor();
      await w.p.getByRole("button", { name: /Production/ }).first().click();
      await home(w).waitFor();
      await sleep(800);
      if (active() !== "production_supervisor") throw new Error(`The server has ${active()}.`);
      return "Saved";
    });
    await record({ ...base, what: "Switch role", mode: "Offline" }, w, async () => {
      await settled(w.p);
      await w.ctx.setOffline(true);
      await pick("Head of Vendors");
      await w.p.getByText(/Connect to the internet to change your role/).waitFor();
      return "Needs internet";
    });
    await w.ctx.setOffline(false);
    await record({ ...base, what: "Switch role", mode: "Online" }, w, async () => {
      await w.p.reload();
      await home(w).waitFor();
      await settled(w.p);
      await pick("Head of Vendors");
      await sleep(2_000);
      if (active() !== "head_of_vendors") throw new Error(`The server still has ${active()}.`);
      return "Saved";
    });
    await w.ctx.close();
  }
}

export async function passwords() {
  await change({
    page: "Change password", op: "Update", what: "Change my password", who: "egg.collector", go: "/password", offFirst: true,
    ui: async (p, t) => {
      await fill(main(p), { "New password": `E2e-${t.tag}-99`, "New password again": `E2e-${t.tag}-99` });
      await press(main(p), "Save new password");
    },
    db: (t) => count("auth.users", `email='egg.collector@demo.local' and encrypted_password = extensions.crypt('E2e-${t.tag}-99', encrypted_password)`),
  });
}

// ---- every screen: [name in the report, the views on it] ----------------------------------------------
const tabs = (path, keys) => keys.map((k) => `${path}?tab=${k}`);
const DESKTOP = () => [
  ["Dashboard", ["/"]],
  ["Employees", ["/employees"]],
  ["Register employee", ["/employees/new"]],
  ["Employee profile", tabs(`/employees/${id("hr.employees", "first_name='Ana'")}`, ["overview", "roles", "requests", "documents"])],
  ["Approvals", ["/approvals", "/approvals?tab=mine", "/approvals?tab=history"]],
  ["Tasks", ["/tasks", "/tasks?scope=assigned", "/tasks?scope=team&show=all"]],
  ["Task detail", [`/tasks/${id("hr.tasks", "ref_no='TASK-0002'")}`]],
  ["Attendance", tabs("/attendance", ["today", "mine", "summary"])],
  ["Decisions", ["/decisions"]],
  ["Decision detail", [`/decisions/${id("core.decisions", "title like '%Maramag%'")}`]],
  ["Products & prices", ["/products", `/products/${id("core.products", "name='Penoy'")}`]],
  ["Stock", tabs("/stock", ["on-hand", "day", "counts", "history"])],
  ["Vendors & kiosks", tabs("/vendors", ["reports", "allocations", "accountability", "performance", "vendors", "kiosks"])],
  ["Sales", tabs("/sales", ["sell", "sales"])],
  ["Branch operations", tabs("/branch", ["reports", "today", "accountability", "performance"])],
  ["Collections", tabs("/collections", ["day", "outstanding", "deductions", "branches", "drivers", "statements"])],
  ["Suppliers", tabs("/suppliers", ["list", "deliveries", "prices", "performance"])],
  ["Production", tabs("/production", ["batches", "cooking", "recovery", "incubators"])],
  ["Logistics", tabs("/logistics", ["deliveries", "orders", "report", "vehicles"])],
  ["Wholesale", tabs("/wholesale", ["orders", "customers", "eggs"])],
  ["Expenses", tabs("/expenses", ["decide", "list", "budget", "categories"])],
  ["Performance", ["/performance"]],
  ["Costs & profit", tabs("/costs", ["batches", "pricing", "branches", "products", "wholesale", "rates"])],
  ["Equipment & supplies", tabs("/equipment", ["equipment", "supplies", "reports"])],
  ["Branches & setup", tabs("/setup", ["branches", "departments", "locations", "roles"])],
  ["Audit trail", ["/audit"]],
  ["My account", ["/account"]],
  ["Change password", ["/password"]],
];
const PHONE = [
  ["Home", "vendor"],
  ["My remittance", "vendor"],
  ["Messages", "vendor"],
  ["Concerns & feedback", "vendor"],
  ["Equipment & supplies", "vendor"],
  ["Approvals", "ceo"],
];

export async function screens() {
  // Nothing saved yet for this screen: it should say so, not load forever.
  const w = await as("Desktop", "coo");
  await record({ app: "Desktop", page: "Bad connection", op: "Open", what: "Open a screen for the first time", mode: "Offline" }, w, async () => {
    await w.ctx.setOffline(true);
    await w.p.getByText(/^Offline/).first().waitFor({ timeout: 12_000 });
    await w.p.evaluate(() => (location.hash = "/suppliers?tab=deliveries"));
    await sleep(350);
    if (!(await settled(w.p))) throw new Error("Shows a spinner for as long as there is no connection, without saying why.");
    return "Says it needs internet";
  });
  await w.ctx.setOffline(false);
  // The demo company is owed money for one order. This list was never opened with a connection.
  const f = await as("Desktop", "finance.staff");
  await open(f, "/wholesale?tab=orders");
  await record({ app: "Desktop", page: "Bad connection", op: "Open", what: "Choose a filter for the first time", mode: "Offline" }, f, async () => {
    if (sql("select count(*) from core.v_wholesale_orders where balance > 0")[0][0] === "0") throw new Error("The test is wrong: nobody owes anything.");
    await f.ctx.setOffline(true);
    await f.p.getByText(/^Offline/).first().waitFor({ timeout: 12_000 });
    const shown = await lines(f.p);
    await set(main(f.p), "Show", "Not fully paid");
    await sleep(1_500);
    if ([...(await lines(f.p))].some((l) => !shown.has(l) && TELLS.test(l))) return "Says it needs internet";
    throw new Error('Wholesale: after choosing "Not fully paid", the list of the previous filter stays on screen as if it were the answer.');
  });
  await f.ctx.setOffline(false);
  for (const [page, views] of DESKTOP()) await look({ page, who: "ceo", views });
  for (const [page, who] of PHONE) await look({ app: "Phone", page, who, views: [page] });
}

// ---- what can go wrong with a bad connection -----------------------------------------------------------
export async function badConnection() {
  const w = await as("Desktop", "valencia.manager");
  const { p, ctx } = w;
  const base = { app: "Desktop", page: "Bad connection", op: "Update", mode: "Offline" };
  const say = async (text) => {
    await p.getByRole("button", { name: /^Open chat/ }).click();
    await p.getByLabel("Chat sections").getByRole("button", { name: /^Messages/ }).click();
    await p.getByLabel("Chat", { exact: true }).getByRole("button", { name: /Valencia team/ }).first().click();
    await set(form(p, "Send message"), "Message", text);
    await press(form(p, "Send message"), "Send");
  };
  await record({ ...base, what: "Close the app with unsent changes, reopen it, reconnect" }, w, async () => {
    await open(w, "/");
    await ctx.setOffline(true);
    for (const n of [1, 2, 3]) {
      await say(`Kept ${n}`);
      await p.reload();
      await home(w).waitFor();
    }
    if ((await waiting(p)) !== 3) throw new Error(`${await waiting(p)} of 3 changes survived reopening the app.`);
    await ctx.setOffline(false);
    for (let i = 0; i < 60 && (await waiting(p)); i++) await sleep(250);
    const got = sql("select body from core.messages where body like 'Kept %' order by created_at, id").map((r) => r[0]).join();
    if (got !== "Kept 1,Kept 2,Kept 3") throw new Error(`The server has: ${got || "nothing"}.`);
    return "All sent once, in order";
  });
  await record({ ...base, what: "The server refuses an offline sale (sold out meanwhile)" }, w, async () => {
    await open(w, "/sales?tab=sell");
    await ctx.setOffline(true);
    await main(p).getByRole("button", { name: /^Add Penoy/ }).click();
    await set(form(p, "Cart"), "Cash received", 100);
    // Meanwhile somebody else sold the last ones.
    sql(`update core.stock_balances set qty = 0 where location_id = ${place("Valencia store")} and product_id = (select id from core.products where name = 'Penoy')`);
    await press(form(p, "Cart"), "Complete sale");
    await sleep(800);
    await ctx.setOffline(false);
    await p.getByText(/1 change wasn't saved/).click({ timeout: 15_000 });
    await p.getByText(/then refused by the server/).waitFor();
    return "The person is told why";
  });
  await record({ ...base, what: "The server's answer is lost, so the app sends it again" }, w, async () => {
    let cut = true;
    await ctx.route(/rpc\/run_once/, async (route) => {
      if (!cut) return route.fallback();
      cut = false;
      await route.fetch(); // the server saves it...
      await route.abort(); // ...but the app never hears back
    });
    await open(w, "/");
    await say("Only once");
    for (let i = 0; i < 80 && (await waiting(p)); i++) await sleep(250);
    await ctx.unroute(/rpc\/run_once/);
    const n = sql("select count(*) from core.messages where body = 'Only once'")[0][0];
    if (cut || n !== "1") throw new Error(`Saved ${n} times.`);
    return "Saved once";
  });
}
