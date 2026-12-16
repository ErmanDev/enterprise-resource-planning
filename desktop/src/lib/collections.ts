import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAll } from "./export";
import { core } from "./supabase";
import { save } from "./outbox";
import { formatPeso, todayIso } from "./format";
import { PAGE_SIZE } from "./paging";

export type CollectionStatus = "unpaid" | "short" | "settled" | "over";

export const statusLabel: Record<CollectionStatus, string> = { unpaid: "Pending", short: "Shortage", settled: "Settled", over: "Excess" };
export const statusTone = { unpaid: "red", short: "amber", settled: "green", over: "blue" } as const;

/** Set once a payment is voided; it then counts in no total. */
export interface Voidable {
  /** Missing only on rows kept from before payments could be voided. */
  id?: string;
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
}

export interface Payment extends Voidable {
  ref_no: string;
  received_on: string;
  cash: number;
  gcash: number;
  note: string | null;
  received_by: string | null;
}

export type SettlementKind = "deduction" | "write_off" | "refund" | "kept";

/** Shortages close by deduction or write-off; excess by refund or keeping it. */
export const settlementLabel: Record<SettlementKind, string> = {
  deduction: "Taken from pay",
  write_off: "Written off",
  refund: "Handed back",
  kept: "Kept by the company",
};

export interface Settlement {
  ref_no: string;
  kind: SettlementKind;
  amount: number;
  reason: string;
  settled_on: string;
  settled_by: string | null;
}

/** One daily report: what was expected, what has come in. */
export interface CollectionRow {
  report_id: string;
  report_ref: string;
  report_date: string;
  location_id: string;
  location_name: string;
  location_kind: "vendor" | "kiosk";
  branch_id: string | null;
  branch_name: string;
  reported_by: string;
  /** Everything accounted for that day, before deductions. */
  sales: number;
  sales_split: { balut: number; penoy: number; other: number } | null;
  /** Approved only. */
  salary_deductions: number;
  other_deductions: number;
  pending_deductions: number;
  /** Damage or returns on the report are still to be checked. */
  review_pending: boolean;
  /** Final expected remittance: sales less approved deductions. */
  expected: number;
  declared: number;
  collected_cash: number;
  collected_gcash: number;
  collected: number;
  balance: number;
  status: CollectionStatus;
  payments: Payment[];
  settlements: Settlement[];
}

export type CollectionView = { mode: "day"; day: string } | { mode: "outstanding" };

const collectionQuery = (view: CollectionView) => {
  const q = core().from("v_collections").select("*", { count: "exact" });
  return (
    view.mode === "day"
      ? q.eq("report_date", view.day).order("branch_name").order("location_name")
      : q.in("status", ["unpaid", "short", "over"]).order("report_date").order("location_name")
  ).order("report_id");
};

export const useCollections = (view: CollectionView, page: number) =>
  useQuery({
    queryKey: ["collections", "list", view, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await collectionQuery(view).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as CollectionRow[], total: res.count ?? 0 };
    },
  });

export const allCollections = (view: CollectionView) => fetchAll<CollectionRow>((from, to) => collectionQuery(view).range(from, to));

/** The day's totals across every report, not just the page shown. */
export const useCollectionTotals = (day: string) =>
  useQuery({
    queryKey: ["collections", "totals", day],
    queryFn: async () => {
      const res = await core().from("v_collections").select("sales,salary_deductions,other_deductions,expected,collected,balance").eq("report_date", day);
      if (res.error) throw new Error(res.error.message);
      type Totals = Pick<CollectionRow, "sales" | "salary_deductions" | "other_deductions" | "expected" | "collected" | "balance">;
      const rows = (res.data ?? []) as Totals[];
      const sum = (k: keyof Totals) => rows.reduce((s, r) => s + Number(r[k]), 0);
      // Outstanding is after settlements, so a written-off shortage no longer counts.
      return { sales: sum("sales"), deductions: sum("salary_deductions") + sum("other_deductions"), expected: sum("expected"), collected: sum("collected"), outstanding: sum("balance") };
    },
  });

export const useRecordCollection = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { reportId: string; cash: number; gcash: number; note: string | null }) => {
      const res = await save(
        "core.record_collection",
        // received today, even if it only reaches the server later
        { p_report_id: v.reportId, p_cash: v.cash, p_gcash: v.gcash, p_received_on: todayIso(), p_note: v.note },
        `Money received ${formatPeso(v.cash + v.gcash)}`,
      );
      if (res.error) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["collections"] }),
  });
};

export type PaymentKind = "collection" | "branch_remittance" | "wholesale_payment";

export const useVoidPayment = (kind: PaymentKind) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; reason: string }) => {
      const res = await core().rpc(`void_${kind}`, { p_id: v.id, p_reason: v.reason });
      if (res.error) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: [kind === "wholesale_payment" ? "wholesale" : "collections"] }),
  });
};

export const useSettle = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { reportId: string; kind: SettlementKind; amount: number; reason: string }) => {
      const res = await core().rpc("settle_collection", { p_report_id: v.reportId, p_kind: v.kind, p_amount: v.amount, p_reason: v.reason });
      if (res.error) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["collections"] }),
  });
};

export interface StatementRow {
  entry_date: string;
  entry_kind: "opening" | "report" | "payment" | "salary_deduction" | "other_deduction" | SettlementKind;
  ref_no: string | null;
  note: string | null;
  by_name: string | null;
  cash: number | null;
  gcash: number | null;
  charge: number | null;
  credit: number | null;
  balance: number;
}

