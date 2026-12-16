// Sales, daily reports, collections, wholesale, expenses and costs.
import { appears, as, change, count, fill, form, freshWindow, home, main, open, openForm, PHOTO, PIXEL, place, press, record, ref, row, set, settled, signIn, sleep, sql, submit } from "../harness.mjs";
import { PASSWORD } from "../stack.mjs";
import { slip } from "./people.mjs";

export async function selling() {
  const manager = { who: "valencia.manager", keeps: true };
  await change({
    ...manager, page: "Sales", go: "/sales?tab=sell", op: "Create", what: "Ring up a sale",
    ui: async (p, t) => {
      await main(p).getByRole("button", { name: /^Add Penoy/ }).click();
      if (t.off) await press(main(p), "More Penoy");
      await set(form(p, "Cart"), "Cash received", 100);
      await press(form(p, "Cart"), "Complete sale");
    },
    db: (t) => count("core.sales", `created_at >= '${t.since}' and location_id=${place("Valencia store")}`),
  });
  await change({
    ...manager, page: "Sales", go: "/sales?tab=sales", op: "Delete", what: "Return items (reverses a sale)",
    ui: async (p, t) => {
      await press(main(p), `Return items from ${t.pick("SALE-0001", "SALE-0003")}`);
      const f = openForm(main(p));
      await f.locator('input[aria-label^="Can sell again"]').first().fill("1");
      await set(f, "Reason", `Return ${t.tag}`);
      await press(f, "Save return");
    },
    db: (t) => count("core.sale_returns", `reason='Return ${t.tag}'`),
  });
  await change({
    page: "Branch operations", go: "/branch?tab=reports", who: ["valencia.manager", "ceo"], keeps: true, op: "Create", what: "Close the day",
    ui: async (p, t) => {
      await press(main(p), "Close the day");
      const f = form(p, "Close the day");
      if (t.off) await set(f, "Store", "Kalilangan");
      await fill(f, { "Cash counted": 100, Concerns: `Close ${t.tag}` });
      await submit(f);
    },
    db: (t) => count("core.branch_reports", `concerns='Close ${t.tag}'`),
  });

  // The kiosk attendant's and the vendor's phone
  const kiosk = { app: "Phone", page: "Home: Sell", who: "kiosk.attendant", go: "Home" };
  await change({
    ...kiosk, op: "Create", what: "Ring up a sale", keeps: true,
    ui: async (p, t) => {
      await press(p, `More ${t.pick("Penoy", "Cooked balut")}`);
      await set(p, "Cash received", 50);
      await press(p, "Complete sale");
    },
    db: (t) => count("core.sales", `created_at >= '${t.since}' and location_id=${place("Kalilangan public market kiosk")}`),
  });
  await change({
    ...kiosk, op: "Delete", what: "Return a sale",
    ui: async (p, t) => {
      await press(p, "Return a sale");
      if (t.off) return sleep(1_000); // the list of sales itself needs a connection
      await p.getByRole("button", { name: /^Return from/ }).first().click();
      await p.getByRole("button", { name: /^More back/ }).first().click();
      await set(p, "Reason", `Phone return ${t.tag}`);
      await p.getByRole("button", { name: /^Refund ₱/ }).click();
    },
    db: (t) => count("core.sale_returns", `reason='Phone return ${t.tag}'`),
  });
  const deductions = { app: "Phone", page: "Home: Deductions", who: "vendor", go: "Home" };
  await change({
    ...deductions, op: "Create", what: "Add a deduction", keeps: true,
    ui: async (p, t) => {
      await press(p, "Add a deduction");
      await p.getByRole("radio", { name: "Others" }).click();
      await fill(p, { "Amount (₱)": 25, "Description or reason": `Deduction ${t.tag}` });
      await press(p, "Send for approval");
    },
    db: (t) => count("core.vendor_deductions", `description='Deduction ${t.tag}'`),
  });
  await change({
    ...deductions, op: "Update", what: "Add a photo to a deduction", offFirst: true,
    ui: async (p) => {
      const chooser = p.waitForEvent("filechooser");
      await press(p, "Choose photo");
      await (await chooser).setFiles(PHOTO);
      await sleep(1_500);
    },
    db: () => count("core.vendor_deductions", "description like 'Deduction %' and attachment_path is not null"),
  });
  await change({ ...deductions, op: "Delete", what: "Cancel a deduction", ui: async (p) => press(p, "Cancel it"), db: () => count("core.vendor_deductions", "status='cancelled' and description like 'Deduction %'") });

  // A report can be sent once a day: Ana signs in for the first time with HR's slip and sends hers online,
  // Mario sends his without a connection.
  const report = async (p, tag) => {
    for (const left of await p.getByLabel(/^Left, /).all()) await left.fill("1");
    await fill(p, { Cash: 500, "Concerns (optional)": `Report ${tag}` });
    await press(p, "Send report");
  };
  const daily = { app: "Phone", page: "Home: Today's report", op: "Create", what: "Send the daily report" };
  const ana = await freshWindow("Phone");
  await record({ app: "Phone", page: "Choose a new password", op: "Update", what: "First sign-in with HR's temporary password", mode: "Online" }, ana, async () => {
    await signIn(ana, slip.id, slip.password);
    await ana.p.getByText(/HR gave you a temporary password/).waitFor();
    await fill(ana.p, { "New password": PASSWORD, "Type it again": PASSWORD });
    await press(ana.p, "Save password");
    await home(ana).waitFor();
    return "Saved";
  });
  await record({ ...daily, mode: "Online" }, ana, async () => {
    await settled(ana.p);
    await report(ana.p, "Online");
    await appears("core.vendor_reports", "concerns='Report Online'");
    return "Saved";
  });
  await ana.ctx.close();
  await change({ ...daily, who: "vendor", go: "Home", keeps: true, only: "offline", ui: (p, t) => report(p, t.tag), db: (t) => count("core.vendor_reports", `concerns='Report ${t.tag}'`) });
}

