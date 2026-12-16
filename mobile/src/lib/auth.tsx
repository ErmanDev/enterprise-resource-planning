import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Session } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { setLiveUser } from "./live";
import { checkNow, isNetworkError, isOnline, onOnlineChange } from "./net";
import { forgetLogin, refreshLogin, rememberLogin, unlockOffline, withinOfflineWindow, type OfflineIdentity } from "./offlineAuth";
import { flush, setOutboxUser } from "./outbox";
import { hr, supabase } from "./supabase";

export interface Profile {
  employee_id: string;
  ref_no: string;
  first_name: string;
  last_name: string;
  position_title: string;
  branch_name: string | null;
}

/** One of the roles assigned to the person. */
export interface MyRole {
  role_id: string;
  code: string;
  name: string;
  /** Where the role applies; null = company-wide. */
  branches: string | null;
  is_chosen: boolean;
}

/**
 * Same rule as the desktop app: "EMP-0004", "emp0004" and "4" all become
 * emp-0004@staff.ibms.local; anything with an @ is used as typed.
 */
export function toLoginEmail(input: string): string {
  const v = input.trim();
  if (v.includes("@")) return v.toLowerCase();
  const m = v.match(/^(?:emp)?[\s-]*(\d{1,6})$/i);
  return m ? `emp-${m[1].padStart(4, "0")}@staff.ibms.local` : v.toLowerCase();
}

interface AuthState {
  loading: boolean;
  /** The signed-in person, online or offline. */
  user: { id: string; email: string } | null;
  session: Session | null;
  /** Signed in without a live login (no internet): changes wait on the phone. */
  offline: boolean;
  /** A message for the sign-in screen (e.g. the password was changed elsewhere). */
  notice: string | null;
  /** undefined while loading; null when it couldn't be loaded or the login has no employee record. */
  profile: Profile | null | undefined;
  /** Every role assigned to me. */
  roles: MyRole[];
  /** The role I'm working as; null = none, or several and none chosen yet. undefined = details kept by an older version of the app. */
  role: MyRole | null | undefined;
  /** Work as another of my roles, without signing out. Needs a connection. */
  chooseRole: (roleId: string) => Promise<string | null>;
  /** The active role holds hr.request.approve company-wide (same rule as the desktop approvals card). */
  canApprove: boolean;
  /** True after HR created or reset the login: the person must choose their own password. */
  mustChangePassword: boolean;
  /** Works offline after one online sign-in on this phone in the last 7 days. */
  signIn: (loginId: string, password: string) => Promise<string | null>;
  changePassword: (newPassword: string) => Promise<string | null>;
  signOut: () => Promise<void>;
}

/** The signed-in person as last seen by the server, kept so the app opens without internet. */
interface Who {
  userId: string;
  email: string;
  profile: Profile | null;
  canApprove: boolean;
  /** Missing in details kept by an older version of the app. */
  roles?: MyRole[];
  lastOnlineAt: string;
}

const WHO = "ibms:who";
async function readWho(): Promise<Who | null> {
  try {
    return JSON.parse((await AsyncStorage.getItem(WHO)) ?? "null") as Who | null;
  } catch {
    return null;
  }
}
const writeWho = (w: Who) => AsyncStorage.setItem(WHO, JSON.stringify(w));
const clearWho = () => AsyncStorage.removeItem(WHO);
const toIdentity = (w: Who): OfflineIdentity => ({ userId: w.userId, email: w.email, profile: w.profile, canApprove: w.canApprove, roles: w.roles });
const chosenRole = (w: Who | null | undefined) => (w?.roles ? (w.roles.find((r) => r.is_chosen) ?? null) : undefined);
/** Set only for people with several roles: what they see and queue belongs to one of them. */
const sharedRoleId = (w: Who | null) => ((w?.roles?.length ?? 0) > 1 ? (chosenRole(w)?.role_id ?? null) : null);
const mustChange = (s: Session) => s.user.user_metadata?.must_change_password === true;

// Memory only, never written anywhere:
// the password of an offline sign-in, to sign in for real once the connection is back;
let offlinePassword: { email: string; password: string } | null = null;
// the password of an online sign-in, until the person's details have loaded and can be kept for offline sign-in.
let toRemember: { email: string; password: string } | null = null;

