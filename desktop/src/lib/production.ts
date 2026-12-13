import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAll } from "./export";
import { core } from "./supabase";

export interface IncubatorRow {
  id: string;
  name: string;
  location_id: string;
  location_name: string;
  capacity: number;
  is_active: boolean;
  eggs_in: number;
}

export interface CandlingResult {
  /** "check" = recorded before first and final candling were kept apart. */
  stage: "first" | "final" | "check";
  candled_on: string;
  balut: number | null;
  day: number;
  infertile: number;
  dead: number;
  note: string | null;
  by: string | null;
}

export interface BatchRow {
  id: string;
  ref_no: string;
  loaded_on: string;
  eggs: number;
  note: string | null;
  incubator_id: string;
  incubator_name: string;
  supplier_id: string;
  supplier_name: string;
  location_name: string;
  candlings: number;
  infertile: number;
  dead: number;
  in_incubator: number;
  day: number;
  next_candling_on: string | null;
  ready_on: string;
  results: CandlingResult[];
  loaded_by: string | null;
  harvested_on: string | null;
  balut: number | null;
  penoy: number | null;
  rejects: number | null;
  recovery: number | null;
  first_on: string | null;
  first_balut: number | null;
  first_penoy: number | null;
  first_rejected: number | null;
  first_by: string | null;
  first_recovery: number | null;
  left_after_first: number | null;
  lost_since_first: number | null;
  final_by: string | null;
  cooked: number | null;
  uncooked: number | null;
}

export interface CookingRow {
  id: string;
  ref_no: string;
  cooked_on: string;
  raw_in: number;
  cooked_out: number;
  losses: number;
  note: string | null;
  from_name: string;
  location_name: string;
  batch_ref: string | null;
  cooked_by: string | null;
}

export type RecoveryBy = "supplier" | "date" | "person";
export const recoveryByLabel: Record<RecoveryBy, string> = { supplier: "Supplier", date: "Loading date", person: "Candled by" };

/** One supplier, loading date or employee. First figures count batches candled once; final ones, finished batches. */
export interface RecoveryRow {
  label: string;
  batches: number;
  eggs: number;
  first_eggs: number;
  first_balut: number;
  first_penoy: number;
  first_rejected: number;
  final_eggs: number;
  final_balut: number;
  penoy: number;
  rejected: number;
}

export const BATCHES_PAGE = 8;

export const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");

function check<T>(res: { data: T | null; error: { message: string; code?: string } | null }): T {
  if (res.error) {
    if (res.error.code === "23505") throw new Error("An incubator with this name already exists.");
    throw new Error(res.error.message);
  }
  return res.data as T;
}

// Short list (a handful of incubators), so no paging.
export const useIncubators = () =>
  useQuery({
    queryKey: ["production", "incubators"],
    queryFn: async () => check<IncubatorRow[]>(await core().from("v_incubators").select("*").order("is_active", { ascending: false }).order("name")),
  });

const batchQuery = (supplierId: string) => {
  const q = core().from("v_batches").select("*", { count: "exact" });
  return (supplierId ? q.eq("supplier_id", supplierId) : q).order("loaded_on", { ascending: false }).order("ref_no", { ascending: false });
};

/** Newest first; "" = every supplier. */
export const useBatches = (supplierId: string, page: number) =>
  useQuery({
    queryKey: ["production", "batches", supplierId, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await batchQuery(supplierId).range(page * BATCHES_PAGE, page * BATCHES_PAGE + BATCHES_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as BatchRow[], total: res.count ?? 0 };
    },
  });

export const allBatches = (supplierId: string) => fetchAll<BatchRow>((from, to) => batchQuery(supplierId).range(from, to));

function useProductionMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["production"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
    },
  });
}

export const useLoadBatch = () =>
  useProductionMutation(async (v: { incubatorId: string; supplierId: string; locationId: string; productId: string; eggs: number; day: string; note: string | null }) =>
    check<{ ref_no: string }>(
      await core().rpc("load_batch", {
        p_incubator_id: v.incubatorId,
        p_supplier_id: v.supplierId,
        p_location_id: v.locationId,
        p_product_id: v.productId,
        p_eggs: v.eggs,
        p_loaded_on: v.day,
        p_note: v.note,
      }),
    ),
  );

export interface CandlingInput {
  batchId: string;
  stage: "first" | "final";
  day: string;
  balut: number;
  penoy: number;
  rejected: number;
  locationId: string | null;
  note: string | null;
}

/** First candling sorts every egg loaded; final candling sorts only the balut the first one left. */
export const useCandle = () =>
  useProductionMutation(async (v: CandlingInput) =>
    check(
      await core().rpc(v.stage === "first" ? "first_candling" : "final_candling", {
        p_batch_id: v.batchId,
        p_candled_on: v.day,
        p_balut: v.balut,
        p_penoy: v.penoy,
        p_rejected: v.rejected,
        p_location_id: v.locationId,
        p_note: v.note,
      }),
    ),
  );

export const useAddIncubator = () =>
  useProductionMutation(async (v: { name: string; locationId: string; capacity: number }) =>
    check(await core().from("incubators").insert({ name: v.name, location_id: v.locationId, capacity: v.capacity })),
  );

export const useSetIncubatorActive = () =>
  useProductionMutation(async (v: { id: string; active: boolean }) => check(await core().from("incubators").update({ is_active: v.active }).eq("id", v.id)));

export const COOKINGS_PAGE = 10;

export const useCookings = (page: number) =>
  useQuery({
    queryKey: ["production", "cookings", page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await core()
        .from("v_cookings")
        .select("*", { count: "exact" })
        .order("cooked_on", { ascending: false })
        .order("ref_no", { ascending: false })
        .range(page * COOKINGS_PAGE, page * COOKINGS_PAGE + COOKINGS_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as CookingRow[], total: res.count ?? 0 };
    },
  });

/** Finished batches that still have balut to cook (the latest 40 is plenty for a pick list). */
export const useUncookedBatches = () =>
  useQuery({
    queryKey: ["production", "uncooked"],
    queryFn: async () =>
      check<{ id: string; ref_no: string; uncooked: number }[]>(
        await core().from("v_batches").select("id, ref_no, uncooked").gt("uncooked", 0).order("harvested_on", { ascending: false }).order("ref_no", { ascending: false }).limit(40),
      ),
  });

export const useRecordCooking = () =>
  useProductionMutation(async (v: { fromId: string; locationId: string; day: string; rawIn: number; cookedOut: number; batchId: string | null; note: string | null }) =>
    check<{ ref_no: string; losses: number }>(
      await core().rpc("record_cooking", {
        p_from_location_id: v.fromId,
        p_location_id: v.locationId,
        p_cooked_on: v.day,
        p_raw_in: v.rawIn,
        p_cooked_out: v.cookedOut,
        p_batch_id: v.batchId,
        p_note: v.note,
      }),
    ),
  );

export const useRecovery = (from: string, to: string, by: RecoveryBy) =>
  useQuery({
    queryKey: ["production", "recovery", from, to, by],
    queryFn: async () => {
      const [rec, cook] = await Promise.all([
        core().rpc("candling_recovery", { p_from: from, p_to: to, p_by: by }),
        core().rpc("cooking_totals", { p_from: from, p_to: to }).single(),
      ]);
      return { rows: check<RecoveryRow[]>(rec), cooking: check(cook) as { cookings: number; raw_in: number; cooked_out: number; losses: number } };
    },
  });
