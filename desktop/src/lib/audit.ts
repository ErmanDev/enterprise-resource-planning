import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { fetchAll } from "./export";
import { hr } from "./supabase";
import { PAGE_SIZE } from "./paging";

export interface AuditRow {
  id: number;
  occurred_at: string;
  actor_name: string;
  actor_ref: string | null;
  /** The role the person was working in. */
  active_role: string | null;
  table_name: string;
  action: "INSERT" | "UPDATE" | "DELETE";
  record_id: string | null;
  record_ref: string | null;
  changed_columns: string[] | null;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  /** Stock changes and dispatches: the quantities. */
  lines: { place: string | null; product: string; qty: number }[] | null;
}

export interface AuditFilter {
  from: string;
  to: string;
  /** A group from AUDIT_AREAS, or "" for everything. */
  area: string;
  action: string;
  /** Part of an employee's name. */
  who: string;
}


/** What the filter calls each group of records. */
export const AUDIT_AREAS: Record<string, { label: string; tables: string[] }> = {
  stock: { label: "Stock changes and counts", tables: ["stock_movements", "stock_counts"] },
  dispatch: { label: "Dispatches and allocations", tables: ["dispatches", "wholesale_orders"] },
  reports: { label: "Vendor and branch reports", tables: ["vendor_reports", "vendor_report_lines", "branch_reports"] },
  money: { label: "Sales, collections and expenses", tables: ["sales", "sale_returns", "collections", "driver_collections", "branch_remittances", "settlements", "vendor_deductions", "wholesale_payments", "expenses", "budgets"] },
  prices: { label: "Prices and costs", tables: ["product_prices", "supplier_prices", "cost_rates", "deliveries", "delivery_lines"] },
  production: { label: "Production", tables: ["incubation_batches", "candlings", "harvests", "cookings"] },
  people: { label: "Employees and approvals", tables: ["employees", "change_requests", "employee_documents", "employee_sensitive", "attendance", "logins"] },
  roles: { label: "Roles and permissions", tables: ["roles", "role_permissions", "employee_roles", "active_roles"] },
};

const nextDay = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

const query = (f: AuditFilter) => {
  let q = hr().from("v_audit_trail").select("*", { count: "exact" }).gte("occurred_at", `${f.from}T00:00:00+08:00`).lt("occurred_at", `${nextDay(f.to)}T00:00:00+08:00`);
  if (f.area) q = q.in("table_name", AUDIT_AREAS[f.area].tables);
  if (f.action) q = q.eq("action", f.action);
  if (f.who.trim()) q = q.ilike("actor_name", `%${f.who.trim().replace(/[%_\\]/g, "\\$&")}%`);
  return q.order("occurred_at", { ascending: false }).order("id", { ascending: false });
};

export const useAuditTrail = (f: AuditFilter, page: number) =>
  useQuery({
    queryKey: ["audit", f, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await query(f).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as AuditRow[], total: res.count ?? 0 };
    },
  });

export const allAuditTrail = (f: AuditFilter) => fetchAll<AuditRow>((a, b) => query(f).range(a, b));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;
// Who, when and in which role have their own columns.
const HIDDEN = new Set(["id", "ref_no", "created_by", "updated_by"]);

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "empty";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v);
  return /^\d{4}-\d\d-\d\dT/.test(s) ? new Date(s).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }) : s;
}

/** The change in plain words: "status: dispatched → rejected". Links to other records are ids, which tell nobody anything, so they're left out. */
export function auditChanges(r: AuditRow): string[] {
  const lines = (r.lines ?? []).map((l) => `${l.place && l.qty > 0 ? "+" : ""}${l.qty} ${l.product.toLowerCase()}${l.place ? ` at ${l.place}` : ""}`);
  const before = r.old_data ?? {};
  const after = r.new_data ?? {};
  const fields = (r.changed_columns ?? Object.keys(before)).filter((c) => !HIDDEN.has(c) && !/_(role|at)$/.test(c) && !UUID.test(String(after[c] ?? before[c] ?? "")));
  if (!r.old_data && !r.new_data) return fields.map((c) => c.replace(/_/g, " ")); // restricted HR data: what changed, never the values
  return [
    ...(r.action === "UPDATE" && after.taken_down_at && !before.taken_down_at ? ["taken down"] : []),
    ...(r.action === "UPDATE" ? [] : lines), // quantities never change after they're recorded
    ...fields.map((c) => {
      const name = c.replace(/_/g, " ");
      return r.action === "UPDATE" ? `${name}: ${show(before[c])} → ${show(after[c])}` : `${name}: ${show(r.action === "DELETE" ? before[c] : after[c])}`;
    }),
  ];
}
