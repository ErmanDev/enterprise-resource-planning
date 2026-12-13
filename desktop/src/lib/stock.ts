import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAll } from "./export";
import { core } from "./supabase";
import { save } from "./outbox";

export type MovementKind = "opening" | "receipt" | "transfer" | "return" | "damage" | "adjustment" | "count" | "sale" | "incubation" | "harvest" | "cooking" | "dispatch" | "delivery" | "wholesale";

export const movementLabel: Record<MovementKind, string> = {
  opening: "Opening stock",
  receipt: "Stock received",
  transfer: "Transfer",
  return: "Return",
  damage: "Damaged",
  adjustment: "Adjustment",
  count: "Count",
  sale: "Sale",
  incubation: "Into incubator",
  harvest: "Harvest",
  cooking: "Cooking",
  dispatch: "Dispatched",
  delivery: "Delivery received",
  wholesale: "Wholesale",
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

/** One page of a list and how many rows there are in all. */
export interface Paged<T> {
  rows: T[];
  total: number;
}

function paged<T>(res: { data: T[] | null; error: { message: string } | null; count: number | null }): Paged<T> {
  if (res.error) throw new Error(res.error.message);
  return { rows: res.data ?? [], total: res.count ?? 0 };
}

const range = (page: number, size: number) => [page * size, page * size + size - 1] as const;

/** Rows per page on the Stock page: fits a 1366×768 screen without scrolling. */
export const STOCK_PAGE = 8;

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

/** Everything on hand, for exporting. */
export const allOnHand = (locationId: string) =>
  fetchAll<OnHandRow>((from, to) => {
    const q = core().from("v_stock_on_hand").select("*");
    return (locationId ? q.eq("location_id", locationId) : q).order("branch_name").order("location_name").order("product_name").range(from, to);
  });

/** On hand, a page at a time (the Stock page); useOnHand above is for forms that need it all. */
export const useOnHandPage = (locationId: string, page: number) =>
  useQuery({
    queryKey: ["stock", "on-hand-page", locationId, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core()
        .from("v_stock_on_hand")
        .select("*", { count: "exact" })
        .order("branch_name")
        .order("location_name")
        .order("product_name")
        .order("location_id")
        .order("product_id");
      if (locationId) q = q.eq("location_id", locationId);
      return paged<OnHandRow>(await q.range(...range(page, STOCK_PAGE)));
    },
  });

/** History is the biggest table: "estimated" counts exactly when small and from the planner when huge. */
export const useStockHistory = (locationId: string, page: number) =>
  useQuery({
    queryKey: ["stock", "history", locationId, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_stock_history").select("*", { count: "estimated" }).order("created_at", { ascending: false }).order("id", { ascending: false });
      if (locationId) q = q.eq("location_id", locationId);
      return paged<HistoryRow>(await q.range(...range(page, STOCK_PAGE)));
    },
  });

export const useRecordStock = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { kind: MovementKind; locationId: string; occurredOn: string; lines: { product_id: string; qty: number }[]; note: string | null; toLocationId: string | null }) =>
      unwrap<{ ref_no: string } | null>(
        await save(
          "core.record_stock",
          {
            p_kind: v.kind,
            p_location_id: v.locationId,
            p_occurred_on: v.occurredOn,
            p_lines: v.lines,
            p_note: v.note,
            p_to_location_id: v.toLocationId,
          },
          `Stock ${v.kind.replace(/_/g, " ")} ${v.occurredOn}`,
        ),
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

export const useCounts = (locationId: string, page: number) =>
  useQuery({
    queryKey: ["stock", "counts", locationId, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_stock_counts").select("*", { count: "exact" }).order("created_at", { ascending: false }).order("id");
      if (locationId) q = q.eq("location_id", locationId);
      return paged<CountRow>(await q.range(...range(page, STOCK_PAGE)));
    },
  });

export const useRecordCount = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { locationId: string; lines: { product_id: string; counted: number }[]; note: string | null }) =>
      unwrap<CountRow | null>(await save("core.record_count", { p_location_id: v.locationId, p_lines: v.lines, p_note: v.note }, "Stock count")),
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
  sold: number;
  end_qty: number;
}

/** One location's day per product: start, what changed, end. */
export const useDaySummary = (locationId: string, day: string) =>
  useQuery({
    queryKey: ["stock", "day", locationId, day],
    enabled: !!locationId && !!day,
    queryFn: async () => unwrap<DayRow[]>(await core().rpc("stock_day_summary", { p_location_id: locationId, p_day: day })),
  });

/** Beginning + everything in − everything out = ending, per place and product. */
export interface AccountabilityRow {
  location_id: string;
  location_name: string;
  branch_name: string | null;
  product_id: string;
  product_name: string;
  beginning: number;
  received: number;
  returned_in: number;
  sold: number;
  damaged: number;
  returned_out: number;
  sent_out: number;
  /** Counts and adjustments: below zero is missing, above zero is extra. */
  count_difference: number;
  ending: number;
  /** Sent here but not confirmed yet. */
  unconfirmed: number;
}

export interface AccountabilityFilter {
  from: string;
  to: string;
  kinds: string[];
  locationId: string;
  onlyIssues: boolean;
}

const accountability = (f: AccountabilityFilter) =>
  core().rpc("stock_accountability", { p_from: f.from, p_to: f.to, p_kinds: f.kinds, p_location_id: f.locationId || null, p_only_issues: f.onlyIssues }, { count: "exact" });

export const useAccountability = (f: AccountabilityFilter, page: number) =>
  useQuery({
    queryKey: ["stock", "accountability", f, page],
    placeholderData: keepPreviousData,
    queryFn: async () => paged<AccountabilityRow>(await accountability(f).range(...range(page, STOCK_PAGE))),
  });

export const allAccountability = (f: AccountabilityFilter) => fetchAll<AccountabilityRow>((a, b) => accountability(f).range(a, b));
