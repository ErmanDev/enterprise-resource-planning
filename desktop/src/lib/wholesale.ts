import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

export type WholesaleStatus = "ordered" | "delivered" | "cancelled";
export const wholesaleLabel: Record<WholesaleStatus, string> = { ordered: "To deliver", delivered: "Delivered", cancelled: "Cancelled" };
export type PayMethod = "cash" | "gcash" | "bank";
export const methodLabel: Record<PayMethod, string> = { cash: "Cash", gcash: "GCash", bank: "Bank" };

export interface WholesaleOrderRow {
  id: string;
  ref_no: string;
  status: WholesaleStatus;
  ordered_on: string;
  deliver_on: string;
  delivered_on: string | null;
  due_on: string | null;
  customer_id: string;
  customer_name: string;
  location_name: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  note: string | null;
  paid: number;
  balance: number;
  days_overdue: number;
  lines: { product_id: string; product_name: string; qty: number; unit_price: number }[];
  units: number;
  payments: { ref_no: string; paid_on: string; amount: number; method: PayMethod; reference: string | null; note: string | null; by: string | null }[] | null;
  taken_by: string | null;
  delivered_by: string | null;
  cancel_reason: string | null;
}

export interface WholesaleCustomerRow {
  id: string;
  name: string;
  contact_name: string | null;
  phone: string | null;
  address: string | null;
  terms_days: number;
  credit_limit: number | null;
  min_order_qty: number;
  note: string | null;
  is_active: boolean;
  owed: number;
  overdue: number;
  most_days_overdue: number | null;
  open_orders: number;
  last_ordered_on: string | null;
}

export type CustomerInput = Pick<WholesaleCustomerRow, "name" | "contact_name" | "phone" | "address" | "terms_days" | "credit_limit" | "min_order_qty" | "note">;

/** Order rows show their lines and payments under them. */
export const WHOLESALE_PAGE = 7;
export const CUSTOMERS_PAGE = 10;

export type OrderFilter = "open" | "unpaid" | "overdue" | "all";
export const orderFilterLabel: Record<OrderFilter, string> = { open: "To deliver", unpaid: "Not fully paid", overdue: "Overdue", all: "All orders" };

function check<T>(res: { data: unknown; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new Error(res.error.code === "23505" ? "A customer with this name already exists." : res.error.message);
  return res.data as T;
}

export const useWholesaleOrders = (filter: OrderFilter, page: number) =>
  useQuery({
    queryKey: ["wholesale", "orders", filter, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_wholesale_orders").select("*", { count: "exact" });
      if (filter === "open") q = q.eq("status", "ordered").order("deliver_on");
      if (filter === "unpaid") q = q.gt("balance", 0).order("due_on");
      if (filter === "overdue") q = q.gt("days_overdue", 0).order("due_on");
      if (filter === "all") q = q.order("ordered_on", { ascending: false });
      const res = await q.order("ref_no", { ascending: false }).range(page * WHOLESALE_PAGE, page * WHOLESALE_PAGE + WHOLESALE_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as WholesaleOrderRow[], total: res.count ?? 0 };
    },
  });

/** Totals for the header: owed and overdue across every customer. */
export const useReceivableTotals = () =>
  useQuery({
    queryKey: ["wholesale", "totals"],
    queryFn: async () => {
      const rows = check<{ owed: number; overdue: number }[]>(await core().from("v_wholesale_customers").select("owed, overdue"));
      return { owed: rows.reduce((s, r) => s + Number(r.owed), 0), overdue: rows.reduce((s, r) => s + Number(r.overdue), 0) };
    },
  });

export const useWholesaleCustomers = (page: number) =>
  useQuery({
    queryKey: ["wholesale", "customers", page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await core()
        .from("v_wholesale_customers")
        .select("*", { count: "exact" })
        .order("is_active", { ascending: false })
        .order("name")
        .order("id")
        .range(page * CUSTOMERS_PAGE, page * CUSTOMERS_PAGE + CUSTOMERS_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as WholesaleCustomerRow[], total: res.count ?? 0 };
    },
  });

/** Active customers for the order form. A wholesale book is a few dozen names at most. */
export const useActiveCustomers = () =>
  useQuery({
    queryKey: ["wholesale", "active-customers"],
    queryFn: async () =>
      check<Pick<WholesaleCustomerRow, "id" | "name" | "terms_days" | "credit_limit" | "min_order_qty" | "owed">[]>(
        await core().from("v_wholesale_customers").select("id, name, terms_days, credit_limit, min_order_qty, owed").eq("is_active", true).order("name").limit(500),
      ),
  });

function useWholesaleMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["wholesale"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
    },
  });
}

export const useSaveCustomer = () =>
  useWholesaleMutation(async (v: { id: string | null; data: CustomerInput }) =>
    v.id ? check(await core().from("wholesale_customers").update(v.data).eq("id", v.id)) : check(await core().from("wholesale_customers").insert(v.data)),
  );

export const useSetCustomerActive = () =>
  useWholesaleMutation(async (v: { id: string; active: boolean }) => check(await core().from("wholesale_customers").update({ is_active: v.active }).eq("id", v.id)));

export const useCreateOrder = () =>
  useWholesaleMutation(
    async (v: { customerId: string; locationId: string; deliverOn: string; lines: { product_id: string; qty: number }[]; fee: number; note: string | null }) =>
      check<{ ref_no: string; total: number }>(
        await core().rpc("create_wholesale_order", {
          p_customer_id: v.customerId,
          p_location_id: v.locationId,
          p_deliver_on: v.deliverOn,
          p_lines: v.lines,
          p_delivery_fee: v.fee,
          p_note: v.note,
        }),
      ),
  );

export const useDeliverOrder = () =>
  useWholesaleMutation(async (v: { id: string; recipient: string | null }) =>
    check<{ ref_no: string; due_on: string }>(await core().rpc("deliver_wholesale_order", { p_order_id: v.id, p_recipient: v.recipient })),
  );

export const useCancelOrder = () =>
  useWholesaleMutation(async (v: { id: string; reason: string }) => check(await core().rpc("cancel_wholesale_order", { p_order_id: v.id, p_reason: v.reason })));

export const useRecordPayment = () =>
  useWholesaleMutation(async (v: { id: string; amount: number; method: PayMethod; reference: string | null; note: string | null }) =>
    check<{ ref_no: string }>(
      await core().rpc("record_wholesale_payment", { p_order_id: v.id, p_amount: v.amount, p_method: v.method, p_reference: v.reference, p_note: v.note }),
    ),
  );

export interface FreshEggSummary {
  received: number;
  incubated: number;
  sold: number;
  sales: number;
  on_hand: number;
  /** Null for everyone who may not see costs. */
  unit_cost: number | null;
  sold_cost: number | null;
}

export interface FreshEggCustomerRow {
  customer_id: string;
  customer_name: string;
  orders: number;
  eggs: number;
  sales: number;
  last_on: string;
}

export const useFreshEggSummary = (from: string, to: string) =>
  useQuery({
    queryKey: ["wholesale", "fresh-summary", from, to],
    queryFn: async () => check<FreshEggSummary | null>(await core().rpc("fresh_egg_summary", { p_from: from, p_to: to }).maybeSingle()),
  });

/** One row per customer who bought fresh eggs: a few dozen at most. */
export const useFreshEggCustomers = (from: string, to: string) =>
  useQuery({
    queryKey: ["wholesale", "fresh-customers", from, to],
    queryFn: async () => check<FreshEggCustomerRow[]>(await core().rpc("fresh_egg_customers", { p_from: from, p_to: to })),
  });
