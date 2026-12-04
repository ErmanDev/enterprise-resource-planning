import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

export type MovementKind = "opening" | "receipt" | "transfer" | "return" | "damage" | "adjustment";

export const movementLabel: Record<MovementKind, string> = {
  opening: "Opening stock",
  receipt: "Stock received",
  transfer: "Transfer",
  return: "Return",
  damage: "Damaged",
  adjustment: "Adjustment",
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
