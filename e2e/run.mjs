// node run.mjs                     fresh test company, both apps built, everything tested, report written
// node run.mjs --keep              the same, but leave the test stack running afterwards
// node run.mjs --quick --only eggs while writing tests: reuse the running stack and the last build, some groups only
// node run.mjs --quick --what "photo|budget"  the same, only the changes with such a name
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildApps } from "./build.mjs";
import { untested } from "./coverage.mjs";
import { damaged, results, start, stop } from "./harness.mjs";
import { freshStack, stopStack, work } from "./stack.mjs";
import { writeReport } from "./report.mjs";
import * as access from "./tests/access.mjs";
import * as comms from "./tests/comms.mjs";
import * as goods from "./tests/goods.mjs";
import * as money from "./tests/money.mjs";
import * as people from "./tests/people.mjs";

// In this order: later groups use what earlier ones made.
const groups = {
  signingIn: access.signingIn,
  choosingRole: access.choosingRole,
  screens: access.screens,
  passwords: access.passwords,
  employees: people.employees,
  approvals: people.approvals,
  work: people.work,
  setup: people.setup,
  eggs: goods.eggs,
  stock: goods.stock,
  dispatches: goods.dispatches,
  selling: money.selling,
  collections: money.collections,
  wholesale: money.wholesale,
  spending: money.spending,
  equipment: comms.equipment,
  messages: comms.messages,
  announcements: comms.announcements,
  concerns: comms.concerns,
  badConnection: access.badConnection,
};

const has = (flag) => process.argv.includes(`--${flag}`);
const names = has("only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : Object.keys(groups);

if (!has("quick")) {
  freshStack();
  buildApps();
}
const startedAt = new Date();
await start();
for (const name of names) {
  console.log(`\n== ${name}`);
  try {
    await groups[name]();
  } catch (e) {
    // Preparing a step failed (not a check itself): count it, and go on with the next group.
    results.push({ app: "-", page: name, op: "Open", what: "Preparing this group", mode: "Online", ok: false, outcome: "Failed", detail: String(e.message).slice(0, 400), ms: 0 });
    console.log(` FAIL  ${name}: ${e.message}`);
  }
}
await stop();
const run = { startedAt, finishedAt: new Date(), whole: !has("only") && !has("what"), untested: untested(), damaged, results };
writeFileSync(join(work, "results.json"), JSON.stringify(run, null, 1));
console.log(`\nReport: ${await writeReport(run)}`);
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length} of ${results.length} checks passed.`);
if (!has("quick") && !has("keep")) stopStack();
process.exitCode = bad.length ? 1 : 0;
