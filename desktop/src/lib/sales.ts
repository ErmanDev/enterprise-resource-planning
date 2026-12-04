import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

/** A product that can be sold at the location now. */
export interface PosProduct {
  product_id: string;
  product_name: string;
  unit: string;
  on_hand: number;
  price: number | null;
}

export interface SaleItem {
  product_name: string;
  qty: number;
  unit_price: number;
  amount: number;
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
      const res = await core().rpc("record_sale", {
        p_client_id: v.clientId,
        p_location_id: v.locationId,
        p_lines: v.lines,
        p_cash: v.cash,
        p_gcash: v.gcash,
        p_sold_at: null,
      });
      if (res.error) throw new Error(res.error.message);
      return res.data as { id: string; ref_no: string; total: number };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["sales"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
      void qc.invalidateQueries({ queryKey: ["collections"] });
    },
  });
};

/** A day's sales, newest first; "" = every location the user may see. Sales grow fast: estimated count. */
export const useSales = (day: string, locationId: string, page: number) =>
  useQuery({
    queryKey: ["sales", "list", day, locationId, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_sales").select("*", { count: "estimated" }).eq("sold_on", day);
      if (locationId) q = q.eq("location_id", locationId);
      const res = await q
        .order("sold_at", { ascending: false })
        .order("ref_no", { ascending: false })
        .range(page * SALES_PAGE, page * SALES_PAGE + SALES_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as SaleRow[], total: res.count ?? 0 };
    },
  });

/** The day's totals across every sale shown by the filter, not just the page. */
export const useSalesTotals = (day: string, locationId: string) =>
  useQuery({
    queryKey: ["sales", "totals", day, locationId],
    queryFn: async () => {
      const res = await core().rpc("sales_day_totals", { p_day: day, p_location_id: locationId || null }).single();
      if (res.error) throw new Error(res.error.message);
      const t = res.data as { sales: number; total: number; cash: number; gcash: number };
      return { count: t.sales, total: Number(t.total), cash: Number(t.cash), gcash: Number(t.gcash) };
    },
  });

/** Random id per sale, so a retry after a dropped connection doesn't sell twice. */
export const newSaleId = () => crypto.randomUUID();
