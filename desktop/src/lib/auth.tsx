import type { Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { switchCache } from "./cache";
import { setLiveUser } from "./live";
import { toLoginEmail } from "./logins";
import { checkNow, isNetworkError, isOnline, onOnlineChange, setLoginPending } from "./net";
import { forgetLogin, refreshLogin, rememberLogin, unlockOffline, withinOfflineWindow, type OfflineIdentity } from "./offlineAuth";
import { flush, setOutboxUser } from "./outbox";
import { hr, isConfigured, supabase } from "./supabase";
import type { MyPermission, MyProfile, MyRole } from "./types";

interface AuthState {
  loading: boolean;
  /** The signed-in person, online or offline. */
  user: { id: string; email: string } | null;
  /** Live server login; null while signed in offline. */
  session: Session | null;
  /** Signed in without a live login (no internet): changes wait on this computer. */
  offline: boolean;
  /** A message for the sign-in screen (e.g. the password was changed elsewhere). */
  notice: string | null;
  profile: MyProfile | null;
  /** Of the active role only. */
  permissions: MyPermission[];
  /** Every role assigned to me. */
  roles: MyRole[];
  /** The role I'm working as. Null with several roles and none chosen yet. */
  role: MyRole | null;
  /** Work as another of my roles, without signing out. Needs a connection. */
  chooseRole: (roleId: string) => Promise<string | null>;
  /** Holds the permission anywhere (company-wide or for at least one branch). */
  can: (code: string) => boolean;
  /** Holds the permission company-wide. */
  canGlobally: (code: string) => boolean;
  /** Holds the permission company-wide or for this branch (null branch = head office). */
  canFor: (code: string, branchId: string | null) => boolean;
  /** Branches where the permission applies: "all", or a list of branch ids. */
  branchesFor: (code: string) => "all" | string[];
  /** Sign in with an EMP number (e.g. EMP-0004) or an email address. Works offline after one online sign-in. */
  signIn: (loginId: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
  /** True after HR created or reset the login: the person must choose their own password. */
  mustChangePassword: boolean;
  /** Sets a new password for the signed-in person and clears the "must change" flag. */
  changePassword: (newPassword: string) => Promise<string | null>;
}

/** The signed-in person as last seen by the server, kept so the app opens without internet. */
interface Who {
  userId: string;
  email: string;
  profile: MyProfile | null;
  permissions: MyPermission[];
  roles: MyRole[];
  lastOnlineAt: string;
}

const WHO = "ibms:who";
const readWho = (): Who | null => {
  try {
    return JSON.parse(localStorage.getItem(WHO) ?? "null") as Who | null;
  } catch {
    return null;
  }
};
const writeWho = (w: Who) => localStorage.setItem(WHO, JSON.stringify(w));
const clearWho = () => localStorage.removeItem(WHO);
const toIdentity = (w: Who): OfflineIdentity => ({ userId: w.userId, email: w.email, profile: w.profile, permissions: w.permissions, roles: w.roles });
// Details kept by an older version of the app have no roles.
const chosenRole = (w: Who | null | undefined) => w?.roles?.find((r) => r.is_chosen) ?? null;
/** Set only for people with several roles: what they see and queue belongs to one of them. */
const sharedRoleId = (w: Who | null) => ((w?.roles?.length ?? 0) > 1 ? (chosenRole(w)?.role_id ?? "none") : null);
const mustChange = (s: Session) => s.user.user_metadata?.must_change_password === true;

// Memory only, never written anywhere:
// the password of an offline sign-in, to sign in for real once the connection is back;
let offlinePassword: { email: string; password: string } | null = null;
// the password of an online sign-in, until the person's details have loaded and can be kept for offline sign-in.
let toRemember: { email: string; password: string } | null = null;

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [who, setWho] = useState<Who | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const live = useRef(false);
  const whoRef = useRef<Who | null>(null);

  /** Switches the app to this person (screen cache, outbox) or to nobody. */
  const apply = useCallback(
    async (w: Who | null, isLive: boolean) => {
      live.current = isLive && w !== null;
      whoRef.current = w;
      const roleId = sharedRoleId(w);
      await switchCache(queryClient, w && (roleId ? `${w.userId}:${roleId}` : w.userId));
      setWho(w);
      setLoginPending(w !== null && !live.current);
      setOutboxUser(w?.userId ?? null, live.current, roleId === "none" ? null : roleId);
      setLiveUser(live.current ? (w?.profile?.employee_id ?? null) : null);
    },
    [queryClient],
  );

  /** Name and permissions from the server; the last known ones if it can't be reached. */
  const loadIdentity = useCallback(async (s: Session): Promise<Who> => {
    const email = (s.user.email ?? "").toLowerCase();
    const load = () => Promise.all([hr().rpc("my_profile"), hr().rpc("my_permissions"), hr().rpc("my_roles")]);
    const cached = whoRef.current ?? readWho();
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
      return { userId: s.user.id, email, profile: null, permissions: [], roles: [], lastOnlineAt: new Date().toISOString() };
    }
    const w: Who = {
      userId: s.user.id,
      email,
      profile: ((p.data as MyProfile[] | null) ?? [])[0] ?? null,
      permissions: (perms.data as MyPermission[] | null) ?? [],
      roles: (roles.data as MyRole[] | null) ?? [],
      lastOnlineAt: new Date().toISOString(),
    };
    writeWho(w);
    if (toRemember?.email === email && !mustChange(s)) await rememberLogin(email, toRemember.password, toIdentity(w));
    else await refreshLogin(toIdentity(w));
    toRemember = null;
    return w;
  }, []);

  useEffect(() => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    let active = true;
    supabase.auth.getSession().then(async ({ data, error }) => {
      if (!active) return;
      if (data.session) {
        setSession(data.session);
        await apply(await loadIdentity(data.session), true);
      } else if (error && isNetworkError(error)) {
        // Signed in last time and never signed out, but the server can't be reached: carry on offline.
        const cached = readWho();
        if (cached && withinOfflineWindow(cached.lastOnlineAt)) await apply(cached, false);
      }
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "INITIAL_SESSION") return; // handled by getSession above
      if (s) {
        setSession(s);
        // First live login, a new person, or back from offline: (re)load who they are.
        if (event === "SIGNED_IN" || event === "USER_UPDATED" || !live.current || whoRef.current?.userId !== s.user.id) {
          setTimeout(() => {
            void loadIdentity(s).then((w) => apply(w, true));
          }, 0);
        } else {
          void flush(); // fresh token: send anything still waiting
        }
      } else if (event === "SIGNED_OUT") {
        setSession(null);
        offlinePassword = null;
        clearWho();
        void apply(null, false);
      }
    });
    // Back online while signed in offline: sign in for real, then everything waiting is sent.
    const offOnline = onOnlineChange((on) => {
      if (!on || live.current || !whoRef.current) return;
      if (offlinePassword) {
        const { email, password } = offlinePassword;
        void supabase.auth.signInWithPassword({ email, password }).then(({ error }) => {
          if (!error || isNetworkError(error)) return;
          forgetLogin(email);
          offlinePassword = null;
          clearWho();
          setNotice("Your password was changed since you last signed in with internet. Sign in with the new one. Anything you saved offline is kept and sends after you sign in.");
          void apply(null, false);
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
  }, [apply, loadIdentity]);

  const value = useMemo<AuthState>(() => {
    const permissions = who?.permissions ?? [];
    const codes = new Set(permissions.map((p) => p.permission_code));
    const globalCodes = new Set(permissions.filter((p) => p.branch_id === null).map((p) => p.permission_code));
    return {
      loading,
      user: who ? { id: who.userId, email: who.email } : null,
      session,
      offline: Boolean(who) && !session,
      notice,
      profile: who?.profile ?? null,
      permissions,
      roles: who?.roles ?? [],
      role: chosenRole(who),
      chooseRole: async (roleId) => {
        if (!session) return "Connect to the internet to change your role.";
        const { error } = await hr().rpc("set_active_role", { p_role_id: roleId });
        if (error) return isNetworkError(error) ? "Connect to the internet to change your role." : error.message;
        await apply(await loadIdentity(session), true);
        return null;
      },
      can: (code) => codes.has(code),
      canGlobally: (code) => globalCodes.has(code),
      canFor: (code, branchId) =>
        globalCodes.has(code) ||
        (branchId !== null && permissions.some((p) => p.permission_code === code && p.branch_id === branchId)),
      branchesFor: (code) =>
        globalCodes.has(code)
          ? "all"
          : permissions.filter((p) => p.permission_code === code && p.branch_id).map((p) => p.branch_id as string),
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
        // No connection: check the password against what this computer kept from the last online sign-in.
        const r = await unlockOffline(email, password);
        if ("error" in r) return r.error;
        offlinePassword = { email, password };
        await apply({ ...(r.identity as Omit<Who, "lastOnlineAt">), lastOnlineAt: new Date().toISOString() }, false);
        return null;
      },
      mustChangePassword: session ? mustChange(session) : false,
      changePassword: async (newPassword) => {
        const { error } = await supabase.auth.updateUser({
          password: newPassword,
          data: { must_change_password: false },
        });
        if (!error && who) await rememberLogin(who.email, newPassword, toIdentity(who));
        return error ? error.message : null;
      },
      signOut: async () => {
        offlinePassword = null;
        toRemember = null;
        clearWho();
        // "local" = only this app; the default "global" would also sign the person out on their phone.
        // Offline it still clears the login here. The offline sign-in details stay for next time.
        await supabase.auth.signOut({ scope: "local" });
        setSession(null);
        await apply(null, false);
      },
      reload: async () => {
        if (session) await apply(await loadIdentity(session), true);
      },
    };
  }, [loading, session, who, notice, apply, loadIdentity]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** Dashboard heading based on what the user can do. */
export function useRoleTitle(): string {
  const { can, canGlobally, role } = useAuth();
  if (can("dashboard.ceo.view")) return "CEO dashboard";
  if (canGlobally("hr.sensitive.manage")) return "HR dashboard";
  if (can("core.config.manage")) return "Admin dashboard";
  return role?.name ?? "Dashboard";
}