/** "Void" next to a payment, with a reason. */
const voidPayment = (table, which, show) => ({
  ui: async (p, t) => {
    if (show) await set(main(p), "Show", show);
    await press(main(p), `Void ${ref(table, which)}`);
    await set(main(p), "Reason", `Void ${t.tag}`);
    await press(main(p), "Void payment");
  },
  db: () => count(table, `${which} and voided_at is not null`),
});

export async function collections() {
  await change({
    app: "Phone", page: "Home: Money picked up", op: "Create", what: "Record money picked up", who: "delivery.driver", go: "Home", keeps: true,
    ui: async (p, t) => {
      await p.getByRole("radio", { name: new RegExp(t.pick("Ana", "Mario")) }).first().click();
      await fill(p, { Cash: 100, "Note (optional)": `Pickup ${t.tag}` });
      await press(p, "Save pickup");
    },
    db: (t) => count("core.driver_collections", `note='Pickup ${t.tag}'`),
  });
  const at = (tab, who) => ({ page: "Collections", who, go: `/collections?tab=${tab}` });
  await change({
    ...at("drivers", "finance.staff"), op: "Update", what: "Take over money from a driver", keeps: true,
    ui: async (p, t) => {
      const name = `Turn over ${ref("core.driver_collections", `note='Pickup ${t.tag}'`)}`;
      await press(main(p), name);
      await set(form(p, name), "Note", `Turned ${t.tag}`);
      await submit(form(p, name));
    },
    db: (t) => count("core.driver_collections", `note='Pickup ${t.tag}' and turned_over_at is not null`),
  });
  await change({
    ...at("day", "finance.staff"), op: "Create", what: "Record money from a vendor", keeps: true,
    ui: async (p, t) => {
      await press(main(p), "Record money from Joan", false);
      const f = openForm(main(p));
      await f.locator('input[aria-label^="Cash from"]').fill("10");
      await f.locator('input[aria-label^="GCash from"]').fill("0");
      await set(f, "Note", `Money ${t.tag}`);
      await submit(f);
    },
    db: (t) => count("core.collections", `note='Money ${t.tag}'`),
  });
  await change({ ...at("day", "finance.supervisor"), op: "Delete", what: "Void a vendor payment", ...voidPayment("core.collections", "note='Money Online'") });
  await change({
    ...at("day", "finance.supervisor"), op: "Update", what: "Settle a shortage", offFirst: true,
    ui: async (p, t) => {
      await press(main(p), "Settle for Joan", false);
      const f = openForm(main(p));
      await f.locator('input[aria-label^="Amount to settle"]').fill("1");
      await set(f, "Reason", `Settled ${t.tag}`);
      await submit(f);
    },
    db: (t) => count("core.settlements", `reason='Settled ${t.tag}'`),
  });
  await change({ ...at("deductions", "finance.supervisor"), op: "Update", what: "Approve a deduction", offFirst: true, ui: async (p) => press(main(p), "Approve DED-0001"), db: () => count("core.vendor_deductions", "ref_no='DED-0001' and status='approved'") });
  await change({
    ...at("branches", "finance.staff"), op: "Create", what: "Record money from a branch", keeps: true,
    ui: async (p, t) => {
      await press(main(p), "Record money from Valencia store", false);
      const f = openForm(main(p));
      await fill(f, { Cash: t.pick(20, 30), GCash: 0, Note: `Branch money ${t.tag}` });
      await submit(f);
    },
    db: (t) => count("core.branch_remittances", `note='Branch money ${t.tag}'`),
  });
  await change({ ...at("branches", "finance.supervisor"), op: "Delete", what: "Void a branch payment", ...voidPayment("core.branch_remittances", "note='Branch money Online'") });
}

