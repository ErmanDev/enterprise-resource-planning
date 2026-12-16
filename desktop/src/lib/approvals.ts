import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { hr } from "./supabase";
import type { EmployeeStatus, RequestStatus, RequestType } from "./types";
import { PAGE_SIZE } from "./paging";

export interface QueueRow {
  id: string;
  ref_no: string;
  request_type: RequestType;
  payload: Record<string, string | null>;
  reason: string | null;
  status: RequestStatus;
  requested_at: string;
  decided_at: string | null;
  decision_note: string | null;
  requested_by: string;
  requested_by_name: string | null;
  decided_by: string | null;
  decided_by_name: string | null;
  employee_id: string;
  employee_ref_no: string;
  employee_name: string;
  position_title: string;
  employee_status: EmployeeStatus;
  branch_id: string | null;
  branch_name: string;
}

export type QueueTab = "pending" | "mine" | "history";

export interface QueueFilters {
  tab: QueueTab;
  type: RequestType | "";
  branch: string; // "" = all, "head-office", or a branch id
  status: RequestStatus | ""; // history only
  search: string;
  page: number;
  me: string | undefined;
}


export const useRequestQueue = (f: QueueFilters) =>
  useQuery({
    queryKey: ["approvals", "queue", f],
    // Keep the old rows while paging or filtering within a tab, but never show
    // one tab's rows under another tab's layout.
    placeholderData: (prev, prevQuery) =>
      (prevQuery?.queryKey[2] as QueueFilters | undefined)?.tab === f.tab ? keepPreviousData(prev) : undefined,
    enabled: f.tab !== "mine" || Boolean(f.me),
    refetchInterval: f.tab === "pending" ? 60_000 : false,
    queryFn: async () => {
      let q = hr().from("v_request_queue").select("*", { count: "exact" });

      if (f.tab === "pending") {
        // The whole queue: it is short, and grouping by person needs every row.
        q = q.eq("status", "pending").order("requested_at", { ascending: true }).limit(500);
      } else {
        if (f.tab === "mine") q = q.eq("requested_by", f.me!);
        if (f.tab === "history") q = f.status ? q.eq("status", f.status) : q.neq("status", "pending");
        else if (f.status) q = q.eq("status", f.status);
        q = q
          .order(f.tab === "history" ? "decided_at" : "requested_at", { ascending: false })
          .range(f.page * PAGE_SIZE, f.page * PAGE_SIZE + PAGE_SIZE - 1);
      }

      if (f.type) q = q.eq("request_type", f.type);
      if (f.branch === "head-office") q = q.is("branch_id", null);
      else if (f.branch) q = q.eq("branch_id", f.branch);

      const term = f.search.trim().replace(/[%,()"\\*]/g, " ").replace(/\s+/g, " ").trim();
      if (term) {
        const like = `"%${term}%"`;
        q = q.or(`employee_name.ilike.${like},employee_ref_no.ilike.${like},ref_no.ilike.${like}`);
      }

      const res = await q;
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as QueueRow[], total: res.count ?? 0 };
    },
  });

/** Number of requests waiting for a decision (sidebar badge). */
export const usePendingCount = (enabled: boolean) =>
  useQuery({
    queryKey: ["approvals", "count"],
    enabled,
    refetchInterval: 60_000,
    queryFn: async () => {
      const res = await hr().from("v_request_queue").select("id", { count: "exact", head: true }).eq("status", "pending");
      if (res.error) throw new Error(res.error.message);
      return res.count ?? 0;
    },
  });
