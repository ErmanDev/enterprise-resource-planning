import { onlineManager } from "@tanstack/react-query";

// Is the server reachable? Decided by real requests, not just the Wi-Fi icon:
// any answer from the server means online; a failed request means offline.
// While offline, every request fails at once (no waiting on retries) and a
// small health check runs every few seconds until the server answers again.

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const PROBE_EVERY_MS = 8_000;

let online = true;
let probeTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<(online: boolean) => void>();

export const isOnline = () => online;

export function onOnlineChange(fn: (online: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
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

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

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
    if (isAbort(e)) throw e;
    setOnline(false);
    throw new OfflineError(); // says it plainly, instead of "Failed to fetch"
  }
};

/** Supabase errors that mean "couldn't reach the server" (try again later), not "the server said no". */
export function isNetworkError(err: { code?: string | null; message?: string; name?: string; status?: number } | null | undefined): boolean {
  if (!err) return false;
  if (err.name === "AuthRetryableFetchError" || err.name === "Offline") return true;
  if (typeof err.message === "string" && /^(Offline|TypeError|FetchError|AuthRetryableFetchError)\b/.test(err.message)) return true;
  // PostgREST: no code at all = the request never got an answer; PGRST3xx = the login token
  // couldn't be checked/refreshed (e.g. it expired while offline).
  return err.code === "" || (typeof err.code === "string" && err.code.startsWith("PGRST3"));
}

// React Query follows this instead of the browser's own online/offline events:
// queries pause while offline (cached data stays on screen) and refetch on reconnect.
// Screens reload when the connection is back, but not while an offline
// sign-in is still being turned into a real one (they would load without a login).
let loginPending = false;
let setRQ: ((on: boolean) => void) | null = null;
const screensOnline = () => online && !loginPending;
onlineManager.setEventListener((setRQOnline) => {
  setRQ = setRQOnline;
  setRQOnline(screensOnline());
  return onOnlineChange(() => setRQOnline(screensOnline()));
});

/** True while signed in offline (no live login yet). */
export function setLoginPending(pending: boolean) {
  loginPending = pending;
  setRQ?.(screensOnline());
}

window.addEventListener("online", () => void checkNow());
window.addEventListener("offline", () => setOnline(false));
