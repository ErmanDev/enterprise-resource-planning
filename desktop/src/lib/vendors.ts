import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAll } from "./export";
import { core } from "./supabase";

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export interface KioskAttendant {
  id: string;
  full_name: string;
  branch_id: string;
}

export const useKioskAttendants = () =>
  useQuery({
    queryKey: ["vendors", "kiosk-attendants"],
    queryFn: async () => unwrap<KioskAttendant[]>(await core().from("v_kiosk_attendants").select("*").order("full_name")),
  });

export const useUpdateOutlet = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { locationId: string; area: string; attendantId: string | null }) =>
      unwrap(await core().rpc("update_outlet", { p_location_id: v.locationId, p_area: v.area, p_attendant_id: v.attendantId })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setup", "locations"] }),
  });
};

export interface ReportLine {
  product_id: string;
  product: string;
  opening: number;
  received: number;
  other_changes: number;
  returned: number;
  damaged: number;
  ending: number;
  sold: number;
  unit_price: number | null;
  /** Null until someone checks the report. */
  damaged_ok: number | null;
  returned_ok: number | null;
  /** What the vendor pays for: sold, plus damage and returns that were not accepted. */
  charged: number;
}

export interface VendorReport {
  id: string;
  ref_no: string;
  location_id: string;
  location_name: string;
  location_kind: "vendor" | "kiosk";
  reported_by: string;
  branch_name: string;
  report_date: string;
  cash_sales: number;
  gcash_sales: number;
  accounted_value: number;
  difference: number;
  concerns: string | null;
  created_at: string;
  lines: ReportLine[] | null;
  review_pending: boolean;
  reviewed_by: string | null;
  review_note: string | null;
  can_review: boolean;
}

/** Report rows are tall: this many fit a 1366×768 screen without scrolling. */
export const REPORTS_PAGE = 4;
/** Vendors and kiosks per page. */
export const OUTLETS_PAGE = 8;

/** Daily reports sent from the phone for one day, a page at a time. */
export const useVendorReports = (day: string, page: number) =>
  useQuery({
    queryKey: ["vendors", "reports", day, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await core()
        .from("v_vendor_reports")
        .select("*", { count: "exact" })
        .eq("report_date", day)
        .order("branch_name")
        .order("location_name")
        .order("id")
        .range(page * REPORTS_PAGE, page * REPORTS_PAGE + REPORTS_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as VendorReport[], total: res.count ?? 0 };
    },
  });

/** Every report of a period, for exporting. */
export const allVendorReports = (from: string, to: string) =>
  fetchAll<VendorReport>((a, b) => core().from("v_vendor_reports").select("*").gte("report_date", from).lte("report_date", to).order("report_date").order("location_name").order("id").range(a, b));

/** Which outlets reported that day (ids only, for "Not reported yet"). */
export const useReportedOutlets = (day: string) =>
  useQuery({
    queryKey: ["vendors", "reported", day],
    queryFn: async () => unwrap<{ location_id: string }[]>(await core().from("vendor_reports").select("location_id").eq("report_date", day)),
  });

/** Accept the reported damage and returns, or say how many are accepted and why. What isn't accepted is charged to the vendor. */
export const useReviewReport = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; lines: { product_id: string; damaged_ok: number; returned_ok: number }[]; note: string | null }) =>
      unwrap(await core().rpc("review_vendor_report", { p_report_id: v.id, p_lines: v.lines, p_note: v.note })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["vendors"] });
      void qc.invalidateQueries({ queryKey: ["collections"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
    },
  });
};
