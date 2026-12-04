import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
