import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core, hr } from "./supabase";

function unwrap<T>(res: { data: T | null; error: { message: string; code?: string } | null }): T {
  if (res.error) {
    // Friendlier text for the unique constraints on names and codes.
    if (res.error.message.includes("one_per_vendor")) throw new Error("This vendor already has an open location. Close that one first.");
    if (res.error.code === "23505") throw new Error("That name or code is already used.");
    throw new Error(res.error.message);
  }
  return res.data as T;
}

export interface BranchRow {
  id: string;
  ref_no: string;
  business_unit_id: string;
  name: string;
  town: string | null;
  province: string | null;
  address: string | null;
  is_active: boolean;
  active_staff: number;
  pending_staff: number;
  shift_start: string | null; // "HH:MM:SS", null = lateness not tracked
  grace_minutes: number;
}

export interface DepartmentRow {
  id: string;
  business_unit_id: string;
  code: string;
  name: string;
  is_active: boolean;
  active_staff: number;
}

export interface RoleRow {
  id: string;
  code: string;
  name: string;
  tier: "executive" | "department_head" | "staff" | "system";
  description: string | null;
  is_active: boolean;
  holders: number;
  permission_count: number;
}

export interface PermissionRow {
  code: string;
  description: string;
}

export const useBranches = () =>
  useQuery({
    queryKey: ["setup", "branches"],
    queryFn: async () => unwrap<BranchRow[]>(await core().from("v_branch_overview").select("*").order("name")),
  });

export const useDepartments = () =>
  useQuery({
    queryKey: ["setup", "departments"],
    queryFn: async () => unwrap<DepartmentRow[]>(await core().from("v_department_overview").select("*").order("name")),
  });

export const useRoles = () =>
  useQuery({
    queryKey: ["setup", "roles"],
    queryFn: async () => unwrap<RoleRow[]>(await hr().from("v_role_overview").select("*").order("name")),
  });

export const usePermissions = () =>
  useQuery({
    queryKey: ["setup", "permissions"],
    staleTime: 10 * 60_000,
    queryFn: async () => unwrap<PermissionRow[]>(await hr().from("permissions").select("code, description").order("code")),
  });

export const useRolePermissions = (roleId: string | null) =>
  useQuery({
    queryKey: ["setup", "role-permissions", roleId],
    enabled: Boolean(roleId),
    queryFn: async () =>
      new Set(
        unwrap<{ permission_code: string }[]>(
          await hr().from("role_permissions").select("permission_code").eq("role_id", roleId!),
        ).map((r) => r.permission_code),
      ),
  });

/** Every setup change refreshes the setup lists and the pickers used elsewhere. */
function useSetupMutation<A>(fn: (args: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["setup"] });
      void qc.invalidateQueries({ queryKey: ["options"] });
      void qc.invalidateQueries({ queryKey: ["lookups"] });
      void qc.invalidateQueries({ queryKey: ["employees"] });
    },
  });
}

export interface BranchInput {
  name: string;
  town: string | null;
  province: string | null;
  address: string | null;
  shift_start: string | null;
  grace_minutes: number;
}

export const useSaveBranch = () =>
  useSetupMutation(async (a: { id?: string; businessUnitId: string; values: BranchInput }) =>
    a.id
      ? unwrap(await core().from("branches").update(a.values).eq("id", a.id).select("id").single())
      : unwrap(
          await core()
            .from("branches")
            .insert({ ...a.values, business_unit_id: a.businessUnitId })
            .select("id")
            .single(),
        ),
  );

export const useSetBranchActive = () =>
  useSetupMutation(async (a: { id: string; active: boolean }) =>
    unwrap(await core().from("branches").update({ is_active: a.active }).eq("id", a.id).select("id").single()),
  );

export const useSaveDepartment = () =>
  useSetupMutation(async (a: { id?: string; businessUnitId: string; code: string; name: string }) =>
    a.id
      ? unwrap(await core().from("departments").update({ name: a.name }).eq("id", a.id).select("id").single())
      : unwrap(
          await core()
            .from("departments")
            .insert({ business_unit_id: a.businessUnitId, code: a.code, name: a.name })
            .select("id")
            .single(),
        ),
  );