const showUnpaid = (p) => set(main(p), "Show", "Not fully paid");

export async function wholesale() {
  const customers = { page: "Wholesale", who: "warehouse.supervisor", go: "/wholesale?tab=customers" };
  const phone = (t) => t.pick("09170001111", "09170002222");
  await change({
    ...customers, op: "Create", what: "Add a customer",
    ui: async (p, t) => {
      await press(main(p), "Add customer");
      await set(form(p, "Add customer"), "Name", `Customer ${t.tag}`);
      await submit(form(p, "Add customer"));
    },
    db: (t) => count("core.wholesale_customers", `name='Customer ${t.tag}'`),
  });
  await change({
    ...customers, op: "Update", what: "Edit a customer", offFirst: true,
    ui: async (p, t) => {
      await press(main(p), "Edit Customer Online");
      await set(form(p, "Edit Customer Online"), "Phone", phone(t));
      await submit(form(p, "Edit Customer Online"));
    },
    db: (t) => count("core.wholesale_customers", `phone='${phone(t)}'`),
  });
  await change({ ...customers, op: "Delete", what: "Stop a customer", ui: async (p) => press(row(p, "Customer Online"), "Stop"), db: () => count("core.wholesale_customers", "name='Customer Online' and not is_active") });

  const orders = { page: "Wholesale", who: "warehouse.supervisor", go: "/wholesale?tab=orders" };
  const order = async (p, note) => {
    await press(main(p), "New order");
    const f = form(p, "New wholesale order");
    await fill(f, { Customer: "Maramag", From: "Production area", "Quantity, Raw balut": 50, Note: note });
    await submit(f);
  };
  await change({ ...orders, op: "Create", what: "Take an order", ui: (p, t) => order(p, `Order ${t.tag}`), db: (t) => count("core.wholesale_orders", `note='Order ${t.tag}'`) });
  await change({
    ...orders, op: "Delete", what: "Cancel an order",
    ui: async (p, t) => {
      await press(main(p), `Cancel ${ref("core.wholesale_orders", "note='Order Online'")}`);
      await set(main(p), "Reason", `Called off ${t.tag}`);
      await press(main(p), "Cancel order");
    },
    db: () => count("core.wholesale_orders", "note='Order Online' and status='cancelled'"),
  });
  const w = await as("Desktop", orders.who); // one more order, to deliver
  await open(w, orders.go);
  await order(w.p, "To deliver");
  await appears("core.wholesale_orders", "note='To deliver'");
  await change({
    ...orders, op: "Update", what: "Mark an order delivered", offFirst: true,
    ui: async (p) => {
      await press(main(p), `Deliver ${ref("core.wholesale_orders", "note='To deliver'")}`);
      await set(main(p), "Received by", "Ben Cruz");
      await press(main(p), "Confirm");
    },
    db: () => count("core.wholesale_orders", "note='To deliver' and status='delivered'"),
  });
  await change({
    ...orders, who: "finance.staff", op: "Create", what: "Record a payment", offFirst: true, before: showUnpaid,
    ui: async (p) => {
      await set(main(p), "Show", "Not fully paid");
      await press(main(p), "Record payment for WSO-0001");
      await fill(form(p, "Payment for WSO-0001"), { Amount: 111, "Paid by": "Cash" });
      await submit(form(p, "Payment for WSO-0001"));
    },
    db: () => count("core.wholesale_payments", "amount=111"),
  });
  await change({ ...orders, who: "finance.supervisor", op: "Delete", what: "Void a wholesale payment", before: showUnpaid, ...voidPayment("core.wholesale_payments", "amount=111", "Not fully paid") });
}

