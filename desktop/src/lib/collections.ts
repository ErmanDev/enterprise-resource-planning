import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";
import { save } from "./outbox";
import { formatPeso, todayIso } from "./format";

export type CollectionStatus = "unpaid" | "short" | "settled" | "over";

export const statusLabel: Record<CollectionStatus, string> = { unpaid: "Unpaid", short: "Short", settled: "Settled", over: "Over" };

export interface Payment {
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

/** Rows have payment lines under them: this many fit 1366×768 without scrolling. */
export const COLLECTIONS_PAGE = 5;

export type CollectionView = { mode: "day"; day: string } | { mode: "outstanding" };

export const useCollections = (view: CollectionView, page: number) =>
  useQuery({
    queryKey: ["collections", "list", view, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_collections").select("*", { count: "exact" });
      q =
        view.mode === "day"
          ? q.eq("report_date", view.day).order("branch_name").order("location_name")
          : q.in("status", ["unpaid", "short", "over"]).order("report_date").order("location_name");
      const res = await q.order("report_id").range(page * COLLECTIONS_PAGE, page * COLLECTIONS_PAGE + COLLECTIONS_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as CollectionRow[], total: res.count ?? 0 };
    },
  });

/** The day's totals across every report, not just the page shown. */
export const useCollectionTotals = (day: string) =>
  useQuery({
    queryKey: ["collections", "totals", day],
    queryFn: async () => {
      const res = await core().from("v_collections").select("expected,collected,balance").eq("report_date", day);
      if (res.error) throw new Error(res.error.message);
      const rows = (res.data ?? []) as { expected: number; collected: number; balance: number }[];
      const sum = (k: "expected" | "collected" | "balance") => rows.reduce((s, r) => s + Number(r[k]), 0);
      // Outstanding is after settlements, so a written-off shortage no longer counts.
      return { expected: sum("expected"), collected: sum("collected"), outstanding: sum("balance") };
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
  entry_kind: "opening" | "report" | "payment" | SettlementKind;
  ref_no: string | null;
  note: string | null;
  by_name: string | null;
  cash: number | null;
  gcash: number | null;
  charge: number | null;
  credit: number | null;
  balance: number;
}

/** Statement rows on screen per page; printing shows them all. */
export const STATEMENT_PAGE = 7;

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
}

export const DRIVER_PAGE = 8;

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
        .range(page * DRIVER_PAGE, page * DRIVER_PAGE + DRIVER_PAGE - 1);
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
