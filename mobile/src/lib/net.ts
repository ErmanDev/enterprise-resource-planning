import { AppState } from "react-native";

// Is the server reachable? Decided by real requests: any answer from the
// server means online, a failed request means offline. While offline, every
// request fails at once (no waiting) and a small health check runs every few
// seconds, and whenever the app comes back to the front, until it answers.

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const PROBE_EVERY_MS = 8_000;

let online = true;
let probeTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<(online: boolean) => void>();

export const isOnline = () => online;

export function onOnlineChange(fn: (online: boolean) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function setOnline(next: boolean) {
  if (next === online) return;
  online = next;
  if (online && probeTimer) {
    clearInterval(probeTimer);
    probeTimer = null;
  }
  if (!online && !probeTimer) probeTimer = setInterval(() => void checkNow(), PROBE_EVERY_MS);
  listeners.forEach((l) => l(online));
}

/** Thrown instead of calling the server while offline. Shows as "Offline: this needs an internet connection". */
export class OfflineError extends Error {
  constructor() {
    super("this needs an internet connection");
    this.name = "Offline";
  }
}

/** Asks the server right now. Resolves to whether it answered. */
export async function checkNow(): Promise<boolean> {
  if (!url) return false;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 5_000);
  try {
    await fetch(`${url}/auth/v1/health`, { headers: { apikey: key ?? "" }, signal: abort.signal });
    setOnline(true);
  } catch {
    setOnline(false);
  } finally {
    clearTimeout(timer);
  }
  return online;
}

/** fetch for the Supabase client: fails fast while offline and keeps `online` up to date. */
export const netFetch: typeof fetch = async (input, init) => {
  if (!online) throw new OfflineError();
  try {
    const res = await fetch(input, init);
    setOnline(true);
    return res;
  } catch (e) {
    if ((e as { name?: string })?.name === "AbortError") throw e;
    setOnline(false);
    throw new OfflineError(); // says it plainly, instead of "Failed to fetch"
  }
};

/** Supabase errors that mean "couldn't reach the server" (try again later), not "the server said no". */
export function isNetworkError(err: { code?: string | null; message?: string; name?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.name === "AuthRetryableFetchError" || err.name === "Offline") return true;
  if (typeof err.message === "string" && /^(Offline|TypeError|FetchError|AuthRetryableFetchError)\b/.test(err.message)) return true;
  // PostgREST: no code = the request never got an answer; PGRST3xx = the login token couldn't be checked offline.
  return !err.code || err.code.startsWith("PGRST3");
}

// Back in front after being away: check straight away rather than waiting for the timer.
AppState.addEventListener("change", (s) => {
  if (s === "active" && !online) void checkNow();
});
