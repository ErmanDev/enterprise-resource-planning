// Turns the results of a run into a PDF: docs/Panoy Balutan Test Report <date>.pdf
// node report.mjs   writes it again from the last run, without testing anything
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { root, work } from "./stack.mjs";

const OPS = ["Open", "Create", "Update", "Delete"];
const MODES = ["Online", "Offline"];

// What is behind a failure and how to solve it, once somebody has looked into it. Shown only while that check still fails.
// The report lists problems in this order, after any that nobody has looked into yet.
const CAUSES = {
  "Desktop / Bad connection / Choose a filter for the first time": {
    cause:
      "While a new list loads, the app leaves the previous one on screen. Offline the new list never comes, so the old one stays under the new filter and reads as the answer. When the old list is empty, the page says \"No orders here.\" even though customers owe money. Other filters and page numbers can do the same: 21 files of the desktop app load lists this way.",
    solution:
      "Change the shared list display, QueryState in desktop/src/components/ui.tsx. When loading is paused (fetchStatus is \"paused\") and the list on screen is a leftover (isPlaceholderData), show \"This needs internet the first time you open it\" instead of the old list. The day's totals on Sales (DayTotals in SalesDay.tsx) are drawn separately and need the same check.",
  },
  "Desktop / Bad connection / Open a screen for the first time": {
    cause: "A screen that was never opened with a connection has no saved copy. Loading is paused until the connection is back, but the page shows the same circle as when it is really loading.",
    solution: "The same change in QueryState: when loading is paused and there is nothing saved (isPending), show \"This needs internet the first time you open it\" instead of the circle. The list still loads by itself when the connection is back.",
  },
  "Desktop / My account / 1 view": {
    cause: "The list of who opened your private HR record is never saved on the computer, on purpose (desktop/src/lib/cache.ts). Offline there is nothing to show, and the circle under \"Who opened them\" never stops.",
    solution: "Solved by the same change in QueryState, because this list uses it too. Keep the list out of the saved copy, as it is now.",
  },
  "Phone / Home: Deductions / Add a photo to a deduction": {
    cause: "The photo isn't attached, which is right, but the message is a programmer's. It happens on the first action after the signal is lost. The app only finds out it is offline when that request fails, and it shows the browser's or Android's own error text. After that it already says \"this needs an internet connection\".",
    solution: "In netFetch in mobile/src/lib/net.ts, when a request can't reach the server, throw the app's own OfflineError instead of the original error. That is one line, and it covers every phone screen. Do the same in desktop/src/lib/net.ts.",
  },
  "Phone / Home: Deductions / Cancel a deduction": {
    cause: "The same as the photo above. The deduction isn't cancelled and nothing is lost or wrongly saved; only the message is unclear.",
    solution: "Solved by the same change in mobile/src/lib/net.ts.",
  },
};

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const file = (path, type) => `data:${type};base64,${readFileSync(path).toString("base64")}`;
const version = (path) => JSON.parse(readFileSync(join(root, path), "utf8")).version;
const manila = (d, o) => new Date(d).toLocaleString("en-PH", { timeZone: "Asia/Manila", ...o });
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** One box of the page-by-page table: "Saved ×3", or what failed. */
function cell(rows) {
  if (!rows.length) return '<td class="none">–</td>';
  const bad = rows.filter((r) => !r.ok).length;
  if (bad) return `<td class="bad">${rows.length === 1 ? "Failed" : `${bad} of ${rows.length} failed`}</td>`;
  const n = new Map();
  for (const r of rows) n.set(r.outcome, (n.get(r.outcome) ?? 0) + 1);
  return `<td>${[...n].map(([k, v]) => `${esc(k)}${rows.length > 1 ? ` ×${v}` : ""}`).join("<br>")}</td>`;
}

const total = (rows) => `${rows.filter((r) => r.ok).length} of ${rows.length}`;

function pageTable(results, app) {
  const mine = results.filter((r) => r.app === app);
  return `<h3>${app === "Desktop" ? "Desktop app" : "Phone app"}</h3>
  <table class="matrix">
    <colgroup><col style="width:19%">${"<col>".repeat(8)}</colgroup>
    <thead><tr><th rowspan="2">Page</th>${OPS.map((o) => `<th colspan="2">${o}</th>`).join("")}</tr>
    <tr>${OPS.map(() => MODES.map((m) => `<th class="sub">${m}</th>`).join("")).join("")}</tr></thead>
    <tbody>${[...new Set(mine.map((r) => r.page))]
      .map((page) => `<tr><th>${esc(page)}</th>${OPS.map((op) => MODES.map((mode) => cell(mine.filter((r) => r.page === page && r.op === op && r.mode === mode))).join("")).join("")}</tr>`)
      .join("")}</tbody></table>`;
}

