import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core, hr } from "./supabase";
import { save } from "./outbox";

export type AssetClass = "durable" | "repairable";
export const assetClassLabel: Record<AssetClass, string> = { durable: "Durable asset", repairable: "Repairable equipment" };
export type Ownership = "company" | "leased" | "borrowed";
export const ownershipLabel: Record<Ownership, string> = { company: "Company-owned", leased: "Leased", borrowed: "Borrowed" };
export type Condition = "good" | "fair" | "needs_repair" | "broken" | "missing";
export const conditionLabel: Record<Condition, string> = { good: "Good", fair: "Fair", needs_repair: "Needs repair", broken: "Broken", missing: "Missing" };
export const conditionTone = { good: "green", fair: "stone", needs_repair: "amber", broken: "red", missing: "red" } as const;
export type SupplyKind = "received" | "used" | "count";

export interface EquipmentRow {
  id: string;
  ref_no: string;
  name: string;
  type: string | null;
  asset_class: AssetClass;
  branch_id: string | null;
  branch_name: string;
  responsible_id: string | null;
  responsible_name: string | null;
  ownership: Ownership;
  condition: Condition;
  serial_no: string | null;
  acquired_on: string | null;
  purchase_cost: number | null;
  replacement_cost: number | null;
  note: string | null;
  status: "in_use" | "disposed";
  disposed_on: string | null;
  disposal_note: string | null;
  can_manage: boolean;
}

export type EquipmentInput = Pick<
  EquipmentRow,
  "name" | "type" | "asset_class" | "branch_id" | "responsible_id" | "ownership" | "condition" | "serial_no" | "acquired_on" | "purchase_cost" | "replacement_cost" | "note"
>;

export interface SupplyRow {
  id: string;
  name: string;
  unit: string;
  branch_id: string | null;
  branch_name: string;
  reorder_level: number;
  is_active: boolean;
  on_hand: number;
  low: boolean;
  last_on: string | null;
  can_manage: boolean;
}

export const EQUIPMENT_PAGE = 8;
export const SUPPLIES_PAGE = 10;

/** "all", "head" (head office) or a branch id. */
export type BranchFilter = string;
export interface EquipmentFilter {
  branch: BranchFilter;
  condition: Condition | "";
  disposed: boolean;
}

function check<T>(res: { data: unknown; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new Error(res.error.code === "23505" ? "That supply already exists here." : res.error.message);
  return res.data as T;
}

export const useEquipment = (f: EquipmentFilter, page: number) =>
  useQuery({
    queryKey: ["equipment", "list", f, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_equipment").select("*", { count: "exact" }).eq("status", f.disposed ? "disposed" : "in_use");
      if (f.branch === "head") q = q.is("branch_id", null);
      else if (f.branch !== "all") q = q.eq("branch_id", f.branch);
      if (f.condition) q = q.eq("condition", f.condition);
      const res = await q.order("branch_name").order("name").order("id").range(page * EQUIPMENT_PAGE, page * EQUIPMENT_PAGE + EQUIPMENT_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as EquipmentRow[], total: res.count ?? 0 };
    },
  });

export const useSupplies = (branch: BranchFilter, page: number) =>
  useQuery({
    queryKey: ["equipment", "supplies", branch, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_supplies").select("*", { count: "exact" }).eq("is_active", true);
      if (branch === "head") q = q.is("branch_id", null);
      else if (branch !== "all") q = q.eq("branch_id", branch);
      const res = await q.order("low", { ascending: false }).order("branch_name").order("name").order("id").range(page * SUPPLIES_PAGE, page * SUPPLIES_PAGE + SUPPLIES_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as SupplyRow[], total: res.count ?? 0 };
    },
  });

/** Names for the "responsible" picker: the company has tens of staff, not thousands. */
export const useStaffNames = () =>
  useQuery({
    queryKey: ["equipment", "staff"],
    staleTime: 5 * 60_000,
    queryFn: async () => check<{ id: string; full_name: string }[]>(await hr().from("v_staff_names").select("id, full_name").order("full_name").limit(500)),
  });

function useEquipmentMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => void qc.invalidateQueries({ queryKey: ["equipment"] }) });
}

