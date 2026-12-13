import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchAll } from "./export";
import { core } from "./supabase";
import { save } from "./outbox";
import { formatPeso } from "./format";

/** A product that can be sold at the location now. */
export interface PosProduct {
  product_id: string;
  product_name: string;
  unit: string;
  on_hand: number;
  price: number | null;
}

export interface SaleItem {
  product_id: string;
  product_name: string;
  qty: number;
  unit_price: number;
  amount: number;
  /** How many have come back so far. */
  returned: number;
}

export interface SaleReturn {
  ref_no: string;
  total: number;
  refund_cash: number;
  refund_gcash: number;
  reason: string;
  returned_on: string;
  by: string | null;
}

export interface SaleRow {
  id: string;
  ref_no: string;
  sold_on: string;
  sold_at: string;
  location_id: string;
  location_name: string;
  location_kind: string;
  branch_id: string | null;
  branch_name: string;
  total: number;
  cash: number;
  gcash: number;
  sold_by: string | null;
  items: SaleItem[];
  returned: number;
  returns: SaleReturn[];
}

/** One line per sale: this many fit 1366×768 under the day totals. */
export const SALES_PAGE = 8;

export const usePosProducts = (locationId: string | null) =>
  useQuery({
    queryKey: ["sales", "pos", locationId],
    enabled: !!locationId,
    queryFn: async () => {
      const res = await core().rpc("pos_products", { p_location_id: locationId });
      if (res.error) throw new Error(res.error.message);
      return (res.data ?? []) as PosProduct[];
    },
  });

export const useRecordSale = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { clientId: string; locationId: string; lines: { product_id: string; qty: number }[]; cash: number; gcash: number }) => {
      const res = await save<{ id: string; ref_no: string; total: number }>(
        "core.record_sale",
        {
          p_client_id: v.clientId,
          p_location_id: v.locationId,
          p_lines: v.lines,
          p_cash: v.cash,
          p_gcash: v.gcash,
          p_sold_at: new Date().toISOString(), // when it was rung up, even if it reaches the server later
        },
        `Sale ${formatPeso(v.cash + v.gcash)}`,
      );
      if (res.error) throw new Error(res.error.message);
      return res.data; // null while it waits offline
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["sales"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
      void qc.invalidateQueries({ queryKey: ["collections"] });
    },
  });
};

/**
 * A day's sales, newest first; "" = every location the user may see. With a
 * receipt number, that sale whatever its day. Sales grow fast: estimated count.
 */
export const useSales = (day: string, locationId: string, page: number, receipt = "") =>
  useQuery({
    queryKey: ["sales", "list", day, locationId, page, receipt],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_sales").select("*", { count: "estimated" });
      q = receipt ? q.eq("ref_no", receipt.trim().toUpperCase()) : q.eq("sold_on", day);
      if (locationId) q = q.eq("location_id", locationId);
      const res = await q
        .order("sold_at", { ascending: false })
        .order("ref_no", { ascending: false })
        .range(page * SALES_PAGE, page * SALES_PAGE + SALES_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as SaleRow[], total: res.count ?? 0 };
    },
  });

/** Every sale of the day, for exporting. */
export const allSales = (day: string, locationId: string) =>
  fetchAll<SaleRow>((from, to) => {
    const q = core().from("v_sales").select("*").eq("sold_on", day);
    return (locationId ? q.eq("location_id", locationId) : q).order("sold_at").order("ref_no").range(from, to);
  });

/** The day's totals across every sale shown by the filter, not just the page. */
export const useSalesTotals = (day: string, locationId: string) =>
  useQuery({
    queryKey: ["sales", "totals", day, locationId],
    queryFn: async () => {
      const res = await core().rpc("sales_day_totals", { p_day: day, p_location_id: locationId || null }).single();
      if (res.error) throw new Error(res.error.message);
      const t = res.data as { sales: number; total: number; cash: number; gcash: number; returns: number; refunded: number };
      // cash and gcash are what should be on hand: sales minus refunds.
      return { count: t.sales, total: Number(t.total), cash: Number(t.cash), gcash: Number(t.gcash), returns: t.returns, refunded: Number(t.refunded) };
    },
  });

export type ReturnCondition = "resell" | "damaged";

export const useRecordReturn = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      clientId: string;
      saleId: string;
      lines: { product_id: string; qty: number; condition: ReturnCondition }[];
      cash: number;
      gcash: number;
      reason: string;
    }) => {
      const res = await save<{ ref_no: string; total: number }>(
        "core.record_return",
        {
          p_client_id: v.clientId,
          p_sale_id: v.saleId,
          p_lines: v.lines,
          p_refund_cash: v.cash,
          p_refund_gcash: v.gcash,
          p_reason: v.reason,
        },
        `Return ${formatPeso(v.cash + v.gcash)}`,
      );
      if (res.error) throw new Error(res.error.message);
      return res.data; // null while it waits offline
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["sales"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
      void qc.invalidateQueries({ queryKey: ["collections"] });
    },
  });
};

/** Random id per sale, so a retry after a dropped connection doesn't sell twice. */
export const newSaleId = () => crypto.randomUUID();