/** Every entry for one vendor or kiosk in the period, opening balance first. A month is at most ~100 rows. */
export const useStatement = (locationId: string | null, from: string, to: string) =>
  useQuery({
    queryKey: ["collections", "statement", locationId, from, to],
    enabled: !!locationId,
    queryFn: async () => {
      const res = await core().rpc("outlet_statement", { p_location_id: locationId, p_from: from, p_to: to });
      if (res.error) throw new Error(res.error.message);
      return (res.data ?? []) as StatementRow[];
    },
  });

export interface PerformanceRow {
  location_id: string;
  days_out: number;
  reports: number;
  available: number;
  sold: number;
  damaged: number;
  returned: number;
  accounted: number;
  collected: number;
  deductions: number;
  concerns: number;
}

export const useVendorPerformance = (from: string, to: string) =>
  useQuery({
    queryKey: ["collections", "performance", from, to],
    queryFn: async () => {
      const res = await core().rpc("vendor_performance", { p_from: from, p_to: to });
      if (res.error) throw new Error(res.error.message);
      return (res.data ?? []) as PerformanceRow[];
    },
  });

/** Money a delivery driver picked up from a vendor or kiosk, until finance counts it in. */
export interface DriverCollectionRow {
  id: string;
  ref_no: string;
  collected_on: string;
  driver_name: string | null;
  report_ref: string | null;
  report_date: string | null;
  location_name: string;
  branch_id: string | null;
  cash: number;
  gcash: number;
  collected: number;
  note: string | null;
  turned_over_at: string | null;
  turned_over_by: string | null;
  turned_cash: number | null;
  turned_gcash: number | null;
  driver_short: number | null;
  turnover_note: string | null;
  /** The payment it became was voided. */
  voided_at: string | null;
  void_reason: string | null;
}

/** Still with the driver first, then the latest hand-overs. */
export const useDriverCollections = (page: number) =>
  useQuery({
    queryKey: ["collections", "drivers", page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await core()
        .from("v_driver_collections")
        .select("*", { count: "exact" })
        .order("turned_over_at", { ascending: false, nullsFirst: true })
        .order("collected_on", { ascending: false })
        .order("id")
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as DriverCollectionRow[], total: res.count ?? 0 };
    },
  });

export const useTurnOver = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; cash: number; gcash: number; note: string | null }) => {
      const res = await save("core.turn_over_collection", { p_id: v.id, p_cash: v.cash, p_gcash: v.gcash, p_note: v.note }, `Money turned over ${formatPeso(v.cash + v.gcash)}`);
      if (res.error) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["collections"] }),
  });
};

// ---- Deductions: what a vendor keeps from the day's sales (salary or other), once management approves it ----

export type DeductionStatus = "pending" | "approved" | "rejected" | "cancelled";
export const deductionLabel: Record<DeductionStatus, string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled" };
export const deductionTone = { pending: "amber", approved: "green", rejected: "red", cancelled: "stone" } as const;
export const deductionCategory = { salary: "Salaries", other: "Others" } as const;

export interface DeductionRow {
  id: string;
  ref_no: string;
  deduct_on: string;
  category: "salary" | "other";
  amount: number;
  description: string;
  attachment_path: string | null;
  status: DeductionStatus;
  location_name: string;
  branch_name: string;
  entered_by: string | null;
  decided_by: string | null;
  decision_note: string | null;
  can_decide: boolean;
}

export type DeductionView = { mode: "pending" } | { mode: "month"; from: string; to: string };

const deductionQuery = (view: DeductionView) => {
  const q = core().from("v_deductions").select("*", { count: "exact" });
  return (view.mode === "pending" ? q.eq("status", "pending").order("deduct_on") : q.gte("deduct_on", view.from).lte("deduct_on", view.to).order("deduct_on", { ascending: false })).order("ref_no", {
    ascending: false,
  });
};

export const useDeductions = (view: DeductionView, page: number) =>
  useQuery({
    queryKey: ["collections", "deductions", view, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await deductionQuery(view).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as DeductionRow[], total: res.count ?? 0 };
    },
  });

export const allDeductions = (view: DeductionView) => fetchAll<DeductionRow>((from, to) => deductionQuery(view).range(from, to));

export const useDecideDeduction = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; approve: boolean; note: string | null }) => {
      const res = await core().rpc("decide_deduction", { p_deduction_id: v.id, p_approve: v.approve, p_note: v.note });
      if (res.error) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["collections"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
};

// ---- What each branch store remits against its closing report ----

export interface BranchRemittanceRow {
  report_id: string;
  report_ref: string;
  report_date: string;
  location_name: string;
  branch_id: string | null;
  branch_name: string | null;
  closed_by: string | null;
  cash_expected: number;
  gcash_expected: number;
  expected: number;
  cash_counted: number;
  received: number;
  difference: number;
  status: CollectionStatus;
  payments: Payment[];
  concerns: string | null;
}

const remittanceQuery = (open: boolean) => {
  const q = core().from("v_branch_remittances").select("*", { count: "exact" });
  return (open ? q.neq("status", "settled") : q).order("report_date", { ascending: false }).order("report_ref", { ascending: false });
};

export const useBranchRemittances = (open: boolean, page: number) =>
  useQuery({
    queryKey: ["collections", "branches", open, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await remittanceQuery(open).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as BranchRemittanceRow[], total: res.count ?? 0 };
    },
  });

export const allBranchRemittances = (open: boolean) => fetchAll<BranchRemittanceRow>((from, to) => remittanceQuery(open).range(from, to));

export const useRecordBranchRemittance = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { reportId: string; cash: number; gcash: number; note: string | null }) => {
      const res = await save(
        "core.record_branch_remittance",
        { p_report_id: v.reportId, p_cash: v.cash, p_gcash: v.gcash, p_received_on: todayIso(), p_note: v.note },
        `Branch remittance ${formatPeso(v.cash + v.gcash)}`,
      );
      if (res.error) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["collections"] }),
  });
};