export const useSaveEquipment = () =>
  useEquipmentMutation(async (v: { id: string | null; row: EquipmentInput }) =>
    v.id
      ? check(await core().from("equipment").update(v.row).eq("id", v.id).select("ref_no").single())
      : check<{ ref_no: string }>(await core().from("equipment").insert(v.row).select("ref_no").single()),
  );

export const useDisposeEquipment = () =>
  useEquipmentMutation(async (v: { id: string; note: string }) => check(await core().rpc("dispose_equipment", { p_id: v.id, p_note: v.note })));

export const useAddSupply = () =>
  useEquipmentMutation(async (v: { name: string; unit: string; branch_id: string | null; reorder_level: number }) => check(await core().from("supplies").insert(v)));

export const useRecordSupply = () =>
  useEquipmentMutation(async (v: { id: string; kind: SupplyKind; qty: number; note: string | null }) =>
    check<number>(await core().rpc("record_supply", { p_supply_id: v.id, p_kind: v.kind, p_qty: v.qty, p_note: v.note })),
  );

export type ReportKind = "damaged" | "missing" | "defective" | "insufficient";
export const reportKindLabel: Record<ReportKind, string> = { damaged: "Damaged", missing: "Missing", defective: "Defective", insufficient: "Not enough" };
export type ReportRequest = "none" | "repair" | "replacement" | "supplies";
export const requestLabel: Record<ReportRequest, string> = { none: "Just reporting", repair: "Repair", replacement: "Replacement", supplies: "More supplies" };
export type ReportStatus = "open" | "approved" | "rejected" | "resolved";
export const reportStatusLabel: Record<ReportStatus, string> = { open: "Open", approved: "Approved", rejected: "Turned down", resolved: "Resolved" };
export const reportStatusTone = { open: "amber", approved: "blue", rejected: "red", resolved: "green" } as const;

export interface EquipmentReportRow {
  id: string;
  ref_no: string;
  kind: ReportKind;
  request: ReportRequest;
  status: ReportStatus;
  description: string;
  equipment_id: string | null;
  equipment_ref: string | null;
  equipment_name: string | null;
  equipment_condition: Condition | null;
  supply_id: string | null;
  supply_name: string | null;
  branch_name: string;
  reported_by_name: string | null;
  reported_at: string;
  decided_by_name: string | null;
  decision_note: string | null;
  resolved_by_name: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  resolution_cost: number | null;
  is_mine: boolean;
  can_decide: boolean;
  can_resolve: boolean;
}

export const REPORTS_PAGE = 7;

/** "active" = open or approved (still to be done). */
export const useEquipmentReports = (status: "active" | ReportStatus | "", page: number) =>
  useQuery({
    queryKey: ["equipment", "reports", status, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_equipment_reports").select("*", { count: "exact" });
      if (status === "active") q = q.in("status", ["open", "approved"]);
      else if (status) q = q.eq("status", status);
      const res = await q.order("reported_at", { ascending: false }).order("id").range(page * REPORTS_PAGE, page * REPORTS_PAGE + REPORTS_PAGE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as EquipmentReportRow[], total: res.count ?? 0 };
    },
  });

/** What this person can report on (their branch's equipment and supplies): a short list. */
export const useReportItems = () =>
  useQuery({
    queryKey: ["equipment", "report-items"],
    queryFn: async () => check<{ item: "equipment" | "supply"; id: string; label: string; branch_name: string }[]>(await core().rpc("my_report_items")),
  });

export const useReportProblem = () =>
  useEquipmentMutation(async (v: { kind: ReportKind; request: ReportRequest; equipmentId: string | null; supplyId: string | null; description: string }) =>
    check<{ ref_no: string } | null>(
      await save(
        "core.report_equipment_problem",
        { p_kind: v.kind, p_request: v.request, p_equipment_id: v.equipmentId, p_supply_id: v.supplyId, p_description: v.description },
        "Equipment report",
      ),
    ),
  );

export const useDecideRequest = () =>
  useEquipmentMutation(async (v: { id: string; approve: boolean; note: string | null }) =>
    check(await core().rpc("decide_equipment_request", { p_id: v.id, p_approve: v.approve, p_note: v.note })),
  );

export const useResolveReport = () =>
  useEquipmentMutation(async (v: { id: string; note: string; condition: Condition | null; cost: number | null }) =>
    check(await core().rpc("resolve_equipment_report", { p_id: v.id, p_note: v.note, p_condition: v.condition, p_cost: v.cost })),
  );
