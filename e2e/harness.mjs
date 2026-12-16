// Drives the real desktop and phone apps in a browser. Both are served from the built files on disk, the way
// the installed apps carry their own screens, so "offline" cuts the server off but the app can still be opened.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";
import { DESKTOP, PHONE } from "./build.mjs";
import { API, PASSWORD, root, sql, work } from "./stack.mjs";

export { sleep, sql };
export const shots = join(work, "shots");

const APPS = {
  Desktop: { origin: "http://localhost:4601", dir: DESKTOP, viewport: { width: 1366, height: 900 } },
  Phone: { origin: "http://localhost:4602", dir: PHONE, viewport: { width: 412, height: 915 } },
};
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json" };

/** Every check that ran: { app, page, op, what, mode, ok, outcome, detail, ms, shot } */
export const results = [];
/** Every change the server accepted from an app, e.g. "Desktop record_sale" or "Desktop POST products". */
export const sent = new Set();
function note(app, request) {
  const [, rpc, table] = request.url().match(/\/rest\/v1\/(?:rpc\/(\w+)|(\w+))/) ?? [];
  if (rpc === "run_once") sent.add(`${app} ${request.postDataJSON().p_fn.split(".")[1]}`);
  else if (rpc) sent.add(`${app} ${rpc}`);
  else if (table && request.method() !== "GET") sent.add(`${app} ${request.method()} ${table}`);
}

// node run.mjs --quick --what "photo|budget": only the changes with such a name, while writing tests
const ONLY = process.argv.includes("--what") && new RegExp(process.argv[process.argv.indexOf("--what") + 1], "i");

let browser;
const windows = new Map();

export async function start() {
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  // The apps come from disk and the server from 127.0.0.1; Chrome would treat that as a website reaching into this computer.
  browser = await chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests"] });
}
export const stop = () => browser.close();

/** A new app window with nothing stored in it. `trouble` collects crashes and server errors. */
export async function freshWindow(app) {
  const { origin, dir, viewport } = APPS[app];
  const ctx = await browser.newContext({ viewport, timezoneId: "Asia/Manila", locale: "en-PH" });
  ctx.setDefaultTimeout(8_000);
  const trouble = [];
  // The only two addresses that exist: the app's own files, and the test server. Anything else is refused.
  await ctx.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      const file = join(dir, decodeURIComponent(url.pathname));
      const hit = existsSync(file) && statSync(file).isFile() ? file : join(dir, "index.html");
      return route.fulfill({ body: readFileSync(hit), contentType: TYPES[extname(hit)] ?? "application/octet-stream" });
    }
    if (url.origin === API) return route.continue();
    trouble.push(`tried to reach ${url.origin}`);
    return route.abort();
  });
  // Reopening a window a second after it was closed would show what it loaded a second ago (the desktop trusts that
  // for 30 seconds). Here every opening counts as a later one: saved copies show first, then everything loads again.
  await ctx.addInitScript(() => {
    for (const k of Object.keys(localStorage)) if (k.endsWith(":cache") && k.startsWith("ibms:")) localStorage.setItem(k, localStorage.getItem(k).replace(/"dataUpdatedAt":\d+/g, '"dataUpdatedAt":1'));
  });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => trouble.push(`crash: ${e.message}`));
  p.on("response", (r) => {
    if (r.ok()) note(app, r.request());
    if (r.status() >= 500) trouble.push(`server error ${r.status()} on ${new URL(r.url()).pathname}`);
  });
  p.on("dialog", (d) => void d.accept());
  return { app, ctx, p, trouble, origin };
}

export async function signIn(w, login, password = PASSWORD) {
  if (!w.p.url().startsWith(w.origin)) await w.p.goto(w.origin);
  await w.p.getByLabel("Login ID", { exact: w.app === "Phone" }).fill(login);
  await w.p.getByLabel("Password", { exact: true }).fill(password);
  await w.p.getByRole("button", { name: "Sign in", exact: true }).click();
}
export const home = (w) => (w.app === "Desktop" ? w.p.getByRole("button", { name: "Log out" }) : w.p.getByLabel("Open menu"));

/** This person's app, signed in. Kept open for the whole run, like a real device. */
export async function as(app, who) {
  const key = `${app}:${who}`;
  if (!windows.has(key)) {
    const w = await freshWindow(app);
    await signIn(w, `${who}@demo.local`);
    if (who === "two.roles") await w.p.getByRole("button", { name: /Production/ }).first().click();
    await home(w).waitFor();
    windows.set(key, w);
  }
  return windows.get(key);
}

