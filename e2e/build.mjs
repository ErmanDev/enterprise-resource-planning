// Builds both apps pointed at the test stack. Refuses a build that mentions any hosted Supabase project.
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { API, anonKey, root, work } from "./stack.mjs";

export const DESKTOP = join(work, "desktop");
export const PHONE = join(work, "phone");

function assertLocalOnly(dir) {
  let pointsAtTest = false;
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || !/\.(js|html|map)$/.test(f.name)) continue;
    const text = readFileSync(join(f.parentPath, f.name), "utf8");
    const hosted = text.match(/[a-z0-9]{20}\.supabase\.co/);
    if (hosted) throw new Error(`${f.name} points at the hosted project ${hosted[0]}. Not running tests against it.`);
    pointsAtTest ||= text.includes(API);
  }
  if (!pointsAtTest) throw new Error(`The build in ${dir} does not point at the test stack.`);
}

export function buildApps() {
  const key = anonKey();
  // Real environment variables win over .env.local, which points at the live project.
  const env = { ...process.env, VITE_SUPABASE_URL: API, VITE_SUPABASE_ANON_KEY: key, EXPO_PUBLIC_SUPABASE_URL: API, EXPO_PUBLIC_SUPABASE_ANON_KEY: key, CI: "1" };
  for (const d of [DESKTOP, PHONE]) rmSync(d, { recursive: true, force: true });
  execSync(`npx vite build --mode e2e --outDir "${DESKTOP}" --emptyOutDir`, { cwd: join(root, "desktop"), env, stdio: "inherit" });
  execSync(`npx expo export --platform web --clear --output-dir "${PHONE}"`, { cwd: join(root, "mobile"), env, stdio: "inherit" });
  assertLocalOnly(DESKTOP);
  assertLocalOnly(PHONE);
}
