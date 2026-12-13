import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAll } from "./export";
import { core } from "./supabase";
import { save } from "./outbox";

export type DispatchStatus = "assigned" | "dispatched" | "received" | "cancelled" | "rejected";

export const dispatchLabel: Record<DispatchStatus, string> = {
  assigned: "Prepared",
  dispatched: "Not confirmed yet",
  received: "Received",
  cancelled: "Cancelled",
  rejected: "Rejected",
};
export const dispatchTone = { assigned: "blue", dispatched: "amber", received: "green", cancelled: "stone", rejected: "red" } as const;

export type DispatchCategory = "wholesale" | "retail" | "branch" | "vendor" | "other";
export const categoryLabel: Record<DispatchCategory, string> = { wholesale: "Wholesale", retail: "Retail", branch: "Branches", vendor: "Vendors & kiosks", other: "Other" };

export interface DispatchRow {
  id: string;
  ref_no: string;
  planned_on: string;
  status: DispatchStatus;
  note: string | null;
  dispatched_at: string | null;
  cancel_reason: string | null;
  from_location_id: string;
  from_name: string;
  /** Null: handed to `recipient`, outside the company. */
  to_location_id: string | null;
  to_name: string;
  /** Null: picked up by the receiver. */
  driver_id: string | null;
  driver_name: string | null;
  category: DispatchCategory;
  recipient: string | null;
  released_by: string | null;
  lines: { product_id: string; product_name: string; qty: number; received: number | null; left_after: number | null }[];
  units: number;
  assigned_by: string | null;
  created_at: string;
  /** The role each step was done in. */
  created_role: string | null;
  dispatched_role: string | null;
  received_role: string | null;
  /** Cancelled by the sender's side, or rejected by the receiver (see status). */
  cancelled_at: string | null;
  cancelled_by: string | null;
  cancelled_role: string | null;
  vehicle_id: string | null;
  plate_no: string | null;
  received_at: string | null;
  received_by: string | null;
  receive_note: string | null;
  /** The driver's own confirmation, and what they say was wrong. */
  driver_done_at: string | null;
  driver_note: string | null;
  short: number | null;
  can_receive: boolean;
  /** May release and cancel it. */
  can_send: boolean;
}

export interface VehicleRow {
  id: string;
  plate_no: string;
  description: string | null;
  is_active: boolean;
}

export const DISPATCHES_PAGE = 6;

function check<T>(res: { data: unknown; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export const useDispatches = (status: string, category: string, page: number) =>
  useQuery({
    queryKey: ["logistics", "dispatches", status, category, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_dispatches").select("*", { count: "exact" });
      if (status) q = q.eq("status", status);
      if (category) q = q.eq("category", category);
      const res = await q
        .order("planned_on", { ascending: false })
        .order("ref_no", { ascending: false })
        .range(page * DISPATCHES_PAGE, page * DISPATCHES_PAGE + DISPATCHES_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as DispatchRow[], total: res.count ?? 0 };
    },
  });

export const useDrivers = () =>
  useQuery({ queryKey: ["logistics", "drivers"], queryFn: async () => check<{ id: string; full_name: string }[]>(await core().rpc("drivers")) });

function useLogisticsMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["logistics"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
    },
  });
}

export const useAssignDelivery = () =>
  useLogisticsMutation(
    async (v: {
      fromId: string;
      toId: string | null;
      driverId: string | null;
      vehicleId: string | null;
      recipient: string | null;
      day: string;
      lines: { product_id: string; qty: number }[];
      note: string | null;
      category: DispatchCategory;
    }) =>
    check<{ ref_no: string }>(
      await core().rpc("assign_delivery", {
        p_from_location_id: v.fromId,
        p_to_location_id: v.toId,
        p_driver_id: v.driverId,
        p_planned_on: v.day,
        p_lines: v.lines,
        p_note: v.note,
        p_vehicle_id: v.vehicleId,
        p_recipient: v.recipient,
        p_category: v.category,
      }),
    ),
  );

export const useDispatchOut = () => useLogisticsMutation(async (id: string) => check<{ ref_no: string }>(await core().rpc("dispatch_out", { p_dispatch_id: id })));

export const useCancelDelivery = () =>
  useLogisticsMutation(async (v: { id: string; reason: string }) => check(await core().rpc("cancel_delivery", { p_dispatch_id: v.id, p_reason: v.reason })));

export const useReceiveDelivery = () =>
  useLogisticsMutation(async (v: { id: string; lines: { product_id: string; received: number }[]; note: string | null }) =>
    check<{ ref_no: string } | null>(await save("core.receive_delivery", { p_dispatch_id: v.id, p_lines: v.lines, p_note: v.note }, "Delivery received")),
  );