/** Windows that came up with a damaged script and had to be opened again. */
export const damaged = [];
/** Opens a screen from scratch, with a working connection. */
export async function open(w, path) {
  await w.ctx.setOffline(false);
  await w.p.goto(`${w.origin}/${w.app === "Desktop" ? `#${path}` : ""}`);
  if (w.app === "Desktop") await w.p.reload(); // the phone has no address per screen: going there already reloaded it
  await home(w).waitFor().catch(async (e) => {
    // Now and then the browser receives one wrong letter in the app's script ("nuul" for "null") and can't start it.
    // Opened again it works; a crash of the app itself would happen the second time too.
    const crash = w.trouble.find((x) => x.startsWith("crash:"));
    if (!crash) throw e;
    damaged.push(crash);
    w.trouble.length = 0;
    await w.p.reload();
    await home(w).waitFor();
  });
  if (w.app === "Phone" && path !== "Home") await menu(w.p, path);
  await w.p.waitForLoadState("networkidle").catch(() => undefined);
  await settled(w.p);
}

/** Phone: opens a section from the menu. */
export async function menu(p, section) {
  await p.getByLabel("Open menu").click();
  await p.getByRole("button", { name: section }).last().click();
}

/** Waits until nothing is loading any more (at most 8 s). */
export async function settled(p) {
  const until = Date.now() + 8_000;
  let quiet = 0;
  while (Date.now() < until && quiet < 3) {
    const busy = await p.locator('main [role="status"][aria-label="Loading"], [role="progressbar"]').count();
    const loading = await p.getByText("Loading…", { exact: true }).count();
    quiet = busy || loading ? 0 : quiet + 1;
    await sleep(120);
  }
  return quiet >= 3;
}

export const lines = async (p) => new Set((await p.locator("body").innerText()).split("\n").map((l) => l.trim()).filter(Boolean));
const stored = (p, what) =>
  p.evaluate((kinds) => {
    let n = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (kinds.some((x) => k.endsWith(x))) n = n.concat(JSON.parse(localStorage.getItem(k) ?? "[]"));
    }
    return n;
  }, what);
/** Changes kept on the device, waiting for a connection. */
export const waiting = async (p) => (await stored(p, [":outbox", ":ops", ":sales-outbox"])).filter((o) => o.fn !== "core.mark_conversation_read").length;
const refused = async (p) => (await stored(p, [":failed"])).map((f) => `${f.label}: ${f.error}`);

const one = (q) => String(sql(q)[0]?.[0] ?? "");
async function until(check, ms) {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await sleep(250);
  }
}

// What an app says when something can't be done without a connection.
export const TELLS = /needs? (an? )?(internet )?connection|needs internet|check (the|your) connection|no connection|connect to the internet|once you're back online|need an internet/i;