export const useSetDepartmentActive = () =>
  useSetupMutation(async (a: { id: string; active: boolean }) =>
    unwrap(await core().from("departments").update({ is_active: a.active }).eq("id", a.id).select("id").single()),
  );

export const useSaveRole = () =>
  useSetupMutation(
    async (a: { id?: string; code?: string; name: string; tier?: RoleRow["tier"]; description: string | null }) =>
      a.id
        ? unwrap(
            await hr()
              .from("roles")
              .update({ name: a.name, description: a.description })
              .eq("id", a.id)
              .select("id")
              .single(),
          )
        : unwrap(
            await hr()
              .from("roles")
              .insert({ code: a.code, name: a.name, tier: a.tier, description: a.description })
              .select("id")
              .single(),
          ),
  );

export const useSetRoleActive = () =>
  useSetupMutation(async (a: { id: string; active: boolean }) =>
    unwrap(await hr().from("roles").update({ is_active: a.active }).eq("id", a.id).select("id").single()),
  );

/** Ticks or unticks a permission. The checkbox changes at once and rolls back if the database refuses. */
export const useToggleRolePermission = () => {
  const qc = useQueryClient();
  type Args = { roleId: string; code: string; on: boolean };
  return useMutation({
    mutationFn: async (a: Args) =>
      a.on
        ? unwrap(await hr().from("role_permissions").insert({ role_id: a.roleId, permission_code: a.code }))
        : unwrap(await hr().from("role_permissions").delete().eq("role_id", a.roleId).eq("permission_code", a.code)),
    onMutate: async (a: Args) => {
      const key = ["setup", "role-permissions", a.roleId];
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<Set<string>>(key);
      const next = new Set(before);
      if (a.on) next.add(a.code);
      else next.delete(a.code);
      qc.setQueryData(key, next);
      return { key, before };
    },
    onError: (_e, _a, ctx) => {
      if (ctx) qc.setQueryData(ctx.key, ctx.before);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["setup"] });
      void qc.invalidateQueries({ queryKey: ["lookups"] });
    },
  });
};

/** "Delivery Driver" -> "delivery_driver" */
export const toCode = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);

// ---- Stock locations ---------------------------------------------------------
export type LocationKind = "warehouse" | "production" | "cooking" | "branch_store" | "kiosk" | "vendor" | "wholesale" | "transit";

export const locationKindLabel: Record<LocationKind, string> = {
  warehouse: "Warehouse",
  production: "Production area",
  cooking: "Cooking area",
  wholesale: "Wholesale stock",
  branch_store: "Branch store",
  kiosk: "Kiosk",
  vendor: "Vendor",
  transit: "In transit (made by Logistics)",
};
/** Kinds that always belong to a branch; the others may be central. */
export const branchKinds: LocationKind[] = ["branch_store", "kiosk", "vendor"];

export interface LocationRow {
  id: string;
  ref_no: string;
  name: string;
  kind: LocationKind;
  branch_id: string | null;
  branch_name: string;
  employee_id: string | null;
  vendor_name: string | null;
  is_active: boolean;
  /** Where a vendor or kiosk sells. */
  area: string | null;
  attendant_id: string | null;
  attendant_name: string | null;
}

export const useLocations = () =>
  useQuery({
    queryKey: ["setup", "locations"],
    queryFn: async () =>
      unwrap<LocationRow[]>(
        await core().from("v_inventory_locations").select("*").order("is_active", { ascending: false }).order("branch_name").order("name"),
      ),
  });

export const useVendorsWithoutLocation = () =>
  useQuery({
    queryKey: ["setup", "vendors-without-location"],
    queryFn: async () =>
      unwrap<{ id: string; full_name: string; branch_id: string }[]>(
        await core().from("v_vendors_without_location").select("*").order("full_name"),
      ),
  });

export const useAddLocation = () =>
  useSetupMutation(async (a: { name: string; kind: LocationKind; branch_id: string | null; employee_id: string | null }) =>
    unwrap(await core().from("inventory_locations").insert(a).select("id").single()),
  );

export const useUpdateLocation = () =>
  useSetupMutation(async (a: { id: string; name?: string; is_active?: boolean }) => {
    const { id, ...values } = a;
    return unwrap(await core().from("inventory_locations").update(values).eq("id", id).select("id").single());
  });
