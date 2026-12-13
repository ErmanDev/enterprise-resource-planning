import AsyncStorage from "@react-native-async-storage/async-storage";
import { hmac } from "@noble/hashes/hmac.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { getRandomBytes } from "expo-crypto";

// Offline sign-in (same rules as the desktop app). After someone signs in
// online, the phone keeps a check value made from their password (PBKDF2,
// slow on purpose) and what the app needs to run for them. The password itself
// is never stored. Offline, the typed password goes through the same steps; if
// it matches, they are in. Everything kept is signed with a key only the right
// password produces, so editing it by hand (e.g. to stretch the 7 days) fails.

// Pure-JS hashing is slow on a phone, so fewer rounds than the desktop (310k with native crypto).
const ITERATIONS = 50_000;
export const OFFLINE_DAYS = 7;
const MAX_TRIES = 5;
const DAY_MS = 86_400_000;

export interface OfflineIdentity {
  userId: string;
  email: string;
  profile: unknown;
  canApprove: boolean;
  roles?: unknown[];
}

interface Vault {
  v: 1;
  email: string;
  salt: string;
  iterations: number;
  check: string;
  lastOnlineAt: string;
  identity: OfflineIdentity;
  tag: string;
  tries: number;
}

const vaultKey = (email: string) => `ibms:vault:${email.toLowerCase()}`;

// Keys for people who typed their password in this run, to update the vault without asking again. Memory only.
const keys = new Map<string, Uint8Array>();

const deriveKey = (password: string, salt: Uint8Array, iterations: number) =>
  pbkdf2Async(sha256, utf8ToBytes(password), salt, { c: iterations, dkLen: 32, asyncTick: 25 });
const sign = (key: Uint8Array, text: string) => bytesToHex(hmac(sha256, key, utf8ToBytes(text)));
const signed = (v: Pick<Vault, "email" | "lastOnlineAt" | "identity">) => JSON.stringify([v.email.toLowerCase(), v.lastOnlineAt, v.identity]);

async function readVault(email: string): Promise<Vault | null> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(vaultKey(email))) ?? "null") as Vault | null;
    return v?.v === 1 ? v : null;
  } catch {
    return null;
  }
}
const writeVault = (v: Vault) => AsyncStorage.setItem(vaultKey(v.email), JSON.stringify(v));

/** After a successful online sign-in (or password change): remember this person for offline sign-in. */
export async function rememberLogin(email: string, password: string, identity: OfflineIdentity): Promise<void> {
  const salt = getRandomBytes(16);
  const key = await deriveKey(password, salt, ITERATIONS);
  keys.set(email.toLowerCase(), key);
  const v: Vault = {
    v: 1,
    email: email.toLowerCase(),
    salt: bytesToHex(salt),
    iterations: ITERATIONS,
    check: sign(key, "ibms-offline-login"),
    lastOnlineAt: new Date().toISOString(),
    identity,
    tag: "",
    tries: 0,
  };
  v.tag = sign(key, signed(v));
  await writeVault(v);
}

/** Online again with a password typed this run: move the 7 days forward and keep details current. */
export async function refreshLogin(identity: OfflineIdentity): Promise<void> {
  const key = keys.get(identity.email.toLowerCase());
  const v = await readVault(identity.email);
  if (!key || !v) return;
  const next = { ...v, identity, lastOnlineAt: new Date().toISOString(), tries: 0 };
  next.tag = sign(key, signed(next));
  await writeVault(next);
}

export async function forgetLogin(email: string) {
  keys.delete(email.toLowerCase());
  await AsyncStorage.removeItem(vaultKey(email));
}

/** Offline sign-in: the saved identity if the password matches, otherwise a message for the person. */
export async function unlockOffline(email: string, password: string): Promise<{ identity: OfflineIdentity } | { error: string }> {
  const v = await readVault(email);
  if (!v) {
    return { error: "No internet, and this login hasn't been used on this phone before. Connect to the internet to sign in the first time." };
  }
  if (v.tries >= MAX_TRIES) {
    return { error: "Too many wrong passwords while offline. Connect to the internet to sign in." };
  }
  const key = await deriveKey(password, hexToBytes(v.salt), v.iterations);
  if (sign(key, "ibms-offline-login") !== v.check) {
    await writeVault({ ...v, tries: v.tries + 1 });
    return { error: "Wrong login ID or password." };
  }
  if (sign(key, signed(v)) !== v.tag) {
    await forgetLogin(email);
    return { error: "The sign-in details saved on this phone were changed. Connect to the internet to sign in." };
  }
  if (Date.now() - Date.parse(v.lastOnlineAt) > OFFLINE_DAYS * DAY_MS) {
    return { error: `It's been more than ${OFFLINE_DAYS} days since you last signed in with internet. Connect to the internet to sign in.` };
  }
  keys.set(email.toLowerCase(), key);
  if (v.tries) await writeVault({ ...v, tries: 0 });
  return { identity: v.identity };
}

/** Still within the 7 days since this person was last confirmed online (for staying signed in offline). */
export const withinOfflineWindow = (lastOnlineAt: string) => Date.now() - Date.parse(lastOnlineAt) <= OFFLINE_DAYS * DAY_MS;
