// Equipment and supplies, messages, announcements and concerns.
import { change, count, fill, form, main, openForm, person, PIXEL, press, ref, row, set, sleep, submit } from "../harness.mjs";

export async function equipment() {
  const gear = (tab) => ({ page: "Equipment & supplies", who: "warehouse.supervisor", go: `/equipment?tab=${tab}` });
  const no = () => ref("core.equipment", "name='Gear Online'");
  const viaForm = (button, name, values) => async (p, t) => {
    await press(main(p), button());
    await fill(form(p, name()), values(t));
    await submit(form(p, name()));
  };
  const add = () => "Add equipment", edit = () => `Edit ${no()}`, dispose = () => `Dispose of ${no()}`, supply = () => "Add supply";
  await change({ ...gear("equipment"), op: "Create", what: "Add equipment", ui: viaForm(add, add, (t) => ({ Name: `Gear ${t.tag}` })), db: (t) => count("core.equipment", `name='Gear ${t.tag}'`) });
  await change({ ...gear("equipment"), op: "Update", what: "Edit equipment", offFirst: true, ui: viaForm(edit, edit, (t) => ({ Note: `Gear note ${t.tag}` })), db: (t) => count("core.equipment", `note='Gear note ${t.tag}'`) });
  await change({ ...gear("equipment"), op: "Delete", what: "Dispose of equipment", ui: viaForm(dispose, dispose, () => ({ "Disposal reason": "Sold for parts" })), db: () => count("core.equipment", "name='Gear Online' and status='disposed'") });
  await change({ ...gear("supplies"), op: "Create", what: "Add a supply", ui: viaForm(supply, supply, (t) => ({ Name: `Supply ${t.tag}`, Unit: "pcs", "Reorder when at or below": 5 })), db: (t) => count("core.supplies", `name='Supply ${t.tag}'`) });
  await change({
    ...gear("supplies"), op: "Update", what: "Record supplies received", offFirst: true,
    ui: async (p, t) => {
      await row(p, "Supply Online").getByRole("button", { name: /Supply Online/ }).first().click();
      const f = openForm(main(p));
      await fill(f, { Quantity: 12, Note: `Came in ${t.tag}` });
      await submit(f);
    },
    db: (t) => count("core.supply_movements", `note='Came in ${t.tag}'`),
  });
  const report = () => "Report a problem";
  await change({ ...gear("reports"), who: "valencia.manager", op: "Create", what: "Report a problem", keeps: true, ui: viaForm(report, report, (t) => ({ Details: `Problem ${t.tag}` })), db: (t) => count("core.equipment_reports", `description='Problem ${t.tag}'`) });
  await change({ ...gear("reports"), who: "coo", op: "Update", what: "Approve a request", offFirst: true, ui: async (p) => press(main(p), "Approve EQR-0001"), db: () => count("core.equipment_reports", "ref_no='EQR-0001' and status='approved'") });
  const resolve = () => `Resolve ${ref("core.equipment_reports", "description='Problem Online'")}`;
  await change({ ...gear("reports"), who: "valencia.manager", op: "Update", what: "Resolve a report", offFirst: true, ui: viaForm(resolve, resolve, (t) => ({ "What was done": `Fixed ${t.tag}` })), db: () => count("core.equipment_reports", "description='Problem Online' and status='resolved'") });
  await change({
    app: "Phone", page: "Equipment & supplies", op: "Create", what: "Report a problem", who: "vendor", go: "Equipment & supplies", keeps: true,
    ui: async (p, t) => {
      await press(p, "Report a problem");
      await set(p, "Details", `Phone problem ${t.tag}`);
      await press(p, "Send to manager");
    },
    db: (t) => count("core.equipment_reports", `description='Phone problem ${t.tag}'`),
  });
}

