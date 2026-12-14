// Offline sign-in. After someone signs in online, this computer keeps a
// check value made from their password (PBKDF2, slow on purpose) and what the
// app needs to run for them (name, permissions). The password itself is never
// stored. Offline, the typed password is run through the same steps; if it
// matches, they are in. Everything kept is signed with a key only the right
// password produces, so editing it by hand (e.g. to stretch the 7 days) fails.

const ITERATIONS = 310_000;
export const OFFLINE_DAYS = 7;
const MAX_TRIES = 5;
const DAY_MS = 86_400_000;

export interface OfflineIdentity<P = unknown, Perm = unknown> {
  userId: string;
  email: string;
  profile: P;
  permissions: Perm[];
  /** With the one last worked as marked; offline the person carries on in it. */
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
const enc = new TextEncoder();
const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// Keys for people who typed their password in this run, to update the vault
// (last online time, permissions) without asking again. Memory only.
const keys = new Map<string, CryptoKey>();

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
    base,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
}
const sign = async (key: CryptoKey, text: string) => b64(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
const signed = (v: Pick<Vault, "email" | "lastOnlineAt" | "identity">) =>
  JSON.stringify([v.email.toLowerCase(), v.lastOnlineAt, v.identity]);

function readVault(email: string): Vault | null {
  try {
    const v = JSON.parse(localStorage.getItem(vaultKey(email)) ?? "null") as Vault | null;
    return v?.v === 1 ? v : null;
  } catch {
    return null;
  }
}
const writeVault = (v: Vault) => localStorage.setItem(vaultKey(v.email), JSON.stringify(v));

/** After a successful online sign-in (or password change): remember this person for offline sign-in. */
export async function rememberLogin(email: string, password: string, identity: OfflineIdentity): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt, ITERATIONS);
  keys.set(email.toLowerCase(), key);
  const v: Vault = {
    v: 1,
    email: email.toLowerCase(),
    salt: b64(salt),
    iterations: ITERATIONS,
    check: await sign(key, "ibms-offline-login"),
    lastOnlineAt: new Date().toISOString(),
    identity,
    tag: "",
    tries: 0,
  };
  v.tag = await sign(key, signed(v));
  writeVault(v);
}

/** Online again with a password typed this run: move the 7 days forward and keep permissions current. */
export async function refreshLogin(identity: OfflineIdentity): Promise<void> {
  const key = keys.get(identity.email.toLowerCase());
  const v = readVault(identity.email);
  if (!key || !v) return;
  const next = { ...v, identity, lastOnlineAt: new Date().toISOString(), tries: 0 };
  next.tag = await sign(key, signed(next));
  writeVault(next);
}

export const forgetLogin = (email: string) => {
  keys.delete(email.toLowerCase());
  localStorage.removeItem(vaultKey(email));
};

/** Offline sign-in: the saved identity if the password matches, otherwise a message for the person. */
export async function unlockOffline(email: string, password: string): Promise<{ identity: OfflineIdentity } | { error: string }> {
  const v = readVault(email);
  if (!v) {
    return { error: "No internet, and this login hasn't been used on this computer before. Connect to the internet to sign in the first time." };
  }
  if (v.tries >= MAX_TRIES) {
    return { error: "Too many wrong passwords while offline. Connect to the internet to sign in." };
  }
  const key = await deriveKey(password, unb64(v.salt), v.iterations);
  if ((await sign(key, "ibms-offline-login")) !== v.check) {
    writeVault({ ...v, tries: v.tries + 1 });
    return { error: "Wrong login ID or password." };
  }
  if ((await sign(key, signed(v))) !== v.tag) {
    forgetLogin(email);
    return { error: "The sign-in details saved on this computer were changed. Connect to the internet to sign in." };
  }
  if (Date.now() - Date.parse(v.lastOnlineAt) > OFFLINE_DAYS * DAY_MS) {
    return { error: `It's been more than ${OFFLINE_DAYS} days since you last signed in with internet. Connect to the internet to sign in.` };
  }
  keys.set(email.toLowerCase(), key);
  if (v.tries) writeVault({ ...v, tries: 0 });
  return { identity: v.identity };
}

/** Still within the 7 days since this person was last confirmed online (for staying signed in offline). */
export const withinOfflineWindow = (lastOnlineAt: string) => Date.now() - Date.parse(lastOnlineAt) <= OFFLINE_DAYS * DAY_MS;
