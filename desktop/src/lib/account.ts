import { useQuery } from "@tanstack/react-query";
import type { DecisionRow } from "./decisions";
import { core, hr } from "./supabase";
import type { RequestRow } from "./types";

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export interface DataAccessRow {
  occurred_at: string;
  viewer_name: string;
  viewer_position: string;
  purpose: string | null;
  was_me: boolean;
}

/** Who opened my restricted HR record (government IDs, pay, emergency contact). */
export const useMyDataAccess = () =>
  useQuery({
    queryKey: ["account", "access"],
    queryFn: async () => unwrap<DataAccessRow[]>(await hr().rpc("my_data_access", { p_limit: 50 })),
  });

/** Decided changes to my account (roles, transfers, suspensions...). Pending ones stay with management. */
export const useMyAccountChanges = (employeeId: string | undefined) =>
  useQuery({
    queryKey: ["account", "changes", employeeId],
    enabled: Boolean(employeeId),
    queryFn: async () =>
      unwrap<RequestRow[]>(
        await hr()
          .from("v_requests")
          .select("*")
          .eq("employee_id", employeeId!)
          .neq("status", "pending")
          .order("decided_at", { ascending: false })
          .limit(20),
      ),
  });

/** Open decisions I am carrying out. */
export const useMyDecisions = (employeeId: string | undefined) =>
  useQuery({
    queryKey: ["decisions", "mine", employeeId],
    enabled: Boolean(employeeId),
    queryFn: async () =>
      unwrap<DecisionRow[]>(
        await core()
          .from("v_decisions")
          .select("*")
          .eq("owner_id", employeeId!)
          .in("status", ["open", "in_progress"])
          .order("due_on", { ascending: true, nullsFirst: false }),
      ),
  });