function problem(list) {
  const r = list[0];
  const shot = list.map((x) => x.shot && join(work, "shots", x.shot)).find((p) => p && existsSync(p));
  const known = CAUSES[`${r.app} / ${r.page} / ${r.what}`];
  return `<article class="problem ${r.app === "Phone" ? "phone" : ""}">
    <div><h3>${esc(r.page)}${/^\d+ views?$/.test(r.what) ? "" : `: ${esc(r.what)}`}</h3>
    <p class="meta">${esc(r.app)} · ${r.op} · ${list.map((x) => x.mode).join(" and ")}</p>
    <p><b>${esc(r.outcome)}.</b> ${esc(r.detail)}</p>
    ${known ? `<p><b>Cause.</b> ${esc(known.cause)}</p><p class="solution"><b>Solution.</b> ${esc(known.solution)}</p>` : ""}</div>
    ${shot ? `<img src="${file(shot, "image/png")}">` : ""}
  </article>`;
}

function html({ startedAt, finishedAt, whole, untested, damaged, results }) {
  const bad = results.filter((r) => !r.ok);
  const order = (r) => Object.keys(CAUSES).indexOf(`${r.app} / ${r.page} / ${r.what}`);
  const problems = Map.groupBy(bad.toSorted((a, b) => order(a) - order(b)), (r) => `${r.app}${r.page}${r.what}`);
  const git = (c) => execSync(`git ${c}`, { cwd: root, encoding: "utf8" }).trim();
  const open = git("status --porcelain -- desktop/src mobile/src server/supabase").split("\n").filter(Boolean).length;
  const minutes = Math.round((new Date(finishedAt) - new Date(startedAt)) / 60_000);
  const changes = results.filter((r) => r.op !== "Open");
  const wrote = changes.filter((r) => /^(Saved|Kept, then sent)$/.test(r.outcome)).length;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Panoy Balutan IBMS: test report</title><style>
  @page { size: A4; margin: 16mm 14mm 16mm; }
  * { box-sizing: border-box; }
  body { font: 9.5pt/1.45 "Segoe UI", system-ui, sans-serif; color: #1c1917; margin: 0; font-variant-numeric: tabular-nums; }
  h1 { font-size: 20pt; line-height: 1.2; margin: 0; color: #172e58; }
  h2 { font-size: 13.5pt; margin: 9mm 0 2mm; color: #172e58; break-after: avoid; }
  h3 { font-size: 10.5pt; margin: 5mm 0 1.5mm; break-after: avoid; }
  p, ul, ol { margin: 0 0 2mm; } ul, ol { padding-left: 5mm; } li { margin-bottom: .8mm; }
  header { display: flex; gap: 5mm; align-items: center; margin-bottom: 6mm; }
  header img { height: 19mm; }
  .meta { color: #57534e; }
  .verdict { font-size: 12pt; margin: 0 0 4mm; }
  table { width: 100%; border-collapse: collapse; } thead { display: table-header-group; } tr { break-inside: avoid; }
  th, td { text-align: left; vertical-align: top; padding: 1.3mm 1.6mm; border-bottom: .2mm solid #d6d3d1; font-weight: 400; }
  thead th { font-weight: 600; background: #f0f4fa; color: #172e58; }
  tbody th { font-weight: 600; }
  .matrix { font-size: 7.6pt; line-height: 1.3; table-layout: fixed; } .matrix th.sub { font-weight: 400; }
  .matrix td, .matrix thead th:not(:first-child) { border-left: .2mm solid #e7e5e4; }
  .none { color: #78716c; } .bad { color: #b91c1c; font-weight: 600; background: #fef2f2; }
  .all { font-size: 8pt; }
  .problem { display: grid; grid-template-columns: 1fr 78mm; gap: 5mm; break-inside: avoid; border-bottom: .2mm solid #d6d3d1; padding: 3mm 0; }
  .solution { background: #f0f4fa; padding: 2mm 2.5mm; }
  .problem.phone { grid-template-columns: 1fr 34mm; } .problem h3 { margin-top: 0; }
  .problem img { width: 100%; border: .2mm solid #d6d3d1; }
  code { font: 8.5pt Consolas, monospace; }
  </style></head><body>
  <header><img src="${file(join(root, "mobile/assets/logo.png"), "image/png")}"><div>
    <h1>Panoy Balutan IBMS: test report</h1>
    <p class="meta">${manila(startedAt, { dateStyle: "long", timeStyle: "short" })} · desktop ${version("desktop/package.json")}, phone ${version("mobile/package.json")} · code ${git("rev-parse --short HEAD")}${open ? ` plus ${plural(open, "file")} not committed yet` : ""}</p>
  </div></header>

  <p class="verdict"><b>${total(results)} checks passed.</b> ${bad.length ? `${plural(problems.size, "problem")} to fix, listed below.` : "Nothing to fix."}</p>
  ${whole ? "" : '<p class="bad">This was a partial run: only some of the groups were tested.</p>'}
  <p>Both apps were opened in a browser and used the way staff use them: fill in the form, press the button. After every change, the test looked in the database. ${wrote} changes were saved, each exactly once. The run took ${minutes} minutes on a test company made for it. The live system was not touched.</p>

  <table style="margin-top:4mm"><thead><tr><th>Checks passed</th>${MODES.map((m) => `<th>${m}</th>`).join("")}</tr></thead><tbody>
  ${OPS.map((op) => `<tr><th>${{ Open: "Open the page", Create: "Create (post)", Update: "Update", Delete: "Delete" }[op]}</th>${MODES.map((m) => {
    const rows = results.filter((r) => r.op === op && r.mode === m);
    return `<td class="${rows.every((r) => r.ok) ? "" : "bad"}">${total(rows)}</td>`;
  }).join("")}</tr>`).join("")}</tbody></table>

  <h3>How to read the results</h3>
  <ul>
    <li><b>Saved</b>: with internet, the change reached the database once.</li>
    <li><b>Kept, then sent</b>: without internet, the app kept the change on the device. When the connection came back it was sent by itself and saved once.</li>
    <li><b>Needs internet</b>: the app doesn't do this one offline. It said so, and saved nothing.</li>
    <li><b>Shows saved copy</b>: the app was closed and opened again without internet, and still showed what it loaded last.</li>
    <li><b>Refused</b>: a wrong password was turned away, as it should be.</li>
  </ul>
  <p>The system never erases a business record. "Delete" here means what the app offers instead: cancel, void, return, reject, deactivate, or take down.</p>

  ${bad.length ? `<h2 style="break-before:page;margin-top:0">Problems found and how to solve them</h2><p>The solutions are proposals. None has been made in the apps yet.</p>${[...problems.values()].map(problem).join("")}` : ""}

  <h2>Result for every page</h2>
  <p>A dash means there was nothing to test there: the page has no such action, or it is listed under "Not tested".</p>
  ${["Desktop", "Phone"].map((a) => pageTable(results, a)).join("")}

  <h2>Not tested</h2>
  <ul>
    <li>The phone app ran in a browser, not on an Android phone. The camera, the back button and Android closing the app were not tested.</li>
    <li>The desktop app's screens were tested, but not its Windows installer or window.</li>
    <li>The live server, its speed, and many people working at once.</li>
    ${damaged.length ? `<li>${plural(damaged.length, "time")}, an app window came up broken because the test computer damaged its script on the way to the browser. Opened again, it worked. This is the computer, not the app.</li>` : ""}
    ${untested.length ? `<li>Changes the apps can make that this run didn't try: ${untested.map((u) => `<code>${esc(u)}</code>`).join(", ")}.</li>` : ""}
  </ul>

  <h2>Run it again</h2>
  <p>With Docker running, in the <code>e2e</code> folder: <code>npm install</code> the first time, then <code>npm test</code>. It makes a fresh test company, builds both apps, runs every check and writes this report again.</p>

  <h2>Every check</h2>
  <table class="all"><thead><tr><th>App</th><th>Page</th><th>Action</th><th>What was done</th><th>Connection</th><th>Result</th></tr></thead><tbody>
  ${results.map((r) => `<tr><td>${esc(r.app)}</td><td>${esc(r.page)}</td><td>${r.op}</td><td>${esc(r.what)}</td><td>${r.mode}</td><td class="${r.ok ? "" : "bad"}">${esc(r.outcome)}</td></tr>`).join("")}
  </tbody></table>
  </body></html>`;
}

export async function writeReport(run) {
  const day = new Date(run.startedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  // Only a whole run goes to docs; a partial one must not replace it.
  const path = run.whole ? join(root, "docs", `Panoy Balutan Test Report ${day}.pdf`) : join(work, "partial-report.pdf");
  const browser = await chromium.launch();
  const page = await browser.newPage();
  // Loaded twice and compared: a report with damaged letters must not be written (it happened once on this computer).
  const source = html(run);
  const load = () => page.setContent(source, { waitUntil: "load" }).then(() => page.locator("body").innerText());
  if ((await load()) !== (await load()) || !(await page.evaluate(() => [...document.images].every((i) => i.naturalWidth)))) {
    await browser.close();
    throw new Error("The report came out damaged, so it was not written. The results are kept: run  node report.mjs  again.");
  }
  const pdf = await page.pdf({
    preferCSSPageSize: true,
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: '<div style="width:100%;padding:0 14mm;font:7pt Segoe UI;color:#57534e;text-align:right">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
  });
  await browser.close();
  try {
    writeFileSync(path, pdf);
    return path;
  } catch (e) {
    if (e.code !== "EBUSY" && e.code !== "EPERM") throw e;
    const other = path.replace(/\.pdf$/, ` ${Date.now()}.pdf`); // the last report is open in a PDF reader
    writeFileSync(other, pdf);
    return other;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) console.log(await writeReport(JSON.parse(readFileSync(join(work, "results.json"), "utf8"))));
