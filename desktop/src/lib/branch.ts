import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TodayRow } from "./attendance";
import { fetchAll } from "./export";
import { core, hr } from "./supabase";
import { save } from "./outbox";

export interface BranchStockLine {
  product_name: string;
  start_qty: number;
  received: number;
  moved_in: number;
  moved_out: number;
  damaged: number;
  adjusted: number;
  count_fix: number;
  sold: number;
  end_qty: number;
}

export interface BranchReportRow {
  id: string;
  ref_no: string;
  report_date: string;
  location_id: string;
  location_name: string;
  branch_name: string | null;
  sales: number;
  sales_total: number;
  refunded: number;
  cash_expected: number;
  gcash: number;
  cash_counted: number;
  cash_diff: number;
  stock: BranchStockLine[];
  concerns: string | null;
  closed_by: string | null;
}

export const BRANCH_REPORTS_PAGE = 8;

const reportQuery = (locationId: string) => {
  const q = core().from("v_branch_reports").select("*", { count: "exact" });
  return (locationId ? q.eq("location_id", locationId) : q).order("report_date", { ascending: false }).order("ref_no", { ascending: false });
};

export const useBranchReports = (locationId: string, page: number) =>
  useQuery({
    queryKey: ["branch", "reports", locationId, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await reportQuery(locationId).range(page * BRANCH_REPORTS_PAGE, page * BRANCH_REPORTS_PAGE + BRANCH_REPORTS_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as BranchReportRow[], total: res.count ?? 0 };
    },
  });

export const allBranchReports = (locationId: string) => fetchAll<BranchReportRow>((from, to) => reportQuery(locationId).range(from, to));

export const useSubmitBranchReport = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { locationId: string; day: string; cashCounted: number; concerns: string | null }) => {
      const res = await save<{ ref_no: string }>(
        "core.submit_branch_report",
        { p_location_id: v.locationId, p_day: v.day, p_cash_counted: v.cashCounted, p_concerns: v.concerns },
        `Branch report ${v.day}`,
      );
      if (res.error) throw new Error(res.error.message);
      return res.data; // null while it waits offline
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["branch"] }),
  });
};

// Short lists for one branch (its staff, its few locations × products), so no paging.
export const useBranchStaff = (branchId: string) =>
  useQuery({
    queryKey: ["branch", "staff", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const res = await hr().from("v_attendance_today").select("*").eq("branch_id", branchId).order("employee_name");
      if (res.error) throw new Error(res.error.message);
      return (res.data ?? []) as TodayRow[];
    },
  });

export interface BranchStockRow {
  location_id: string;
  location_name: string;
  location_kind: string;
  product_name: string;
  qty: number;
}

export const useBranchStock = (branchId: string) =>
  useQuery({
    queryKey: ["branch", "stock", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const res = await core().from("v_stock_on_hand").select("location_id, location_name, location_kind, product_name, qty").eq("branch_id", branchId).order("location_name");
      if (res.error) throw new Error(res.error.message);
      return (res.data ?? []) as BranchStockRow[];
    },
  });

export interface BranchPerformanceRow {
  branch_id: string;
  branch_name: string;
  counter_sales: number;
  outlet_sales: number;
  damaged: number;
  count_diff: number;
  cash_diff: number;
  days_closed: number;
}

export const useBranchPerformance = (from: string, to: string) =>
  useQuery({
    queryKey: ["branch", "performance", from, to],
    queryFn: async () => {
      const res = await core().rpc("branch_performance", { p_from: from, p_to: to });
      if (res.error) throw new Error(res.error.message);
      return (res.data ?? []) as BranchPerformanceRow[];
    },
  });
