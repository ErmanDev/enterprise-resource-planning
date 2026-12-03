import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabase";

/** Staff sign in with their EMP number; Auth stores it as <emp>@staff.ibms.local. */
export const LOGIN_DOMAIN = "staff.ibms.local";

/**
 * Turns what someone typed in the sign-in box into the address Auth knows.
 * "EMP-0004", "emp0004", "0004" and "4" all become emp-0004@staff.ibms.local;
 * anything with an @ is used as typed.
 */
export function toLoginEmail(input: string): string {
  const v = input.trim();
  if (v.includes("@")) return v.toLowerCase();
  const m = v.match(/^(?:emp)?[\s-]*(\d{1,6})$/i);
  if (m) return `emp-${m[1].padStart(4, "0")}@${LOGIN_DOMAIN}`;
  return v.toLowerCase();
}

export interface LoginResult {
  login_id: string;
  temporary_password: string;
  employee_name: string;
}

/**
 * Calls the staff-login Edge Function; the database decides who may do this.
 * Lists are NOT refreshed on success: the employee would drop off the
 * "waiting for a login" list and take the one-time password with them.
 * Call refreshAfterHandover() once HR has noted the password.
 */
export const useManageLogin = () =>
  useMutation({
    mutationFn: async (args: { action: "create" | "reset"; employeeId: string }): Promise<LoginResult> => {
      const res = await supabase.functions.invoke<LoginResult>("staff-login", {
        body: { action: args.action, employee_id: args.employeeId },
      });
      if (res.error) {
        const ctx = (res.error as { context?: Response }).context;
        const body = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) : null;
        throw new Error(body?.error ?? "Could not reach the login service. Check the connection and try again.");
      }
      return res.data as LoginResult;
    },
  });

export const useRefreshAfterHandover = () => {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["employees"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
};
