import type { Session } from "@supabase/supabase-js";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { hr, supabase } from "./supabase";

export interface Profile {
  employee_id: string;
  ref_no: string;
  first_name: string;
  last_name: string;
  position_title: string;
  branch_name: string | null;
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
  session: Session | null;
  /** undefined while loading; null when it couldn't be loaded or the login has no employee record. */
  profile: Profile | null | undefined;
  /** Holds hr.request.approve company-wide (same rule as the desktop approvals card). */
  canApprove: boolean;
  /** True after HR created or reset the login: the person must choose their own password. */
  mustChangePassword: boolean;
  signIn: (loginId: string, password: string) => Promise<string | null>;
  changePassword: (newPassword: string) => Promise<string | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [canApprove, setCanApprove] = useState(false);

  useEffect(() => {
    let active = true;
    const loadProfile = async (s: Session | null) => {
      setCanApprove(false);
      if (!s) return setProfile(null);
      setProfile(undefined); // never show the previous person's name while the new one loads
      const [p, perms] = await Promise.all([hr().rpc("my_profile"), hr().rpc("my_permissions")]);
      if (!active) return;
      setCanApprove(((perms.data as { permission_code: string; branch_id: string | null }[] | null) ?? []).some((x) => x.permission_code === "hr.request.approve" && x.branch_id === null));
      setProfile(((p.data as Profile[] | null) ?? [])[0] ?? null);
    };
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await loadProfile(data.session);
      if (active) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      // Token refreshes keep the same person; only reload on sign-in/out.
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") void loadProfile(s);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      loading,
      session,
      profile,
      canApprove,
      mustChangePassword: session?.user.user_metadata?.must_change_password === true,
      signIn: async (loginId, password) => {
        const { error } = await supabase.auth.signInWithPassword({ email: toLoginEmail(loginId), password });
        return error ? error.message : null;
      },
      changePassword: async (newPassword) => {
        const { error } = await supabase.auth.updateUser({ password: newPassword, data: { must_change_password: false } });
        return error ? error.message : null;
      },
      // "local" = only this phone; the default would also sign the person out on the office PC.
      signOut: async () => void (await supabase.auth.signOut({ scope: "local" })),
    }),
    [loading, session, profile, canApprove],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