/** Name, roles and approval right from the server; the last known ones if it can't be reached. */
async function loadIdentity(s: Session, shown: Who | null): Promise<Who> {
  const email = (s.user.email ?? "").toLowerCase();
  const load = () => Promise.all([hr().rpc("my_profile"), hr().rpc("my_permissions"), hr().rpc("my_roles")]);
  const cached = shown ?? (await readWho());
  let [p, perms, roles] = await load();
  // Back from offline: a new sign-in on the server, but the person is still working as the same role.
  const before = cached?.userId === s.user.id ? chosenRole(cached) : null;
  const held = (roles.data as MyRole[] | null) ?? [];
  if (before && !held.some((r) => r.is_chosen) && held.some((r) => r.role_id === before.role_id)) {
    await hr().rpc("set_active_role", { p_role_id: before.role_id });
    [p, perms, roles] = await load();
  }
  const err = p.error ?? perms.error ?? roles.error;
  if (err) {
    if (isNetworkError(err) && cached?.userId === s.user.id) return cached;
    return { userId: s.user.id, email, profile: null, canApprove: false, roles: [], lastOnlineAt: new Date().toISOString() };
  }
  const w: Who = {
    userId: s.user.id,
    email,
    profile: ((p.data as Profile[] | null) ?? [])[0] ?? null,
    canApprove: ((perms.data as { permission_code: string; branch_id: string | null }[] | null) ?? []).some(
      (x) => x.permission_code === "hr.request.approve" && x.branch_id === null,
    ),
    roles: (roles.data as MyRole[] | null) ?? [],
    lastOnlineAt: new Date().toISOString(),
  };
  await writeWho(w);
  if (toRemember?.email === email && !mustChange(s)) await rememberLogin(email, toRemember.password, toIdentity(w));
  else await refreshLogin(toIdentity(w));
  toRemember = null;
  return w;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  // undefined = a live login whose details are still loading (never show the previous person meanwhile)
  const [who, setWho] = useState<Who | null | undefined>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const live = useRef(false);
  const whoRef = useRef<Who | null>(null);

  /** Switches the app to this person (outbox, offline state) or to nobody. */
  const apply = useCallback((w: Who | null, isLive: boolean) => {
    live.current = isLive && w !== null;
    whoRef.current = w;
    setWho(w);
    setOutboxUser(w?.userId ?? null, w?.profile?.employee_id ?? null, live.current, sharedRoleId(w));
    setLiveUser(live.current ? (w?.profile?.employee_id ?? null) : null);
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(async ({ data, error }) => {
      if (!active) return;
      if (data.session) {
        setSession(data.session);
        setWho(undefined);
        apply(await loadIdentity(data.session, whoRef.current), true);
      } else if (error && isNetworkError(error)) {
        // Signed in last time and never signed out, but the server can't be reached: carry on offline.
        const cached = await readWho();
        if (cached && withinOfflineWindow(cached.lastOnlineAt)) apply(cached, false);
      }
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "INITIAL_SESSION") return; // handled by getSession above
      if (s) {
        setSession(s);
        // First live login, a new person, or back from offline: (re)load who they are.
        if (event === "SIGNED_IN" || event === "USER_UPDATED" || !live.current || whoRef.current?.userId !== s.user.id) {
          if (whoRef.current?.userId !== s.user.id) setWho(undefined);
          setTimeout(() => {
            void loadIdentity(s, whoRef.current).then((w) => apply(w, true));
          }, 0);
        } else {
          void flush(); // fresh token: send anything still waiting
        }
      } else if (event === "SIGNED_OUT") {
        setSession(null);
        offlinePassword = null;
        void clearWho();
        apply(null, false);
      }
    });
    // Back online while signed in offline: sign in for real, then everything waiting is sent.
    const offOnline = onOnlineChange((on) => {
      if (!on || live.current || !whoRef.current) return;
      if (offlinePassword) {
        const { email, password } = offlinePassword;
        void supabase.auth.signInWithPassword({ email, password }).then(async ({ error }) => {
          if (!error || isNetworkError(error)) return;
          await forgetLogin(email);
          offlinePassword = null;
          await clearWho();
          setNotice("Your password was changed since you last signed in with internet. Sign in with the new one. Anything you saved offline is kept and sends after you sign in.");
          apply(null, false);
        });
      } else {
        void supabase.auth.refreshSession(); // success → TOKEN_REFRESHED; a revoked login → SIGNED_OUT
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
      offOnline();
    };
  }, [apply]);

  const value = useMemo<AuthState>(
    () => ({
      loading,
      user: who ? { id: who.userId, email: who.email } : null,
      session,
      offline: Boolean(who) && !session,
      notice,
      profile: who === undefined ? undefined : (who?.profile ?? null),
      canApprove: who?.canApprove ?? false,
      roles: who?.roles ?? [],
      role: chosenRole(who),
      chooseRole: async (roleId) => {
        if (!session) return "Connect to the internet to change your role.";
        const { error } = await hr().rpc("set_active_role", { p_role_id: roleId });
        if (error) return isNetworkError(error) ? "Connect to the internet to change your role." : error.message;
        apply(await loadIdentity(session, whoRef.current), true);
        return null;
      },
      mustChangePassword: session ? mustChange(session) : false,
      signIn: async (loginId, password) => {
        const email = toLoginEmail(loginId);
        setNotice(null);
        if (!isOnline()) await checkNow();
        if (isOnline()) {
          toRemember = { email, password };
          const { error } = await supabase.auth.signInWithPassword({ email, password });
          if (!error) return null;
          toRemember = null;
          if (!isNetworkError(error)) return error.message;
        }
        // No connection: check the password against what this phone kept from the last online sign-in.
        const r = await unlockOffline(email, password);
        if ("error" in r) return r.error;
        offlinePassword = { email, password };
        apply({ ...(r.identity as Omit<Who, "lastOnlineAt">), lastOnlineAt: new Date().toISOString() }, false);
        return null;
      },
      changePassword: async (newPassword) => {
        const { error } = await supabase.auth.updateUser({ password: newPassword, data: { must_change_password: false } });
        if (!error && who) await rememberLogin(who.email, newPassword, toIdentity(who));
        return error ? error.message : null;
      },
      signOut: async () => {
        offlinePassword = null;
        toRemember = null;
        await clearWho();
        // "local" = only this phone; the default would also sign the person out on the office PC.
        // Offline it still clears the login here. The offline sign-in details stay for next time.
        await supabase.auth.signOut({ scope: "local" });
        setSession(null);
        apply(null, false);
      },
    }),
    [loading, session, who, notice, apply],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
