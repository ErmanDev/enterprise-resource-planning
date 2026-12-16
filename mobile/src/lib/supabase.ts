import AsyncStorage from "@react-native-async-storage/async-storage";
import { AuthRetryableFetchError, createClient } from "@supabase/supabase-js";
import { isOnline, netFetch, OfflineError, onOnlineChange } from "./net";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  throw new Error("Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY. Copy .env.example to .env.local.");
}

/**
 * Without a usable login supabase-js sends a request with only the public key,
 * and the server refuses it ("permission denied"): a change waiting on the
 * phone would count as refused. Everything here needs a login, so treat it as
 * "can't reach the server" and it is tried again later.
 */
const fetchWithLogin: typeof fetch = async (input, init) => {
  const loginOnly = /\/(rest|storage)\/v1\//.test(String(input instanceof Request ? input.url : input));
  if (loginOnly && new Headers(init?.headers).get("Authorization") === `Bearer ${anonKey}`) throw new OfflineError();
  return netFetch(input, init);
};

/** Supabase client. Access rules are enforced in the database (RLS). */
export const supabase = createClient(url, anonKey, {
  auth: {
    storage: AsyncStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
  // No retries: they hold up every card for 7 seconds without a connection. net.ts checks for it and the screens reload.
  db: { retry: false },
  global: { fetch: fetchWithLogin },
});

// The app asks for the login when it opens and before every request. When the
// login has run out (after an hour) and there is no connection, supabase-js
// keeps trying to renew it for 25 seconds, and everything would wait for that.
// Offline, a login that isn't ready in a moment counts as "can't reach the
// server", so Home opens and the cards show what was kept on the phone.
const getSession = supabase.auth.getSession.bind(supabase.auth);
supabase.auth.getSession = async () => {
  let stop = () => {};
  const offline = new Promise<Awaited<ReturnType<typeof getSession>>>((resolve) => {
    const giveUp = () =>
      setTimeout(() => {
        if (!isOnline()) resolve({ data: { session: null }, error: new AuthRetryableFetchError("No connection", 0) });
      }, 300);
    stop = onOnlineChange((on) => {
      if (!on) giveUp();
    });
    if (!isOnline()) giveUp();
  });
  try {
    return await Promise.race([getSession(), offline]);
  } finally {
    stop();
  }
};

// After giving up, supabase-js doesn't try to renew the login again for a minute. Back online: try at once.
// (A private field: if a later version drops it, the renewal just takes that minute.)
onOnlineChange((on) => {
  if (on) (supabase.auth as unknown as { lastRefreshFailure: unknown }).lastRefreshFailure = null;
});

/** Shortcut for the `hr` schema (employees, roles, approval requests). */
export const hr = () => supabase.schema("hr");

/** Shortcut for the `core` schema (business units, branches, departments). */
export const core = () => supabase.schema("core");