export async function record(row, w, fn) {
  const t0 = Date.now();
  const r = { ...row, ok: false, outcome: "", detail: "" };
  if (w) w.trouble.length = 0;
  try {
    r.outcome = (await fn()) ?? "Works";
    if (w?.trouble.length) throw new Error(w.trouble.join("; "));
    r.ok = true;
  } catch (e) {
    r.detail = String(e.message ?? e).replace(/\x1b\[\d+m/g, "").split("\n").slice(0, 6).join(" ").slice(0, 400);
    r.outcome = e.outcome ?? "Failed";
    if (w) {
      if (w.trouble.length && !r.detail.includes(w.trouble[0])) r.detail += ` Also: ${w.trouble.join("; ")}`;
      r.shot = `${results.length}.png`;
      await w.p.screenshot({ path: join(shots, r.shot) }).catch(() => undefined);
    }
  }
  r.ms = Date.now() - t0;
  results.push(r);
  console.log(`${r.ok ? "  ok  " : " FAIL "} ${r.app.padEnd(7)} ${r.mode.padEnd(7)} ${r.op.padEnd(6)} ${r.page} / ${r.what}: ${r.outcome}${r.detail ? ` (${r.detail})` : ""}`);
  return r;
}
const fail = (outcome, detail) => Object.assign(new Error(detail ?? outcome), { outcome });

/**
 * One change, done twice through the screen: with a connection, then without.
 *   who   login, or [online login, offline login]
 *   go    the screen to open
 *   only  "online" or "offline", when the record allows a single try
 *   offFirst  try without a connection first, when both tries are on the same record
 *   keeps true when the app promises to keep this change offline and send it later
 *   before  (page) => what the person did earlier with a connection, so the app has it saved
 *   ui    (page, t) => does it by hand; t = { tag, off, pick(online, offline) }
 *   db    (t) => a query that must go from 0 to exactly 1 ("saved, once"); t.since = when this try started
 */
export async function change({ app = "Desktop", page, op, what, who, go, keeps = false, before: earlier, ui, db, only, offFirst }) {
  if (ONLY && !ONLY.test(what)) return;
  // A removal that needs a connection is tried offline first: refused, the record is still there to remove online.
  const runs = only ? [only === "offline"] : offFirst ?? (op === "Delete" && !keeps) ? [true, false] : [false, true];
  for (const off of runs) {
    const t = { off, tag: off ? "Offline" : "Online", pick: (a, b) => (off ? b : a), since: one("select now()") };
    const w = await as(app, Array.isArray(who) ? who[off ? 1 : 0] : who);
    await record({ app, page, op, what, mode: t.tag }, w, async () => {
      const { p, ctx } = w;
      const screen = typeof go === "function" ? go(t) : go;
      await open(w, screen);
      if (off && earlier) {
        await earlier(p);
        await settled(p);
        await sleep(2_300);
        await open(w, screen);
      }
      const query = db(t);
      const before = one(query);
      if (before !== "0") throw new Error(`The test is wrong: the record is already there (${before}).`);
      if (!off) {
        const shown = await lines(p);
        await ui(p, t);
        if (!(await until(() => one(query) === "1", 8_000))) {
          const fresh = [...(await lines(p))].filter((l) => !shown.has(l));
          const alert = await p.getByRole("alert").allInnerTexts();
          throw fail("Not saved", `The database has ${one(query)} matching record(s). On screen: ${(alert.length ? alert : fresh).join(" | ").slice(0, 250)}`);
        }
        await settled(p);
        const alert = (await p.getByRole("alert").allInnerTexts()).filter((x) => !shown.has(x));
        if (alert.length) throw fail("Saved, but shows an error", alert.join(" | "));
        if (!only && !offFirst) await sleep(2_200); // the desktop keeps what it loaded on disk every 2 seconds; offline is next
        return "Saved";
      }

      await ctx.setOffline(true);
      // The desktop hears about it from Windows. The phone finds out when it next sends something: the change itself.
      if (app === "Desktop") await p.getByText(/^Offline/).first().waitFor({ timeout: 12_000 });
      const shown = await lines(p);
      const had = await waiting(p);
      await ui(p, t);
      const kept = await until(async () => (await waiting(p)) > had, keeps ? 4_000 : 700);
      const said = [...(await lines(p))].filter((l) => !shown.has(l) && TELLS.test(l));
      const inDb = one(query);
      await ctx.setOffline(false);
      if (inDb !== "0") throw fail("Saved while offline?", "The record reached the server without a connection: the test did not really go offline.");
      if (kept) {
        if (!(await until(async () => (await waiting(p)) === 0, 20_000))) throw fail("Never sent", "Back online, the change stayed on the device.");
        const no = await refused(p);
        if (no.length) throw fail("Refused after sync", no.join(" | "));
        if (!(await until(() => one(query) === "1", 5_000))) throw fail("Lost or doubled", `After syncing, the database has ${one(query)} matching record(s) instead of 1.`);
        if (!keeps) throw fail("Kept, unexpectedly", "The app kept a change that is meant to need a connection.");
        return "Kept, then sent";
      }
      await sleep(1_200);
      if (one(query) !== "0") throw fail("Saved later by surprise", "The app said no, but the change was saved after reconnecting.");
      if (keeps) throw fail("Not kept", `The change was not kept on the device. ${said.join(" | ")}`);
      const code = [...(await lines(p))].find((l) => !shown.has(l) && /failed to fetch|network request failed/i.test(l));
      if (!said.length && code) throw fail("Unclear message", `Nothing was saved, but the screen only says "${code}".`);
      if (!said.length) throw fail("Blocked without a message", "Nothing was saved, and the screen doesn't say that a connection is needed.");
      return "Needs internet";
    });
    await w.ctx.setOffline(false);
  }
}

// ---- filling in forms by what a person reads on screen ------------------------------------------------
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function field(scope, label) {
  const page = scope.page?.() ?? scope;
  const caption = page.locator("span:first-child").filter({ hasText: new RegExp(`^${esc(label)}( \\*)?$`) });
  const byLabel = scope.locator("label").filter({ has: caption }).locator("input, select, textarea");
  return scope.locator(`[aria-label=${JSON.stringify(label)}]:is(input,select,textarea)`).or(byLabel).filter({ visible: true }).first();
}
/** Types into a box, or picks the option whose text contains `value`. */
export async function set(scope, label, value) {
  const f = field(scope, label);
  await f.waitFor();
  if ((await f.evaluate((e) => e.tagName)) !== "SELECT") return f.fill(String(value));
  const want = String(value).toLowerCase();
  const find = () => f.evaluate((e, x) => [...e.options].find((o) => !o.disabled && o.text.toLowerCase().includes(x))?.value ?? null, want);
  for (let i = 0; i < 20 && (await find()) === null; i++) await sleep(150);
  const v = await find();
  if (v === null) throw new Error(`"${label}" has no choice "${value}". It offers: ${(await f.evaluate((e) => [...e.options].map((o) => o.text))).join(", ").slice(0, 160)}`);
  await f.selectOption(v);
}
export async function fill(scope, values) {
  for (const [k, v] of Object.entries(values)) await set(scope, k, v);
}
/** The form's own save button. */
export const submit = (form) => form.locator('button[type="submit"]').filter({ visible: true }).last().click();
export const press = (scope, name, exact = true) => scope.getByRole("button", { name, exact }).filter({ visible: true }).first().click();
/** The table row or list item with this text. */
export const row = (p, text) => p.locator("tr, li").filter({ hasText: text }).last();

/** Opens a screen with and without a connection, and reports empty, broken or endlessly loading ones. */
export async function look({ app = "Desktop", page, who, views }) {
  const w = await as(app, who);
  const seen = {};
  const read = async () => (await w.p.locator(app === "Desktop" ? "main" : "body").innerText()).trim();
  const check = async (v, offline) => {
    const done = await settled(w.p);
    const text = await read();
    const alert = await w.p.getByRole("alert").allInnerTexts();
    if (alert.length && offline && alert.every((a) => TELLS.test(a))) return null; // says it needs a connection
    if (alert.length) throw fail("Shows an error", alert.join(" | "));
    if (!done) throw fail("Never finishes loading", `"${v}" still shows a spinner after 8 seconds.`);
    if (text.length < 20) throw fail("Empty screen", `"${v}" shows almost nothing: "${text}"`);
    return text;
  };
  const goTo = async (v) => {
    if (app === "Desktop") await w.p.evaluate((x) => (location.hash = x), v);
    else if (v !== "Home") await menu(w.p, v);
    else if (!(await w.p.getByText("My shift").count())) await menu(w.p, "Home");
    await sleep(350);
  };
  await open(w, app === "Desktop" ? "/" : "Home");
  await record({ app, page, op: "Open", what: `${views.length} view${views.length === 1 ? "" : "s"}`, mode: "Online" }, w, async () => {
    for (const v of views) {
      await goTo(v);
      seen[v] = await check(v);
    }
    return "Loads";
  });
  await sleep(2_300); // the desktop keeps what it loaded on disk every 2 seconds
  await w.ctx.setOffline(true);
  await record({ app, page, op: "Open", what: `${views.length} view${views.length === 1 ? "" : "s"}`, mode: "Offline" }, w, async () => {
    await w.p.reload(); // closed and opened again without a connection
    await home(w).waitFor();
    for (const v of views) {
      await goTo(v);
      const text = await check(v, true);
      if (text === null) return "Needs internet";
      if (seen[v] && text.length < seen[v].length * 0.6) throw fail("Content missing", `"${v}" shows much less than it did online.`);
    }
    return "Shows saved copy";
  });
  await w.ctx.setOffline(false);
}

// ---- shortcuts for the tests ------------------------------------------------------------------------
export const id = (table, where) => sql(`select id from ${table} where ${where} limit 1`)[0]?.[0];
export const ref = (table, where) => sql(`select ref_no from ${table} where ${where} limit 1`)[0]?.[0];
export const count = (table, where) => `select count(*) from ${table} where ${where}`;
export const person = (first) => `(select id from hr.employees where first_name = '${first}')`;
export const place = (name) => `(select id from core.inventory_locations where name = '${name}')`;
export const form = (p, name) => p.getByRole("form", { name });
export const main = (p) => p.locator("main");
/** The form that is open right now, for forms without a name. */
export const openForm = (scope) => scope.locator("form").filter({ visible: true }).last();
export const appears = async (table, where) => {
  for (let i = 0; i < 40 && !id(table, where); i++) await sleep(250);
  if (!id(table, where)) throw new Error(`Not in the database: ${where}`);
};
/** A one-pixel picture, for receipts and photos. */
export const PHOTO = join(root, "mobile/assets/logo.png");
export const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
