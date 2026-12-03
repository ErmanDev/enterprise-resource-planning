import type { Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toLoginEmail } from "./logins";
import { hr, isConfigured, supabase } from "./supabase";
import type { MyPermission, MyProfile } from "./types";

interface AuthState {
  loading: boolean;
  session: Session | null;
  profile: MyProfile | null;
  permissions: MyPermission[];
  /** Holds the permission anywhere (company-wide or for at least one branch). */
  can: (code: string) => boolean;
  /** Holds the permission company-wide. */
  canGlobally: (code: string) => boolean;
  /** Holds the permission company-wide or for this branch (null branch = head office). */
  canFor: (code: string, branchId: string | null) => boolean;
  /** Branches where the permission applies: "all", or a list of branch ids. */
  branchesFor: (code: string) => "all" | string[];
  /** Sign in with an EMP number (e.g. EMP-0004) or an email address. */
  signIn: (loginId: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
  /** True after HR created or reset the login: the person must choose their own password. */
  mustChangePassword: boolean;
  /** Sets a new password for the signed-in person and clears the "must change" flag. */
  changePassword: (newPassword: string) => Promise<string | null>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [permissions, setPermissions] = useState<MyPermission[]>([]);
  const queryClient = useQueryClient();
  const lastUserId = useRef<string | null>(null);

  const loadIdentity = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null);
      setPermissions([]);
      return;
    }
    const [p, perms] = await Promise.all([hr().rpc("my_profile"), hr().rpc("my_permissions")]);
    setProfile(((p.data as MyProfile[] | null) ?? [])[0] ?? null);
    setPermissions((perms.data as MyPermission[] | null) ?? []);
  }, []);

  useEffect(() => {
    if (!isConfigured) {
      setLoading(false);
      return;
    }
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      lastUserId.current = data.session?.user.id ?? null;
      setSession(data.session);
      await loadIdentity(data.session);
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      // A different person (or nobody) is now signed in: drop everything the
      // previous person loaded, so a shared office PC never shows one user's
      // data to the next, even for a moment.
      const userId = s?.user.id ?? null;
      if (userId !== lastUserId.current) {
        queryClient.clear();
        lastUserId.current = userId;
      }
      setSession(s);
      // Token refreshes keep the same identity; only reload on sign-in/out.
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        void loadIdentity(s);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [loadIdentity, queryClient]);

  const value = useMemo<AuthState>(() => {
    const codes = new Set(permissions.map((p) => p.permission_code));
    const globalCodes = new Set(permissions.filter((p) => p.branch_id === null).map((p) => p.permission_code));
    return {
      loading,
      session,
      profile,
      permissions,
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
        const { error } = await supabase.auth.signInWithPassword({ email: toLoginEmail(loginId), password });
        return error ? error.message : null;
      },
      mustChangePassword: session?.user.user_metadata?.must_change_password === true,
      changePassword: async (newPassword) => {
        const { error } = await supabase.auth.updateUser({
          password: newPassword,
          data: { must_change_password: false },
        });
        return error ? error.message : null;
      },
      signOut: async () => {
        // "local" = only this app; the default "global" would also sign the person out on their phone.
        await supabase.auth.signOut({ scope: "local" });
      },
      reload: () => loadIdentity(session),
    };
  }, [loading, session, profile, permissions, loadIdentity]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}

/** Dashboard heading based on what the user can do. */
export function useRoleTitle(): string {
  const { can, canGlobally } = useAuth();
  if (can("dashboard.ceo.view")) return "CEO dashboard";
  if (canGlobally("hr.sensitive.manage")) return "HR dashboard";
  if (can("core.config.manage")) return "Admin dashboard";
  return "Dashboard";
}
