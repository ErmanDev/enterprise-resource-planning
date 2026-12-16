// Suppliers, production, stock, dispatches and vendors.
import { appears, as, change, count, fill, form, main, open, openForm, press, ref, row, set, submit } from "../harness.mjs";

export async function eggs() {
  const list = { page: "Suppliers", who: "procurement.supervisor", go: "/suppliers" };
  const supplierForm = (button, values) => async (p, t) => {
    await press(main(p), button);
    const f = openForm(main(p));
    await fill(f, values(t));
    await submit(f);
  };
  await change({ ...list, op: "Create", what: "Add a supplier", ui: supplierForm("Add supplier", (t) => ({ "Supplier name": `Supplier ${t.tag}` })), db: (t) => count("core.suppliers", `name='Supplier ${t.tag}'`) });
  await change({ ...list, op: "Update", what: "Edit a supplier", offFirst: true, ui: supplierForm("Edit Supplier Online", (t) => ({ Town: `Town ${t.tag}` })), db: (t) => count("core.suppliers", `town='Town ${t.tag}'`) });
  await change({ ...list, op: "Delete", what: "Deactivate a supplier", ui: async (p) => press(row(p, "Supplier Online"), "Deactivate"), db: () => count("core.suppliers", "name='Supplier Online' and not is_active") });
  await change({
    page: "Suppliers", op: "Create", what: "Receive an egg delivery", who: "warehouse.supervisor", go: "/suppliers?tab=deliveries",
    ui: async (p, t) => {
      await press(main(p), "Receive delivery");
      const f = form(p, "Receive delivery");
      await fill(f, { Supplier: "Pangantucan", "Received at": "Main warehouse", "Delivered, Fresh duck egg": 200, "Broken, Fresh duck egg": 2, Note: `Delivery ${t.tag}` });
      await press(f, "Save delivery");
    },
    db: (t) => count("core.deliveries", `note='Delivery ${t.tag}'`),
  });
  await change({
    page: "Suppliers", op: "Update", what: "Fill in what a delivery cost", who: "ceo", go: "/suppliers?tab=deliveries", offFirst: true,
    ui: async (p) => {
      await press(main(p), `Fill in cost, ${ref("core.deliveries", "note='Delivery Online'")} Fresh duck egg`);
      await set(main(p), "Cost per egg", "8.25");
      await press(main(p), "Save");
    },
    db: () => count("core.delivery_lines l join core.deliveries d on d.id = l.delivery_id", "d.note='Delivery Online' and l.unit_cost=8.25"),
  });
  await change({
    page: "Suppliers", op: "Update", what: "Set an agreed price", who: "ceo", go: "/suppliers?tab=prices", offFirst: true,
    ui: async (p, t) => {
      await set(main(p), "Supplier", "Pangantucan");
      await fill(form(p, "Set price"), { "Price per egg": "8.10", Reason: `Agreed ${t.tag}` });
      await submit(form(p, "Set price"));
    },
    db: (t) => count("core.supplier_prices", `note='Agreed ${t.tag}'`),
  });

  const incubators = { page: "Production", who: "production.supervisor", go: "/production?tab=incubators" };
  const batches = { page: "Production", who: "production.staff", go: "/production?tab=batches" };
  await change({
    ...incubators, op: "Create", what: "Add an incubator",
    ui: async (p, t) => {
      await fill(form(p, "Add incubator"), { Name: `Incubator ${t.tag}`, Capacity: 500 });
      await submit(form(p, "Add incubator"));
    },
    db: (t) => count("core.incubators", `name='Incubator ${t.tag}'`),
  });
  await change({
    ...batches, op: "Create", what: "Load eggs into an incubator",
    ui: async (p, t) => {
      await press(main(p), "Load eggs");
      const f = form(p, "Load eggs");
      await fill(f, { Incubator: "Incubator 2", Supplier: "Dalisay", "Eggs taken from": "Main warehouse", "Eggs loaded": 50, Note: `Batch ${t.tag}` });
      await submit(f);
    },
    db: (t) => count("core.incubation_batches", `note='Batch ${t.tag}'`),
  });
  const loaded = () => ref("core.incubation_batches", "note='Batch Online'");
  await change({
    ...batches, op: "Update", what: "Record first candling", offFirst: true,
    before: (p) => press(main(p), `First candling, ${loaded()}`),
    ui: async (p, t) => {
      await press(main(p), `First candling, ${loaded()}`);
      const f = form(p, `First candling, ${loaded()}`);
      await fill(f, { Balut: 45, Penoy: 3, "Damaged or rejected": 2, Note: `First ${t.tag}` });
      await submit(f);
    },
    db: (t) => count("core.candlings", `note='First ${t.tag}'`),
  });
  await change({
    ...batches, op: "Update", what: "Record final candling", offFirst: true,
    ui: async (p, t) => {
      await press(main(p), "Final candling, BAT-0001");
      const f = form(p, "Final candling, BAT-0001");
      await fill(f, { "Final good balut": 880, "More penoy found": 3, "More damaged or rejected": 20, Note: `Candled ${t.tag}` });
      await submit(f);
    },
    db: (t) => count("core.harvests", `note='Candled ${t.tag}'`),
  });
  await change({
    page: "Production", op: "Create", what: "Record cooking", who: "cooking.staff", go: "/production?tab=cooking",
    ui: async (p, t) => {
      await press(main(p), "Record cooking");
      const f = form(p, "Record cooking");
      await fill(f, { "Raw balut from": "Production area", "Cooked at": "Cooking area", "Raw balut in": 60, "Cooked balut out": 58, Note: `Pot ${t.tag}` });
      await submit(f);
    },
    db: (t) => count("core.cookings", `note='Pot ${t.tag}'`),
  });
  await change({ ...incubators, op: "Delete", what: "Take an incubator out of use", ui: async (p) => press(row(p, "Incubator Online"), "Take out of use"), db: () => count("core.incubators", "name='Incubator Online' and not is_active") });
}

