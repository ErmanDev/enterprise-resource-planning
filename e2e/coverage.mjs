// Which changes the apps can make that no test made: found in the apps' code, compared with what the server received.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sent } from "./harness.mjs";
import { root, sql } from "./stack.mjs";

const METHOD = { insert: "POST", update: "PATCH", upsert: "POST", delete: "DELETE" };

export function untested() {
  // Functions that only read are marked "stable" in the database; the rest change something.
  const changes = new Set(sql("select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('core','hr') and p.provolatile = 'v'").map((r) => r[0]));
  const missing = [];
  for (const [app, dir] of [["Desktop", "desktop/src"], ["Phone", "mobile/src"]]) {
    const src = join(root, dir);
    const code = readdirSync(src, { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(join(src, f), "utf8")).join("\n");
    const can = new Set();
    for (const [, fn] of code.matchAll(/"(?:core\.|hr\.)?(\w+)"/g)) if (changes.has(fn) && fn !== "run_once") can.add(`${app} ${fn}`);
    for (const [, table, how] of code.matchAll(/\.from\("(\w+)"\)\s*\.(insert|update|upsert|delete)\(/g)) can.add(`${app} ${METHOD[how]} ${table}`);
    missing.push(...[...can].filter((c) => !sent.has(c)));
  }
  return missing.sort();
}
