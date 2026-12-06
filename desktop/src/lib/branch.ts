import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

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

export const useBranchReports = (locationId: string, page: number) =>
  useQuery({
    queryKey: ["branch", "reports", locationId, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_branch_reports").select("*", { count: "exact" });
      if (locationId) q = q.eq("location_id", locationId);
      const res = await q
        .order("report_date", { ascending: false })
        .order("ref_no", { ascending: false })
        .range(page * BRANCH_REPORTS_PAGE, page * BRANCH_REPORTS_PAGE + BRANCH_REPORTS_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as BranchReportRow[], total: res.count ?? 0 };
    },
  });

export const useSubmitBranchReport = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { locationId: string; day: string; cashCounted: number; concerns: string | null }) => {
      const res = await core().rpc("submit_branch_report", { p_location_id: v.locationId, p_day: v.day, p_cash_counted: v.cashCounted, p_concerns: v.concerns });
      if (res.error) throw new Error(res.error.message);
      return res.data as { ref_no: string };
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["branch"] }),
  });
};