export async function spending() {
  const mine = { page: "Expenses", who: "valencia.manager", go: "/expenses?tab=list" };
  const no = (which) => ref("core.expenses", `description='Expense ${which}'`);
  await change({
    ...mine, op: "Create", what: "Record an expense", keeps: true,
    ui: async (p, t) => {
      await press(main(p), "Record expense");
      const f = form(p, "Record expense");
      await fill(f, { Category: "Chili", "Amount (₱)": 45, "What for": `Expense ${t.tag}`, "No receipt? Say why": "Market stall" });
      await submit(f);
    },
    db: (t) => count("core.expenses", `description='Expense ${t.tag}'`),
  });
  await change({
    ...mine, op: "Update", what: "Attach a receipt", offFirst: true,
    ui: async (p) => p.getByLabel(`Receipt file for ${no("Online")}`).setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: PIXEL }),
    db: () => count("core.expenses", "description='Expense Online' and receipt_path is not null"),
  });
  await change({ ...mine, op: "Delete", what: "Cancel an expense", ui: async (p) => press(main(p), `Cancel ${no("Offline")}`), db: () => count("core.expenses", "description='Expense Offline' and status='cancelled'") });

  const finance = (tab) => ({ page: "Expenses", who: "finance.supervisor", go: `/expenses?tab=${tab}` });
  await change({ ...finance("decide"), op: "Update", what: "Approve an expense", offFirst: true, ui: async (p) => press(main(p), `Approve ${no("Online")}`), db: () => count("core.expenses", "description='Expense Online' and status='approved'") });
  await change({
    ...finance("decide"), op: "Update", what: "Reject an expense", offFirst: true,
    ui: async (p, t) => {
      await press(main(p), "Reject EXP-0001");
      await set(form(p, "Reject EXP-0001"), "Reason", `No ${t.tag}`);
      await submit(form(p, "Reject EXP-0001"));
    },
    db: () => count("core.expenses", "ref_no='EXP-0001' and status='rejected'"),
  });
  await change({
    ...finance("categories"), op: "Create", what: "Add a category",
    ui: async (p, t) => {
      await set(form(p, "Add category"), "Category name", `Category ${t.tag}`);
      await submit(form(p, "Add category"));
    },
    db: (t) => count("core.expense_categories", `name='Category ${t.tag}'`),
  });
  await change({ ...finance("categories"), op: "Delete", what: "Stop using a category", ui: async (p) => press(row(p, "Category Online"), "Stop using"), db: () => count("core.expense_categories", "name='Category Online' and not is_active") });
  const amount = (t) => t.pick(1234, 4321);
  await change({
    ...finance("budget"), op: "Update", what: "Set a budget", offFirst: true,
    ui: async (p, t) => {
      await fill(form(p, "Set budget"), { "Budget category": "Chili", "Budget amount": amount(t) });
      await submit(form(p, "Set budget"));
    },
    db: (t) => count("core.budgets", `amount=${amount(t)}`),
  });

  const [next] = sql("select to_char((now() at time zone 'Asia/Manila') + interval '1 month', 'YYYY-MM')")[0];
  await change({
    ...finance("budget"), op: "Create", what: "Copy last month's budget",
    before: (p) => set(main(p), "Budget month", next),
    ui: async (p) => {
      await set(main(p), "Budget month", next);
      await press(main(p), "Copy last month");
    },
    db: () => `select count(distinct month) from core.budgets where month = '${next}-01'`,
    offFirst: true,
  });

  const costs = (tab) => ({ page: "Costs & profit", who: "ceo", go: `/costs?tab=${tab}`, op: "Update", offFirst: true });
  await change({
    ...costs("rates"), what: "Set a cost rate",
    ui: async (p, t) => {
      await fill(form(p, "Set a rate"), { "Amount (₱)": "0.95", Note: `Rate ${t.tag}` });
      await submit(form(p, "Set a rate"));
    },
    db: (t) => count("core.cost_rates", `note='Rate ${t.tag}'`),
  });
  await change({
    ...costs("pricing"), what: "Keep a price addition",
    ui: async (p) => {
      await set(main(p), "Addition, raw balut (₱)", "5.75");
      await press(main(p), "Keep these additions");
    },
    db: () => count("core.cost_rates", "amount=5.75"),
  });
}
