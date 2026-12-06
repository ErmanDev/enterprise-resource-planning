import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
  candled_on: string;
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

export interface RecoveryRow {
  supplier_id: string;
  supplier_name: string;
  batches: number;
  eggs: number;
  balut: number;
  penoy: number;
  rejects: number;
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

export const useBatches = (page: number) =>
  useQuery({
    queryKey: ["production", "batches", page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await core()
        .from("v_batches")
        .select("*", { count: "exact" })
        .order("loaded_on", { ascending: false })
        .order("ref_no", { ascending: false })
        .range(page * BATCHES_PAGE, page * BATCHES_PAGE + BATCHES_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as BatchRow[], total: res.count ?? 0 };
    },
  });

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

export const useRecordCandling = () =>
  useProductionMutation(async (v: { batchId: string; day: string; infertile: number; dead: number; note: string | null }) =>
    check(await core().rpc("record_candling", { p_batch_id: v.batchId, p_candled_on: v.day, p_infertile: v.infertile, p_dead: v.dead, p_note: v.note })),
  );

export const useAddIncubator = () =>
  useProductionMutation(async (v: { name: string; locationId: string; capacity: number }) =>
    check(await core().from("incubators").insert({ name: v.name, location_id: v.locationId, capacity: v.capacity })),
  );

export const useSetIncubatorActive = () =>
  useProductionMutation(async (v: { id: string; active: boolean }) => check(await core().from("incubators").update({ is_active: v.active }).eq("id", v.id)));

export const useHarvest = () =>
  useProductionMutation(async (v: { batchId: string; day: string; balut: number; penoy: number; locationId: string; note: string | null }) =>
    check<{ rejects: number }>(
      await core().rpc("harvest_batch", {
        p_batch_id: v.batchId,
        p_harvested_on: v.day,
        p_balut: v.balut,
        p_penoy: v.penoy,
        p_location_id: v.locationId,
        p_note: v.note,
      }),
    ),
  );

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

/** Harvested batches to name on a cooking (the latest 20 is plenty for a pick list). */
export const useHarvestedBatches = () =>
  useQuery({
    queryKey: ["production", "harvested"],
    queryFn: async () =>
      check<{ id: string; ref_no: string }[]>(
        await core().from("v_batches").select("id, ref_no").not("harvested_on", "is", null).order("harvested_on", { ascending: false }).order("ref_no", { ascending: false }).limit(20),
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

export const useRecovery = (from: string, to: string) =>
  useQuery({
    queryKey: ["production", "recovery", from, to],
    queryFn: async () => {
      const [rec, cook] = await Promise.all([
        core().rpc("recovery_by_supplier", { p_from: from, p_to: to }),
        core().rpc("cooking_totals", { p_from: from, p_to: to }).single(),
      ]);
      return { suppliers: check<RecoveryRow[]>(rec), cooking: check(cook) as { cookings: number; raw_in: number; cooked_out: number; losses: number } };
    },
  });
