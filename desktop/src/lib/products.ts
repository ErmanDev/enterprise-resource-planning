import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

export type ProductCategory = "cooked_balut" | "raw_balut" | "penoy" | "fresh_egg" | "other";
export type PriceChannel = "retail" | "wholesale";

export const categoryLabel: Record<ProductCategory, string> = {
  cooked_balut: "Cooked balut",
  raw_balut: "Raw balut",
  penoy: "Penoy",
  fresh_egg: "Fresh egg",
  other: "Other",
};
export const channelLabel: Record<PriceChannel, string> = { retail: "Retail", wholesale: "Wholesale" };

export interface ProductRow {
  id: string;
  ref_no: string;
  name: string;
  category: ProductCategory;
  unit: string;
  is_active: boolean;
  retail_price: number | null;
  wholesale_price: number | null;
  branch_prices: number;
  next_change_on: string | null;
}

export interface PriceRow {
  id: string;
  product_id: string;
  channel: PriceChannel;
  branch_id: string | null;
  branch_name: string;
  price: number;
  effective_from: string;
  note: string | null;
  created_at: string;
  set_by_name: string | null;
  state: "current" | "scheduled" | "replaced";
}

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export const useProducts = () =>
  useQuery({
    queryKey: ["products", "list"],
    queryFn: async () => unwrap<ProductRow[]>(await core().from("v_products").select("*").order("is_active", { ascending: false }).order("name")),
  });

export const useProduct = (id: string | undefined) =>
  useQuery({
    queryKey: ["products", "one", id],
    enabled: Boolean(id),
    queryFn: async () => unwrap<ProductRow>(await core().from("v_products").select("*").eq("id", id!).single()),
  });

export const usePriceHistory = (productId: string | undefined) =>
  useQuery({
    queryKey: ["products", "prices", productId],
    enabled: Boolean(productId),
    queryFn: async () =>
      unwrap<PriceRow[]>(
        await core()
          .from("v_product_prices")
          .select("*")
          .eq("product_id", productId!)
          .order("effective_from", { ascending: false })
          .order("created_at", { ascending: false }),
      ),
  });

function useProductMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["products"] }) });
}

export const useAddProduct = () =>
  useProductMutation(async (v: { name: string; category: ProductCategory; unit: string }) =>
    unwrap<{ id: string }>(await core().from("products").insert(v).select("id").single()),
  );

export const useSetProductActive = () =>
  useProductMutation(async (v: { id: string; is_active: boolean }) =>
    unwrap(await core().from("products").update({ is_active: v.is_active }).eq("id", v.id)),
  );

export const useSetPrice = () =>
  useProductMutation(
    async (v: { productId: string; channel: PriceChannel; price: number; effectiveFrom: string; branchId: string | null; note: string | null }) =>
      unwrap(
        await core().rpc("set_price", {
          p_product_id: v.productId,
          p_channel: v.channel,
          p_price: v.price,
          p_effective_from: v.effectiveFrom,
          p_branch_id: v.branchId,
          p_note: v.note,
        }),
      ),
  );
