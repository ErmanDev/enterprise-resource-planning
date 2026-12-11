import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { netFetch } from "./net";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  throw new Error("Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY. Copy .env.example to .env.local.");
}

/** Supabase client. Access rules are enforced in the database (RLS). */
export const supabase = createClient(url, anonKey, {
  auth: {
    storage: AsyncStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
  global: { fetch: netFetch },
});

/** Shortcut for the `hr` schema (employees, roles, approval requests). */
export const hr = () => supabase.schema("hr");

/** Shortcut for the `core` schema (business units, branches, departments). */
export const core = () => supabase.schema("core");
