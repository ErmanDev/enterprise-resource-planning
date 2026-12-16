import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { DecisionRow } from "./decisions";
import { core, hr } from "./supabase";
import type { RequestRow } from "./types";
import { PAGE_SIZE } from "./paging";

const range = (page: number) => [page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1] as const;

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

/**
 * Who opened my restricted HR record (government IDs, pay, emergency contact), one page at a time.
 * The server keeps the newest 200 views for this list; opening it is rare, so that covers years.
 */
export const useMyDataAccess = (page: number) =>
  useQuery({
    queryKey: ["account", "access", page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await hr().rpc("my_data_access", { p_limit: 200 }, { count: "exact" }).range(...range(page));
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as DataAccessRow[], total: res.count ?? 0 };
    },
  });

/** How many times someone other than me opened my restricted record. */
export const useOthersViewCount = () =>
  useQuery({
    queryKey: ["account", "access", "others"],
    queryFn: async () => {
      const res = await hr().rpc("my_data_access", { p_limit: 200 }, { count: "exact", head: true }).eq("was_me", false);
      if (res.error) throw new Error(res.error.message);
      return res.count ?? 0;
    },
  });

/** Decided changes to my account (roles, transfers, suspensions...). Pending ones stay with management. */
export const useMyAccountChanges = (employeeId: string | undefined, page: number) =>
  useQuery({
    queryKey: ["account", "changes", employeeId, page],
    enabled: Boolean(employeeId),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await hr()
        .from("v_requests")
        .select("*", { count: "exact" })
        .eq("employee_id", employeeId!)
        .neq("status", "pending")
        .order("decided_at", { ascending: false })
        .order("id")
        .range(...range(page));
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as RequestRow[], total: res.count ?? 0 };
    },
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
