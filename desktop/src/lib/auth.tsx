import type { Session } from "@supabase/supabase-js";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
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
  signIn: (email: string, password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [permissions, setPermissions] = useState<MyPermission[]>([]);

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
      setSession(data.session);
      await loadIdentity(data.session);
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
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
  }, [loadIdentity]);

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
      signIn: async (email, password) => {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        return error ? error.message : null;
      },
      signOut: async () => {
        await supabase.auth.signOut();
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