export async function stock() {
  const base = { page: "Stock", who: "warehouse.supervisor", go: "/stock", keeps: true };
  const movement = (type, qty, note) => async (p, t) => {
    await press(main(p), "Record stock");
    const f = openForm(main(p));
    await fill(f, { Type: type, Location: "Main warehouse", "Product 1": "Penoy", "Quantity 1": qty, Note: `${note} ${t.tag}` });
    await submit(f);
  };
  await change({ ...base, op: "Create", what: "Record damaged stock", ui: movement("Damage", 1, "Damaged"), db: (t) => count("core.stock_movements", `note='Damaged ${t.tag}'`) });
  await change({ ...base, op: "Update", what: "Correct stock (adjustment)", ui: movement("Adjust", -1, "Adjusted"), db: (t) => count("core.stock_movements", `note='Adjusted ${t.tag}'`) });
  await change({
    ...base, op: "Create", what: "Physical count",
    ui: async (p, t) => {
      await press(main(p), "Count stock");
      const f = openForm(main(p));
      await set(f, "Location", "Main warehouse");
      const counted = f.locator('input[aria-label^="Counted"]');
      await counted.first().waitFor();
      for (const box of await counted.all()) await box.fill("75");
      await set(f, "Note", `Count ${t.tag}`);
      await submit(f);
    },
    db: (t) => count("core.stock_counts", `note='Count ${t.tag}'`),
  });
}

const STORE = "Valencia store", ANA = "Ana Lopez", MARIO = "Mario Castro";
const dispatchNo = (note) => ref("core.dispatches", `note='${note}'`);
const allocate = async (p, to, qty, note) => {
  await press(main(p), "Allocate stock");
  const f = form(p, "Allocate stock");
  await fill(f, { "Vendor or kiosk": to, "Take the stock from": STORE, "Allocate, Cooked balut": qty, Note: note });
  await submit(f);
};