/** The receiver sends everything back; it returns to the source's stock. */
export const useRejectDelivery = () =>
  useLogisticsMutation(async (v: { id: string; reason: string }) =>
    check<{ ref_no: string } | null>(await save("core.reject_delivery", { p_dispatch_id: v.id, p_reason: v.reason }, "Delivery rejected")),
  );

/** Stock for one vendor or kiosk: leaves the source now, joins their stock when they confirm. Null = waiting on this computer. */
export const useAllocate = () =>
  useLogisticsMutation(async (v: { fromId: string; toId: string; lines: { product_id: string; qty: number }[]; note: string | null }) =>
    check<{ ref_no: string } | null>(
      await save("core.allocate_to_vendor", { p_from_location_id: v.fromId, p_to_location_id: v.toId, p_lines: v.lines, p_note: v.note }, "Vendor allocation"),
    ),
  );

export interface WaitingOrder {
  id: string;
  ref_no: string;
  customer_name: string;
  from_name: string;
  deliver_on: string;
  lines: { product_id: string; product_name: string; qty: number; on_hand: number }[];
}

/** Wholesale orders to release: who, what and from where, no amounts. */
export const useOrdersToDispatch = (page: number) =>
  useQuery({
    queryKey: ["logistics", "orders", page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await core()
        .rpc("orders_to_dispatch", {}, { count: "exact" })
        .range(page * DISPATCHES_PAGE, page * DISPATCHES_PAGE + DISPATCHES_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as WaitingOrder[], total: res.count ?? 0 };
    },
  });

export const useReleaseOrder = () =>
  useLogisticsMutation(async (v: { id: string; recipient: string | null }) =>
    check<{ ref_no: string }>(await core().rpc("deliver_wholesale_order", { p_order_id: v.id, p_recipient: v.recipient })),
  );

// A handful of vehicles, so no paging.
export const useVehicles = () =>
  useQuery({
    queryKey: ["logistics", "vehicles"],
    queryFn: async () => check<VehicleRow[]>(await core().from("vehicles").select("id, plate_no, description, is_active").order("is_active", { ascending: false }).order("plate_no")),
  });

export const useAddVehicle = () =>
  useLogisticsMutation(async (v: { plate: string; description: string | null }) => {
    const res = await core().from("vehicles").insert({ plate_no: v.plate, description: v.description });
    if (res.error?.code === "23505") throw new Error("A vehicle with this plate number already exists.");
    return check(res);
  });

export const useSetVehicleActive = () =>
  useLogisticsMutation(async (v: { id: string; active: boolean }) => check(await core().from("vehicles").update({ is_active: v.active }).eq("id", v.id)));

// ---- Dispatch report: every confirmed dispatch, wholesale deliveries included ----

export interface DispatchLogRow {
  id: string;
  ref_no: string;
  at: string;
  category: DispatchCategory;
  from_name: string;
  receiver: string;
  received_by: string | null;
  released_by: string | null;
  released_role: string | null;
  status: "received" | "on_the_road" | "cancelled" | "rejected";
  /** Why it was cancelled or rejected. */
  reason: string | null;
  lines: { product_id: string; product_name: string; qty: number; left_after: number | null }[];
}

export interface DispatchTotalRow extends Record<DispatchCategory, number> {
  product_id: string;
  product_name: string;
  total: number;
  on_hand: number;
}

/** The totals table sits above the list, so fewer rows than other pages. */
export const DISPATCH_LOG_PAGE = 4;

const nextDay = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

const logQuery = (from: string, to: string, category: DispatchCategory | "") => {
  const q = core().from("v_dispatch_log").select("*", { count: "exact" }).gte("at", `${from}T00:00:00+08:00`).lt("at", `${nextDay(to)}T00:00:00+08:00`);
  return (category ? q.eq("category", category) : q).order("at", { ascending: false }).order("id");
};

export const useDispatchLog = (from: string, to: string, category: DispatchCategory | "", page: number) =>
  useQuery({
    queryKey: ["logistics", "log", from, to, category, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await logQuery(from, to, category).range(page * DISPATCH_LOG_PAGE, page * DISPATCH_LOG_PAGE + DISPATCH_LOG_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as DispatchLogRow[], total: res.count ?? 0 };
    },
  });

export const allDispatchLog = (from: string, to: string, category: DispatchCategory | "") =>
  fetchAll<DispatchLogRow>((a, b) => logQuery(from, to, category).range(a, b));

/** One row per product: a handful. */
export const useDispatchTotals = (from: string, to: string) =>
  useQuery({
    queryKey: ["logistics", "totals", from, to],
    queryFn: async () => check<DispatchTotalRow[]>(await core().rpc("dispatch_totals", { p_from: from, p_to: to })),
  });
