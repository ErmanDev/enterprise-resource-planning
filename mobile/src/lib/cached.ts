import AsyncStorage from "@react-native-async-storage/async-storage";
import { isNetworkError } from "./net";

// What each card last loaded is kept on the phone, per person, and shown when
// there is no connection.

let owner: string | null = null;

/** Set to the signed-in person (or null), so a shared phone never shows one person's data to another. */
export const setCacheOwner = (userId: string | null) => {
  owner = userId;
};

type Result<T> = { data: T | null; error: { message: string; code?: string | null } | null };

/**
 * Runs a read. Online: returns it and keeps a copy. Offline: returns the last
 * copy (offline = true; data null if it was never loaded on this phone).
 * Refused by the server: returns the error, as before.
 */
export async function cached<T>(key: string, run: () => PromiseLike<Result<T>>): Promise<{ data: T | null; error: { message: string } | null; offline: boolean }> {
  const k = `ibms:${owner}:cache:${key}`;
  const res = await run();
  if (!res.error) {
    if (owner) await AsyncStorage.setItem(k, JSON.stringify(res.data));
    return { data: res.data, error: null, offline: false };
  }
  if (isNetworkError(res.error)) {
    const v = owner ? await AsyncStorage.getItem(k) : null;
    return { data: v ? (JSON.parse(v) as T) : null, error: null, offline: true };
  }
  return { data: null, error: res.error, offline: false };
}