export async function dispatches() {
  const logistics = { page: "Logistics", who: "warehouse.supervisor", go: "/logistics" };
  await change({
    ...logistics, op: "Create", what: "Prepare a dispatch",
    ui: async (p, t) => {
      await press(main(p), "New dispatch");
      const f = form(p, "New dispatch");
      await fill(f, { From: "Cooking area", To: STORE, Driver: "Tony Lim", "Quantity, Cooked balut": 3, Note: `Dispatch ${t.tag}` });
      await submit(f);
    },
    db: (t) => count("core.dispatches", `note='Dispatch ${t.tag}'`),
  });
  await change({
    ...logistics, op: "Update", what: "Release a dispatch", offFirst: true,
    ui: async (p) => press(main(p), `Release ${dispatchNo("Dispatch Online")}`),
    db: () => count("core.dispatches", "note='Dispatch Online' and status='dispatched'"),
  });
  await change({
    app: "Phone", page: "Home: My deliveries", op: "Update", what: "Hand over a delivery", who: "delivery.driver", go: "Home", keeps: true,
    ui: async (p) => press(p, "Handed over"),
    db: (t) => count("core.dispatches", `driver_done_at >= '${t.since}'`),
  });
  await change({
    ...logistics, op: "Delete", what: "Cancel a dispatch",
    ui: async (p, t) => {
      await press(main(p), "Cancel DSP-0006");
      await set(main(p), "Reason", `Cancelled ${t.tag}`);
      await press(main(p), "Cancel it");
    },
    db: () => count("core.dispatches", "ref_no='DSP-0006' and status='cancelled'"),
  });
  await change({
    ...logistics, go: "/logistics?tab=orders", op: "Update", what: "Release a wholesale order", offFirst: true,
    ui: async (p) => press(main(p), "Release WSO-0002"),
    db: () => count("core.wholesale_orders", "ref_no='WSO-0002' and status='delivered'"),
  });
  const plate = (t) => t.pick("E2E 1001", "E2E 1002");
  await change({
    ...logistics, go: "/logistics?tab=vehicles", op: "Create", what: "Add a vehicle",
    ui: async (p, t) => {
      await set(main(p), "Plate number", plate(t));
      await press(main(p), "Add vehicle");
    },
    db: (t) => count("core.vehicles", `plate_no='${plate(t)}'`),
  });
  await change({ ...logistics, go: "/logistics?tab=vehicles", op: "Delete", what: "Take a vehicle out of use", ui: async (p) => press(row(p, "E2E 1001"), "Take out of use"), db: () => count("core.vehicles", "plate_no='E2E 1001' and not is_active") });

  const vendors = { page: "Vendors & kiosks", who: "head.of.vendors" };
  await change({ ...vendors, go: "/vendors?tab=allocations", op: "Create", what: "Allocate stock to a vendor", keeps: true, ui: (p, t) => allocate(p, MARIO, 6, `Allocation ${t.tag}`), db: (t) => count("core.dispatches", `note='Allocation ${t.tag}'`) });
  await change({
    ...vendors, go: "/vendors?tab=vendors", op: "Update", what: "Edit a selling area", offFirst: true,
    ui: async (p, t) => {
      await row(p, "Ana Lopez").getByRole("button", { name: /^Edit/ }).click();
      await main(p).locator('input[aria-label^="Selling area"]').fill(`Area ${t.tag}`);
      await press(main(p), "Save");
    },
    db: (t) => count("core.inventory_locations", `area='Area ${t.tag}'`),
  });
  await change({
    ...vendors, go: "/vendors?tab=reports", op: "Update", what: "Check damage and returns", offFirst: true,
    ui: async (p, t) => {
      const name = "Check damage and returns, VDR-0001";
      await press(main(p), name);
      await set(form(p, name), "Reason", `Checked ${t.tag}`);
      await submit(form(p, name));
    },
    db: () => count("core.vendor_reports", "ref_no='VDR-0001' and reviewed_at is not null"),
  });

  // Five more allocations to receive or reject, made the same way (not counted as tests).
  const hov = await as("Desktop", "head.of.vendors");
  for (const [to, note] of [[ANA, "Receive Offline"], [ANA, "Reject Online"], [ANA, "Reject Offline"], [MARIO, "Phone reject Online"], [MARIO, "Phone reject Offline"]]) {
    await open(hov, "/vendors?tab=allocations");
    await allocate(hov.p, to, 2, note);
    await appears("core.dispatches", `note='${note}'`);
  }
  const received = (t) => t.pick("Dispatch Online", "Receive Offline");
  const refused = "status not in ('assigned','dispatched','received')";
  await change({
    page: "Logistics", op: "Update", what: "Receive a delivery", who: "valencia.manager", go: "/logistics", keeps: true,
    ui: async (p, t) => {
      const name = `Receive ${dispatchNo(received(t))}`;
      await press(main(p), name);
      await press(form(p, name), "Confirm received");
    },
    db: (t) => count("core.dispatches", `note='${received(t)}' and status='received'`),
  });
  await change({
    page: "Logistics", op: "Delete", what: "Reject a delivery", who: "valencia.manager", go: "/logistics", keeps: true,
    ui: async (p, t) => {
      const name = `Receive ${dispatchNo(`Reject ${t.tag}`)}`;
      await press(main(p), name);
      await set(form(p, name), "Note", "Not ours");
      await press(form(p, name), "Reject everything");
    },
    db: (t) => count("core.dispatches", `note='Reject ${t.tag}' and ${refused}`),
  });
  const goodsCard = (p, note) => p.locator("div").filter({ hasText: dispatchNo(note) }).filter({ has: p.getByRole("button", { name: "Confirm received" }) }).last();
  const phone = { app: "Phone", page: "Home: Goods coming to you", who: "vendor", go: "Home", keeps: true };
  await change({ ...phone, op: "Update", what: "Receive goods", ui: async (p, t) => {
    const card = goodsCard(p, `Allocation ${t.tag}`);
    await card.getByLabel(/how many arrived/).first().fill("6");
    await press(card, "Confirm received");
  }, db: (t) => count("core.dispatches", `note='Allocation ${t.tag}' and status='received'`) });
  await change({
    ...phone, op: "Delete", what: "Reject goods",
    ui: async (p, t) => {
      await press(goodsCard(p, `Phone reject ${t.tag}`), "Reject the delivery");
      await set(p, "Why are you rejecting it?", "Wrong vendor");
      await press(p, "Reject all");
    },
    db: (t) => count("core.dispatches", `note='Phone reject ${t.tag}' and ${refused}`),
  });
}
