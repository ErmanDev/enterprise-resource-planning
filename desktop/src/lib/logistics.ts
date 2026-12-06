import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

export type DispatchStatus = "assigned" | "dispatched" | "received" | "cancelled";

export const dispatchLabel: Record<DispatchStatus, string> = {
  assigned: "Assigned",
  dispatched: "On the road",
  received: "Received",
  cancelled: "Cancelled",
};
export const dispatchTone = { assigned: "blue", dispatched: "amber", received: "green", cancelled: "stone" } as const;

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
  to_location_id: string;
  to_name: string;
  driver_id: string;
  driver_name: string | null;
  lines: { product_id: string; product_name: string; qty: number }[];
  units: number;
  assigned_by: string | null;
}

export const DISPATCHES_PAGE = 8;

function check<T>(res: { data: unknown; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export const useDispatches = (status: string, page: number) =>
  useQuery({
    queryKey: ["logistics", "dispatches", status, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_dispatches").select("*", { count: "exact" });
      if (status) q = q.eq("status", status);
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
  useLogisticsMutation(async (v: { fromId: string; toId: string; driverId: string; day: string; lines: { product_id: string; qty: number }[]; note: string | null }) =>
    check<{ ref_no: string }>(
      await core().rpc("assign_delivery", {
        p_from_location_id: v.fromId,
        p_to_location_id: v.toId,
        p_driver_id: v.driverId,
        p_planned_on: v.day,
        p_lines: v.lines,
        p_note: v.note,
      }),
    ),
  );

export const useDispatchOut = () => useLogisticsMutation(async (id: string) => check<{ ref_no: string }>(await core().rpc("dispatch_out", { p_dispatch_id: id })));

export const useCancelDelivery = () =>
  useLogisticsMutation(async (v: { id: string; reason: string }) => check(await core().rpc("cancel_delivery", { p_dispatch_id: v.id, p_reason: v.reason })));
