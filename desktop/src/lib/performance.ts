import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { core } from "./supabase";

export type PerformanceKind = "branch" | "vendor" | "wholesale";
export const kindLabel: Record<PerformanceKind, string> = { branch: "Branches", vendor: "Vendors & kiosks", wholesale: "Wholesale" };

/** A branch store, vendor, kiosk or wholesale customer over a period. Quantities are pieces. */
export interface PerformanceReportRow {
  kind: PerformanceKind;
  id: string;
  name: string;
  branch_name: string | null;
  balut_in: number;
  penoy_in: number;
  acquired: number;
  balut_sold: number;
  penoy_sold: number;
  sold: number;
  damaged: number;
  returned: number;
  ending: number | null;
  revenue: number;
  salary_deductions: number;
  other_deductions: number;
  expected: number;
  actual: number;
  difference: number;
  days: number;
  /** Sales less what the goods cost; null for everyone who may not see costs, or when a cost isn't known. */
  margin: number | null;
}

/** One row per store, vendor, kiosk or customer: a few dozen. */
export const usePerformanceReport = (from: string, to: string) =>
  useQuery({
    queryKey: ["performance", from, to],
    // A new period keeps the last one on screen (charts dimmed) instead of flashing empty.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await core().rpc("performance_report", { p_from: from, p_to: to });
      if (res.error) throw new Error(res.error.message);
      return (res.data ?? []) as PerformanceReportRow[];
    },
  });

export interface GroupTotals {
  n: number;
  acquired: number;
  balut_in: number;
  penoy_in: number;
  sold: number;
  revenue: number;
  damaged: number;
  returned: number;
  ending: number | null;
  salary_deductions: number;
  other_deductions: number;
  expected: number;
  actual: number;
  difference: number;
}

export interface CeoDashboard {
  production: {
    eggs_loaded: number;
    first_eggs: number;
    first_balut: number;
    balut: number;
    penoy: number;
    rejects: number;
    cooked: number;
    cooking_losses: number;
    incubating: number;
  };
  stock: { product: string; central: number; branches: number; vendors: number; transit: number }[];
  dispatched: Record<"wholesale" | "retail" | "vendor" | "branch" | "other", number>;
  groups: Partial<Record<PerformanceKind, GroupTotals>>;
  procurement: { eggs: number; cost: number; unpriced: number };
  profit: number | null;
  waiting: { deductions: number; deductions_amount: number; expenses: number; reviews: number; unpriced_deliveries: number };
}

export const useCeoDashboard = (from: string, to: string) =>
  useQuery({
    queryKey: ["dashboard", "ceo", from, to],
    queryFn: async () => {
      const res = await core().rpc("ceo_dashboard", { p_from: from, p_to: to });
      if (res.error) throw new Error(res.error.message);
      return res.data as CeoDashboard | null;
    },
  });
