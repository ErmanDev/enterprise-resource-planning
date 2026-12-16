// A throwaway Supabase stack for the tests: its own containers (project "ibms-e2e"), ports 5632x and
// data. The live database and the normal local stack (5432x) are never touched.
import { execFileSync, execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const here = dirname(fileURLToPath(import.meta.url));
export const root = join(here, "..");
export const work = join(here, ".work");
const serverDir = join(work, "server");

export const API = "http://127.0.0.1:56321";
export const PASSWORD = "E2e-test-2026";
const DB = "supabase_db_ibms-e2e";

const sh = (cmd) => execSync(cmd, { cwd: serverDir, stdio: "inherit" });

/** Copies server/ with other ports, starts it, applies every migration, and seeds the demo company. */
export function freshStack() {
  mkdirSync(serverDir, { recursive: true });
  for (const d of ["supabase", "scripts"]) {
    rmSync(join(serverDir, d), { recursive: true, force: true });
    cpSync(join(root, "server", d), join(serverDir, d), {
      recursive: true,
      filter: (p) => !/[\\/]supabase[\\/]\.(branches|temp)/.test(p),
    });
  }
  writeFileSync(join(serverDir, "package.json"), readFileSync(join(root, "server", "package.json")));
  if (!existsSync(join(serverDir, "node_modules"))) symlinkSync(join(root, "server", "node_modules"), join(serverDir, "node_modules"), "junction");

  const cfg = join(serverDir, "supabase", "config.jsonc");
  const text = readFileSync(cfg, "utf8")
    .replace('"project_id": "server"', '"project_id": "ibms-e2e"')
    .replace(/\b5432(\d)\b/g, "5632$1")
    .replace('"inspector_port": 8083', '"inspector_port": 8183');
  if (!text.includes('"ibms-e2e"') || /\b5432\d\b/.test(text)) throw new Error("server/supabase/config.jsonc changed: could not give the test stack its own name and ports.");
  writeFileSync(cfg, text);

  // start applies the migrations only on an empty database; the reset makes every run start the same.
  sh("npx supabase start -x studio,imgproxy,mailpit,logflare,vector,postgres-meta,supavisor");
  sh("npx supabase db reset");
  execFileSync("node", ["scripts/seed-demo.mjs"], { cwd: serverDir, stdio: "inherit", env: { ...process.env, SEED_HOSTED: "", DEMO_PASSWORD: PASSWORD } });
}

export const stopStack = () => sh("npx supabase stop --no-backup");

/** The public key the apps use. */
export function anonKey() {
  const out = execSync("npx supabase status -o env", { cwd: serverDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const get = (k) => out.match(new RegExp(`^${k}="?(.*?)"?\\r?$`, "m"))?.[1];
  if (get("API_URL") !== API) throw new Error(`Unexpected test stack address: ${get("API_URL")}`);
  return get("PUBLISHABLE_KEY") || get("ANON_KEY");
}

/** Reads the test database directly, to check what was really stored. Returns rows of strings. */
export function sql(query) {
  const out = execFileSync("docker", ["exec", "-i", DB, "psql", "-U", "postgres", "-At", "-F", "\t", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" });
  return out.split(/\r?\n/).filter(Boolean).map((l) => l.split("\t"));
}
