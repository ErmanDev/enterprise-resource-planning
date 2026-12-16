import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ACTIVITY_COLUMNS, type ActivityRow } from "./activity";
import { core, hr } from "./supabase";
import type {
  AccountWithoutLogin,
  DashboardCounts,
  ExpiringDocument,
  HeadcountRow,
  Lookup,
  PendingRequest,
} from "./types";

/** Throws Postgres/PostgREST errors so react-query shows them. */
function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

const LIVE = { refetchInterval: 60_000 } as const;

export const useDashboardCounts = (enabled: boolean) =>
  useQuery({
    queryKey: ["dashboard", "counts"],
    enabled,
    ...LIVE,
    queryFn: async () => unwrap<DashboardCounts>(await hr().from("v_dashboard_counts").select("*").single()),
  });

export const usePendingRequests = (enabled: boolean) =>
  useQuery({
    queryKey: ["dashboard", "pending"],
    enabled,
    ...LIVE,
    queryFn: async () =>
      unwrap<PendingRequest[]>(
        await hr().from("v_pending_requests").select("*").order("requested_at", { ascending: true }).limit(50),
      ),
  });

export const useHeadcount = (enabled: boolean) =>
  useQuery({
    queryKey: ["dashboard", "headcount"],
    enabled,
    queryFn: async () => unwrap<HeadcountRow[]>(await hr().from("v_headcount").select("*")),
  });

export const useExpiringDocuments = (enabled: boolean) =>
  useQuery({
    queryKey: ["dashboard", "expiring"],
    enabled,
    queryFn: async () =>
      unwrap<ExpiringDocument[]>(
        // Not doc_number: this is saved on the computer, and ID numbers are restricted.
        await hr()
          .from("v_expiring_documents")
          .select("id, ref_no, doc_type, expires_on, days_left, employee_id, employee_ref_no, employee_name, branch_id")
          .order("expires_on", { ascending: true }).limit(20),
      ),
  });

/** Enough rows for a short feed: one action is often several rows (lib/activity.ts). */
export const ACTIVITY_ROWS = 60;

export const useRecentActivity = (enabled: boolean) =>
  useQuery({
    queryKey: ["dashboard", "activity"],
    enabled,
    ...LIVE,
    queryFn: async () =>
      unwrap<ActivityRow[]>(
        await hr()
          .from("v_audit_trail")
          .select(ACTIVITY_COLUMNS)
          .order("occurred_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(ACTIVITY_ROWS)
          .returns<ActivityRow[]>(),
      ),
  });

export const useAccountsWithoutLogin = (enabled: boolean) =>
  useQuery({
    queryKey: ["dashboard", "no-login"],
    enabled,
    queryFn: async () =>
      unwrap<AccountWithoutLogin[]>(
        await hr().from("v_accounts_without_login").select("*").order("approved_at", { ascending: true }).limit(20),
      ),
  });

/** Role and branch names, to describe request payloads (role_id / branch_id). */
export const useLookups = () =>
  useQuery({
    queryKey: ["lookups"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [roles, branches] = await Promise.all([
        hr().from("roles").select("id, name"),
        core().from("branches").select("id, name"),
      ]);
      const toMap = (rows: Lookup[]) => new Map(rows.map((r) => [r.id, r.name]));
      return { roles: toMap(unwrap<Lookup[]>(roles)), branches: toMap(unwrap<Lookup[]>(branches)) };
    },
  });

export const useDecideRequest = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (args: { id: string; approve: boolean; note?: string }) =>
      unwrap(
        await hr().rpc("decide_request", {
          p_request_id: args.id,
          p_approve: args.approve,
          p_note: args.note?.trim() || null,
        }),
      ),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      void qc.invalidateQueries({ queryKey: ["approvals"] });
      void qc.invalidateQueries({ queryKey: ["employees"] });
    },
  });
};
