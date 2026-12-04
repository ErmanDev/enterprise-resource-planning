import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

export type MovementKind = "opening" | "receipt" | "transfer" | "return" | "damage" | "adjustment" | "count";

export const movementLabel: Record<MovementKind, string> = {
  opening: "Opening stock",
  receipt: "Stock received",
  transfer: "Transfer",
  return: "Return",
  damage: "Damaged",
  adjustment: "Adjustment",
  count: "Count",
};

/** Kinds that send stock from one location to another. */
export const movesStock = (k: MovementKind) => k === "transfer" || k === "return";

export interface OnHandRow {
  location_id: string;
  location_name: string;
  branch_name: string;
  product_id: string;
  product_name: string;
  unit: string;
  qty: number;
  last_movement_at: string;
}

export interface HistoryRow {
  id: number;
  ref_no: string;
  kind: MovementKind;
  occurred_on: string;
  note: string | null;
  location_id: string;
  location_name: string;
  product_name: string;
  unit: string;
  qty: number;
  recorded_by: string | null;
  /** Where a transfer or return came from or went to. */
  other_location_name: string | null;
}

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

/** Rows are filtered by the database to the locations the user may see. */
export const useOnHand = (locationId: string) =>
  useQuery({
    queryKey: ["stock", "on-hand", locationId],
    queryFn: async () => {
      let q = core().from("v_stock_on_hand").select("*").order("branch_name").order("location_name").order("product_name");
      if (locationId) q = q.eq("location_id", locationId);
      return unwrap<OnHandRow[]>(await q);
    },
  });

export const HISTORY_LIMIT = 100;

export const useStockHistory = (locationId: string) =>
  useQuery({
    queryKey: ["stock", "history", locationId],
    queryFn: async () => {
      let q = core().from("v_stock_history").select("*").order("created_at", { ascending: false }).limit(HISTORY_LIMIT);
      if (locationId) q = q.eq("location_id", locationId);
      return unwrap<HistoryRow[]>(await q);
    },
  });

export const useRecordStock = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { kind: MovementKind; locationId: string; occurredOn: string; lines: { product_id: string; qty: number }[]; note: string | null; toLocationId: string | null }) =>
      unwrap<{ ref_no: string }>(
        await core().rpc("record_stock", {
          p_kind: v.kind,
          p_location_id: v.locationId,
          p_occurred_on: v.occurredOn,
          p_lines: v.lines,
          p_note: v.note,
          p_to_location_id: v.toLocationId,
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stock"] }),
  });
};

export interface Discrepancy {
  product: string;
  expected: number;
  counted: number;
  difference: number;
}

export interface CountRow {
  id: string;
  ref_no: string;
  location_id: string;
  location_name: string;
  branch_name: string;
  counted_on: string;
  note: string | null;
  counted_by: string | null;
  products: number;
  discrepancies: Discrepancy[];
}

export const COUNTS_LIMIT = 20;

export const useCounts = (locationId: string) =>
  useQuery({
    queryKey: ["stock", "counts", locationId],
    queryFn: async () => {
      let q = core().from("v_stock_counts").select("*").order("created_at", { ascending: false }).limit(COUNTS_LIMIT);
      if (locationId) q = q.eq("location_id", locationId);
      return unwrap<CountRow[]>(await q);
    },
  });

export const useRecordCount = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { locationId: string; lines: { product_id: string; counted: number }[]; note: string | null }) =>
      unwrap<CountRow>(await core().rpc("record_count", { p_location_id: v.locationId, p_lines: v.lines, p_note: v.note })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stock"] }),
  });
};

export interface DayRow {
  product_id: string;
  product_name: string;
  unit: string;
  start_qty: number;
  received: number;
  moved_in: number;
  moved_out: number;
  damaged: number;
  adjusted: number;
  count_fix: number;
  end_qty: number;
}

/** One location's day per product: start, what changed, end. */
export const useDaySummary = (locationId: string, day: string) =>
  useQuery({
    queryKey: ["stock", "day", locationId, day],
    enabled: !!locationId && !!day,
    queryFn: async () => unwrap<DayRow[]>(await core().rpc("stock_day_summary", { p_location_id: locationId, p_day: day })),
  });