// ---- the chat window on the desktop ---------------------------------------------------------------------
const chat = (p) => p.getByLabel("Chat", { exact: true });
async function openChat(p, tab, item) {
  await p.getByRole("button", { name: /^Open chat/ }).click();
  await p.getByLabel("Chat sections").getByRole("button", { name: new RegExp(`^${tab}`) }).click();
  await sleep(400);
  if (item) await chat(p).getByRole("button", { name: new RegExp(item) }).first().click();
}
const CLOCK = "Clock in on the phone from Monday"; // the CEO's announcement in the demo company
const acknowledged = (first) => count("core.announcement_acks a join core.announcements n on n.id=a.announcement_id", `a.employee_id=${person(first)} and n.title='${CLOCK}'`);

export async function messages() {
  const base = { page: "Chat: Messages", who: "hr", go: "/", op: "Create" };
  await change({
    ...base, what: "Start a conversation", keeps: true,
    ui: async (p, t) => {
      await openChat(p, "Messages");
      await press(chat(p), "New");
      const name = t.pick("Leo Bautista", "Liza Navarro");
      await set(chat(p), "Find a colleague", name);
      await chat(p).getByText(name).click();
      await set(form(p, "New message"), "Message", `Hello ${t.tag}`);
      await submit(form(p, "New message"));
    },
    db: (t) => count("core.messages", `body='Hello ${t.tag}'`),
  });
  await change({
    ...base, what: "Send a message", keeps: true,
    ui: async (p, t) => {
      await openChat(p, "Messages", "Leo Bautista");
      await set(form(p, "Send message"), "Message", `Again ${t.tag}`);
      await press(form(p, "Send message"), "Send");
    },
    db: (t) => count("core.messages", `body='Again ${t.tag}'`),
  });
  await change({
    ...base, what: "Send a photo", offFirst: true,
    ui: async (p, t) => {
      await openChat(p, "Messages", "Leo Bautista");
      await chat(p).locator('input[type="file"]').first().setInputFiles({ name: `${t.tag}.png`, mimeType: "image/png", buffer: PIXEL });
      await press(form(p, "Send message"), "Send");
    },
    db: (t) => count("core.messages", `attachment_name like '${t.tag}%'`),
  });
  // Offline nothing is marked: the app marks a message only once it has loaded it.
  const read = { op: "Update", what: "Read a message (marks it as read)", only: "online" };
  const readNow = (first) => (t) => count("core.conversation_members", `employee_id=${person(first)} and last_read_at >= '${t.since}'`);
  await change({ page: "Chat: Messages", who: "finance.supervisor", go: "/", ...read, ui: (p) => openChat(p, "Messages", "Rosa Aquino"), db: readNow("Joy") });
  await change({ app: "Phone", page: "Messages", who: "delivery.driver", go: "Messages", ...read, ui: (p) => p.getByRole("button", { name: /^Valencia team/ }).first().click(), db: readNow("Tony") });
  const phone = { app: "Phone", page: "Messages", who: "vendor", go: "Messages", op: "Create", keeps: true };
  const write = async (p, text) => {
    await set(p, "Message", text);
    await press(p, "Send");
  };
  await change({
    ...phone, what: "Start a conversation",
    ui: async (p, t) => {
      await press(p, "New message");
      await p.getByRole("button", { name: new RegExp(t.pick("Pedro Reyes", "Maria Santos")) }).last().click();
      await write(p, `Phone hello ${t.tag}`);
    },
    db: (t) => count("core.messages", `body='Phone hello ${t.tag}'`),
  });
  await change({
    ...phone, what: "Send a message",
    ui: async (p, t) => {
      await p.getByRole("button", { name: /^Juan Dela Cruz/ }).first().click();
      await write(p, `Phone again ${t.tag}`);
    },
    db: (t) => count("core.messages", `body='Phone again ${t.tag}'`),
  });
}

