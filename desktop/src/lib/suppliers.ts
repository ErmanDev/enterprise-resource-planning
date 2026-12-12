import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAll } from "./export";
import { core } from "./supabase";

export interface SupplierInput {
  name: string;
  contact_person: string | null;
  mobile: string | null;
  town: string | null;
  province: string | null;
  address: string | null;
  egg_source: string | null;
  delivery_schedule: string | null;
  notes: string | null;
}

export interface SupplierRow extends SupplierInput {
  id: string;
  ref_no: string;
  is_active: boolean;
}

function unwrap<T>(res: { data: T | null; error: { message: string; code?: string } | null }): T {
  if (res.error) {
    if (res.error.code === "23505") throw new Error("A supplier with this name already exists.");
    if (res.error.message.includes("suppliers_mobile_check")) throw new Error("Enter the mobile number as digits only, e.g. 09171234567.");
    throw new Error(res.error.message);
  }
  return res.data as T;
}

// shortcut: whole list in one query; page it when suppliers reach the hundreds.
export const useSuppliers = () =>
  useQuery({
    queryKey: ["suppliers"],
    queryFn: async () =>
      unwrap<SupplierRow[]>(await core().from("suppliers").select("*").order("is_active", { ascending: false }).order("name")),
  });

function useSupplierMutation<A>(fn: (a: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["suppliers"] }) });
}

export const useSaveSupplier = () =>
  useSupplierMutation(async (a: { id?: string; values: SupplierInput }) =>
    a.id
      ? unwrap(await core().from("suppliers").update(a.values).eq("id", a.id).select("id").single())
      : unwrap(await core().from("suppliers").insert(a.values).select("id").single()),
  );

export const useSetSupplierActive = () =>
  useSupplierMutation(async (a: { id: string; active: boolean }) =>
    unwrap(await core().from("suppliers").update({ is_active: a.active }).eq("id", a.id).select("id").single()),
  );

// ---- Deliveries, prices, performance -------------------------------------------

/** Costs are null for everyone but the CEO, and for the CEO until a price is known. */
export interface DeliveryLine {
  product_id: string;
  product_name: string;
  delivered: number;
  broken: number;
  accepted: number;
  unit_cost: number | null;
  cost: number | null;
}

export interface DeliveryRow {
  id: string;
  ref_no: string;
  received_on: string;
  supplier_id: string;
  supplier_name: string;
  location_name: string;
  note: string | null;
  total_cost: number | null;
  delivered: number;
  broken: number;
  lines: DeliveryLine[];
  received_by: string | null;
}

/** One line per delivery: this many fit 1366×768 under the tabs. */
export const DELIVERIES_PAGE = 8;

const deliveryQuery = (supplierId: string, noCost: boolean) => {
  let q = core().from("v_deliveries").select("*", { count: "exact" });
  if (supplierId) q = q.eq("supplier_id", supplierId);
  if (noCost) q = q.is("total_cost", null);
  return q.order("received_on", { ascending: false }).order("created_at", { ascending: false }).order("id");
};

/** Newest first; "" = every supplier. `noCost` (CEO): only deliveries still waiting for a price. */
export const useDeliveries = (supplierId: string, noCost: boolean, page: number) =>
  useQuery({
    queryKey: ["suppliers", "deliveries", supplierId, noCost, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await deliveryQuery(supplierId, noCost).range(page * DELIVERIES_PAGE, page * DELIVERIES_PAGE + DELIVERIES_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as DeliveryRow[], total: res.count ?? 0 };
    },
  });

export const allDeliveries = (supplierId: string, noCost: boolean) => fetchAll<DeliveryRow>((from, to) => deliveryQuery(supplierId, noCost).range(from, to));

/** The CEO fills in, or corrects, what a delivery cost per egg. */
export const useSetDeliveryCost = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { deliveryId: string; productId: string; cost: number }) => {
      const res = await core().rpc("set_delivery_cost", { p_delivery_id: v.deliveryId, p_product_id: v.productId, p_unit_cost: v.cost });
      if (res.error) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["suppliers"] });
      void qc.invalidateQueries({ queryKey: ["costing"] });
    },
  });
};

export const useRecordDelivery = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      supplierId: string;
      locationId: string;
      day: string;
      lines: { product_id: string; delivered: number; broken: number; unit_cost: number | null }[];
      note: string | null;
    }) => {
      const res = await core().rpc("record_delivery", {
        p_supplier_id: v.supplierId,
        p_location_id: v.locationId,
        p_received_on: v.day,
        p_lines: v.lines.map((l) => (l.unit_cost === null ? { product_id: l.product_id, delivered: l.delivered, broken: l.broken } : l)),
        p_note: v.note,
      });
      if (res.error) throw new Error(res.error.message);
      return res.data as { ref_no: string; total_cost: number | null };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["suppliers"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
    },
  });
};

export interface SupplierPriceRow {
  id: string;
  supplier_id: string;
  product_id: string;
  product_name: string;
  price: number;
  effective_from: string;
  note: string | null;
  created_at: string;
  set_by: string | null;
}

// shortcut: a supplier's whole price history (a few rows a year); page it if it ever grows long.
export const useSupplierPrices = (supplierId: string | null) =>
  useQuery({
    queryKey: ["suppliers", "prices", supplierId],
    enabled: !!supplierId,
    queryFn: async () => {
      const res = await core()
        .from("v_supplier_prices")
        .select("*")
        .eq("supplier_id", supplierId!)
        .order("effective_from", { ascending: false })
        .order("created_at", { ascending: false });
      if (res.error) throw new Error(res.error.message);
      return (res.data ?? []) as SupplierPriceRow[];
    },
  });

/** The agreed price on a day from a price history (newest first): the first row at or before it. */
export const priceOn = (rows: SupplierPriceRow[], productId: string, day: string) =>
  rows.find((r) => r.product_id === productId && r.effective_from <= day)?.price ?? null;

export const useSetSupplierPrice = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { supplierId: string; productId: string; price: number; from: string; note: string | null }) => {
      const res = await core().rpc("set_supplier_price", {
        p_supplier_id: v.supplierId,
        p_product_id: v.productId,
        p_price: v.price,
        p_effective_from: v.from,
        p_note: v.note,
      });
      if (res.error) throw new Error(res.error.message);
      return res.data;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["suppliers", "prices"] }),
  });
};

export interface SupplierPerformanceRow {
  supplier_id: string;
  deliveries: number;
  delivered: number;
  broken: number;
  accepted: number;
  cost: number | null;
  last_received_on: string;
  /** Deliveries still without a price, so not in `cost` (CEO only). */
  unpriced: number | null;
}

export const useSupplierPerformance = (from: string, to: string) =>
  useQuery({
    queryKey: ["suppliers", "performance", from, to],
    queryFn: async () => {
      const res = await core().rpc("supplier_performance", { p_from: from, p_to: to });
      if (res.error) throw new Error(res.error.message);
      return (res.data ?? []) as SupplierPerformanceRow[];
    },
  });
