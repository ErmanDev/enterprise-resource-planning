import { createClient } from "@supabase/supabase-js";
import { netFetch } from "./net";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** False when .env.local is missing; the app shows a setup screen instead of crashing. */
export const isConfigured = Boolean(url && anonKey);

/** Supabase client. Access rules are enforced in the database (RLS). */
export const supabase = createClient(url ?? "http://localhost", anonKey ?? "not-configured", {
  auth: { persistSession: true, autoRefreshToken: true },
  global: { fetch: netFetch },
});

/** Shortcut for the `hr` schema (employees, roles, approval requests). */
export const hr = () => supabase.schema("hr");

/** Shortcut for the `core` schema (business units, branches, departments). */
export const core = () => supabase.schema("core");