export async function announcements() {
  const base = { page: "Chat: Announcements", who: "ceo", go: "/" };
  await change({
    ...base, op: "Create", what: "Post an announcement",
    ui: async (p, t) => {
      await openChat(p, "Announcements");
      await press(chat(p), "Post");
      await fill(form(p, "Post announcement"), { Title: `News ${t.tag}`, Message: "Test announcement" });
      await submit(form(p, "Post announcement"));
    },
    db: (t) => count("core.announcements", `title='News ${t.tag}'`),
  });
  await change({
    ...base, who: ["hr", "coo"], op: "Update", what: "Acknowledge an announcement", keeps: true,
    before: (p) => openChat(p, "Announcements"),
    ui: async (p) => {
      await openChat(p, "Announcements");
      await press(chat(p), `Acknowledge ${ref("core.announcements", `title='${CLOCK}'`)}`);
    },
    db: (t) => acknowledged(t.pick("Maria", "Rosa")),
  });
  await change({
    app: "Phone", page: "Home: Announcements", op: "Update", what: "Acknowledge an announcement", who: ["delivery.driver", "production.staff"], go: "Home", keeps: true,
    ui: async (p) => press(p.locator("div").filter({ hasText: CLOCK }).filter({ has: p.getByRole("button", { name: "Acknowledge" }) }).last(), "Acknowledge"),
    db: (t) => acknowledged(t.pick("Tony", "Jun")),
  });
  await change({
    ...base, op: "Delete", what: "Take down an announcement",
    ui: async (p) => {
      await openChat(p, "Announcements");
      await set(chat(p), "Show", "Posted");
      await press(chat(p), `Take down ${ref("core.announcements", "title='News Online'")}`);
      await press(chat(p), "Take down");
    },
    db: () => count("core.announcements", "title='News Online' and taken_down_at is not null"),
  });
}

export async function concerns() {
  const base = { page: "Chat: Concerns", who: "valencia.manager", go: "/" };
  await change({
    ...base, who: "warehouse.supervisor", op: "Create", what: "Raise a concern", keeps: true,
    ui: async (p, t) => {
      await openChat(p, "Concerns");
      await press(chat(p), "Raise");
      await fill(form(p, "Raise a concern"), { Subject: `Concern ${t.tag}`, Details: "Test concern" });
      await submit(form(p, "Raise a concern"));
    },
    db: (t) => count("core.concerns", `subject='Concern ${t.tag}'`),
  });
  await change({
    ...base, op: "Update", what: "Answer a concern", keeps: true,
    ui: async (p, t) => {
      await openChat(p, "Concerns", "Eggs arrive late");
      await set(chat(p), "Answer", `Answer ${t.tag}`);
      await press(chat(p), "Answer");
    },
    db: (t) => count("core.concern_replies", `body='Answer ${t.tag}'`),
  });
  await change({
    ...base, op: "Update", what: "Resolve a concern", offFirst: true,
    ui: async (p, t) => {
      await openChat(p, "Concerns", "Eggs arrive late");
      await press(chat(p), "Resolve");
      await set(chat(p), "What was decided or done", `Resolved ${t.tag}`);
      await press(chat(p), "Resolve");
    },
    db: (t) => count("core.concerns", `resolution_note='Resolved ${t.tag}'`),
  });
  const phone = { app: "Phone", page: "Concerns & feedback", who: "vendor", go: "Concerns & feedback", keeps: true };
  await change({
    ...phone, op: "Create", what: "Raise a concern",
    ui: async (p, t) => {
      await press(p, "Raise a concern or feedback");
      await fill(p, { Subject: `Phone concern ${t.tag}`, Details: "Test" });
      await press(p, "Send to management");
    },
    db: (t) => count("core.concerns", `subject='Phone concern ${t.tag}'`),
  });
  await change({
    ...phone, op: "Update", what: "Answer my concern",
    ui: async (p, t) => {
      await p.getByRole("button", { name: /^Phone concern Online/ }).click();
      await p.getByLabel(/^(Your answer|Not sorted)/).fill(`Phone answer ${t.tag}`);
      await press(p, "Send answer");
    },
    db: (t) => count("core.concern_replies", `body='Phone answer ${t.tag}'`),
  });
}
