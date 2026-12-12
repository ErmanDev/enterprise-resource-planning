import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import type { Query, QueryClient } from "@tanstack/react-query";
import { persistQueryClientRestore, persistQueryClientSubscribe } from "@tanstack/react-query-persist-client";

// What each person last loaded is kept on this computer (per person, so a
// shared office PC never shows one user's data to the next), and shown when
// there is no connection. Kept for 7 days, the same as offline sign-in.

const MAX_AGE = 7 * 86_400_000;
const BUSTER = "3"; // bump when cached data shapes change, to drop old caches

// Some queries return a Map or Set (e.g. id → name lookups); plain JSON would turn them into {}.
const serialize = (v: unknown) =>
  JSON.stringify(v, (_k, x: unknown) => (x instanceof Map ? { $map: [...x] } : x instanceof Set ? { $set: [...x] } : x));
const deserialize = (s: string) =>
  JSON.parse(s, (_k, x: unknown) => {
    if (x && typeof x === "object" && "$map" in x) return new Map((x as { $map: [unknown, unknown][] }).$map);
    if (x && typeof x === "object" && "$set" in x) return new Set((x as { $set: unknown[] }).$set);
    return x;
  });

/** Never written to disk: who opened my restricted HR record. */
const NOT_KEPT = new Set(["account/access"]);
const keep = (q: Query) => q.state.status === "success" && !NOT_KEPT.has(`${String(q.queryKey[0])}/${String(q.queryKey[1])}`);

let current: string | null = null;
let stop: (() => void) | null = null;

/** Switches the screen cache to this person (or none): clears memory, then loads what they had last time. */
export async function switchCache(queryClient: QueryClient, userId: string | null): Promise<void> {
  if (userId === current) return;
  stop?.();
  stop = null;
  current = userId;
  queryClient.clear();
  if (!userId) return;
  const persister = createSyncStoragePersister({ storage: window.localStorage, key: `ibms:${userId}:cache`, throttleTime: 2_000, serialize, deserialize });
  try {
    await persistQueryClientRestore({ queryClient, persister, maxAge: MAX_AGE, buster: BUSTER });
  } catch {
    // a broken cache only means starting empty
  }
  if (current !== userId) return; // someone else signed in meanwhile
  stop = persistQueryClientSubscribe({ queryClient, persister, buster: BUSTER, dehydrateOptions: { shouldDehydrateQuery: keep } });
}
