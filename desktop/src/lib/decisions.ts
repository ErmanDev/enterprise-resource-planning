import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

export type DecisionCategory =
  | "pricing"
  | "branch"
  | "staffing"
  | "equipment"
  | "supplier"
  | "production"
  | "policy"
  | "finance"
  | "other";
export type DecisionStatus = "open" | "in_progress" | "done" | "cancelled";
export type DecisionVisibility = "leadership" | "all_staff";

export const categoryLabel: Record<DecisionCategory, string> = {
  pricing: "Pricing",
  branch: "Branch",
  staffing: "Staffing",
  equipment: "Equipment",
  supplier: "Supplier",
  production: "Production",
  policy: "Policy",
  finance: "Finance",
  other: "Other",
};

export const decisionStatusLabel: Record<DecisionStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  done: "Done",
  cancelled: "Cancelled",
};

export const decisionStatusTone = {
  open: "amber",
  in_progress: "blue",
  done: "green",
  cancelled: "stone",
} as const;

export interface DecisionRow {
  id: string;
  ref_no: string;
  title: string;
  category: DecisionCategory;
  decision: string;
  reason: string | null;
  decided_on: string;
  decided_by: string | null;
  decided_by_name: string | null;
  branch_id: string | null;
  branch_name: string;
  owner_id: string | null;
  owner_name: string | null;
  due_on: string | null;
  status: DecisionStatus;
  visibility: DecisionVisibility;
  created_at: string;
  updated_at: string;
  overdue: boolean;
  note_count: number;
}

export interface DecisionNote {
  id: string;
  decision_id: string;
  note: string;
  status_from: DecisionStatus | null;
  status_to: DecisionStatus | null;
  created_at: string;
  created_by_name: string;
}

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export const DECISION_PAGE = 20;

export interface DecisionFilters {
  show: "active" | "done" | "cancelled" | "all";
  category: DecisionCategory | "";
  search: string;
  page: number;
}

export const useDecisions = (f: DecisionFilters) =>
  useQuery({
    queryKey: ["decisions", "list", f],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_decisions").select("*", { count: "exact" });
      if (f.show === "active") {
        // What still needs doing: overdue and soonest first.
        q = q.in("status", ["open", "in_progress"]).order("due_on", { ascending: true, nullsFirst: false });
      } else if (f.show !== "all") {
        q = q.eq("status", f.show);
      }
      q = q.order("decided_on", { ascending: false }).range(f.page * DECISION_PAGE, f.page * DECISION_PAGE + DECISION_PAGE - 1);
      if (f.category) q = q.eq("category", f.category);
      const term = f.search.trim().replace(/[%,()"\\*]/g, " ").replace(/\s+/g, " ").trim();
      if (term) {
        const like = `"%${term}%"`;
        q = q.or(`title.ilike.${like},decision.ilike.${like},ref_no.ilike.${like}`);
      }
      const res = await q;
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as DecisionRow[], total: res.count ?? 0 };
    },
  });

export const useDecision = (id: string | undefined) =>
  useQuery({
    queryKey: ["decisions", "one", id],
    enabled: Boolean(id),
    queryFn: async () => unwrap<DecisionRow | null>(await core().from("v_decisions").select("*").eq("id", id!).maybeSingle()),
  });

export const useDecisionNotes = (id: string | undefined) =>
  useQuery({
    queryKey: ["decisions", "notes", id],
    enabled: Boolean(id),
    queryFn: async () =>
      unwrap<DecisionNote[]>(
        await core().from("v_decision_notes").select("*").eq("decision_id", id!).order("created_at", { ascending: true }),
      ),
  });

/** Open and in-progress decisions for the dashboard card, overdue first. */
export const useActiveDecisions = (enabled: boolean) =>
  useQuery({
    queryKey: ["decisions", "active"],
    enabled,
    refetchInterval: 60_000,
    queryFn: async () =>
      unwrap<DecisionRow[]>(
        await core()
          .from("v_decisions")
          .select("*")
          .in("status", ["open", "in_progress"])
          .order("due_on", { ascending: true, nullsFirst: false })
          .order("decided_on", { ascending: false })
          .limit(8),
      ),
  });

export interface DecisionInput {
  title: string;
  category: DecisionCategory;
  decision: string;
  reason: string | null;
  decided_on: string;
  branch_id: string | null;
  owner_id: string | null;
  due_on: string | null;
  visibility: DecisionVisibility;
}

export const useSaveDecision = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { id?: string; businessUnitId: string; values: DecisionInput; status?: DecisionStatus }) =>
      a.id
        ? unwrap<{ id: string }>(await core().from("decisions").update(a.values).eq("id", a.id).select("id").single())
        : unwrap<{ id: string }>(
            await core()
              .from("decisions")
              .insert({ ...a.values, business_unit_id: a.businessUnitId, status: a.status ?? "open" })
              .select("id")
              .single(),
          ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["decisions"] }),
  });
};

export const useAddDecisionNote = (decisionId: string) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { note: string; status: DecisionStatus | null }) =>
      unwrap(await core().rpc("add_decision_note", { p_decision_id: decisionId, p_note: a.note, p_status: a.status })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["decisions"] }),
  });
};
