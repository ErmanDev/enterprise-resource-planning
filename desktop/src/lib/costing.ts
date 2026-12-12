import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

export type RateCode = "incubation_per_egg" | "overhead_per_egg" | "delivery_per_unit" | "cooking_per_piece" | "raw_addition" | "cooked_addition";
export const rateLabel: Record<RateCode, { name: string; per: string; hint: string }> = {
  incubation_per_egg: { name: "Incubation", per: "per egg loaded", hint: "Power, water and labour to run the incubators" },
  overhead_per_egg: { name: "Overhead", per: "per egg loaded", hint: "Rent, admin and other shared costs" },
  delivery_per_unit: { name: "Delivery", per: "per unit delivered", hint: "Fuel and driver time for wholesale deliveries" },
  raw_addition: { name: "Price addition, raw balut", per: "per piece", hint: "Added to the egg cost for the suggested price" },
  cooked_addition: { name: "Price addition, cooked balut", per: "per piece", hint: "Added to the egg cost for the suggested price" },
  cooking_per_piece: { name: "Cooking", per: "per cooked piece", hint: "Firewood, vinegar and labour at the cooking area" },
};

export interface BatchCostRow {
  batch_id: string;
  ref_no: string;
  supplier_name: string;
  loaded_on: string;
  eggs: number;
  egg_unit_cost: number | null;
  egg_cost: number | null;
  incubation_cost: number;
  overhead_cost: number;
  total_cost: number | null;
  harvested_on: string | null;
  balut: number | null;
  penoy: number | null;
  good: number | null;
  cost_per_good: number | null;
  loss_cost: number | null;
}

export interface UnitCostRow {
  product_id: string;
  product_name: string;
  category: string;
  unit_cost: number | null;
}

export interface WholesaleProfitRow {
  customer_id: string;
  customer_name: string;
  orders: number;
  units: number;
  sales: number;
  fees: number;
  goods_cost: number | null;
  delivery_cost: number;
  profit: number | null;
}

export interface CostRateRow {
  id: string;
  code: RateCode;
  amount: number;
  effective_from: string;
  note: string | null;
  set_by: string | null;
  scheduled: boolean;
}

export const BATCH_COSTS_PAGE = 10;

function check<T>(res: { data: unknown; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export const useBatchCosts = (page: number) =>
  useQuery({
    queryKey: ["costing", "batches", page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await core()
        .rpc("batch_costs", {}, { count: "exact" })
        .range(page * BATCH_COSTS_PAGE, page * BATCH_COSTS_PAGE + BATCH_COSTS_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as BatchCostRow[], total: res.count ?? 0 };
    },
  });

export const useUnitCosts = (day: string) =>
  useQuery({ queryKey: ["costing", "unit", day], queryFn: async () => check<UnitCostRow[]>(await core().rpc("unit_costs", { p_day: day })) });

/** One row per customer for the period: a few dozen at most. */
export const useWholesaleProfit = (from: string, to: string) =>
  useQuery({
    queryKey: ["costing", "wholesale", from, to],
    queryFn: async () => check<WholesaleProfitRow[]>(await core().rpc("wholesale_profit", { p_from: from, p_to: to })),
  });

/** Three rates and their changes: a short list. */
export const useCostRates = () =>
  useQuery({
    queryKey: ["costing", "rates"],
    queryFn: async () =>
      check<CostRateRow[]>(await core().from("v_cost_rates").select("*").order("effective_from", { ascending: false }).order("created_at", { ascending: false }).limit(60)),
  });

export const useSetCostRate = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { code: RateCode; amount: number; from: string; note: string | null }) =>
      check(await core().rpc("set_cost_rate", { p_code: v.code, p_amount: v.amount, p_effective_from: v.from, p_note: v.note })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["costing"] }),
  });
};

export interface BranchProfitRow {
  line: "branch" | "wholesale" | "head_office";
  branch_id: string | null;
  name: string;
  revenue: number;
  goods_cost: number | null;
  stock_lost: number | null;
  gross_profit: number | null;
  expenses: number;
  profit: number | null;
}

export type Channel = "store" | "outlets" | "wholesale";
export const channelLabel: Record<Channel, string> = { store: "Store counters", outlets: "Kiosks & vendors", wholesale: "Wholesale" };

export interface ProductProfitRow {
  product_id: string;
  product_name: string;
  channel: Channel;
  units: number;
  revenue: number;
  goods_cost: number | null;
  gross_profit: number | null;
}

/** One row per branch plus wholesale and head office: a handful. */
export const useBranchProfit = (from: string, to: string) =>
  useQuery({
    queryKey: ["costing", "branch-profit", from, to],
    queryFn: async () => check<BranchProfitRow[]>(await core().rpc("branch_profit", { p_from: from, p_to: to })),
  });

/** One row per product and channel: a dozen at most. */
export const useProductProfit = (from: string, to: string) =>
  useQuery({
    queryKey: ["costing", "product-profit", from, to],
    queryFn: async () => check<ProductProfitRow[]>(await core().rpc("product_profit", { p_from: from, p_to: to })),
  });

export interface PricingProduct {
  product_id: string;
  name: string;
  category: "raw_balut" | "cooked_balut";
  retail: number | null;
  wholesale: number | null;
  /** Sold this month. */
  units: number;
  revenue: number;
}

/** The month's real figures behind the pricing estimate. Null where nothing is known yet. */
export interface PricingInputs {
  egg_cost: number | null;
  raw_addition: number;
  cooked_addition: number;
  eggs_per_good: number | null;
  raw_per_cooked: number | null;
  produced: number;
  expenses: number;
  products: PricingProduct[];
}

export const usePricingInputs = (month: string) =>
  useQuery({
    queryKey: ["costing", "pricing", month],
    queryFn: async () => check<PricingInputs | null>(await core().rpc("pricing_inputs", { p_month: `${month}-01` })),
  });
