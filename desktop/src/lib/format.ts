import type { RequestType } from "./types";

const TZ = "Asia/Manila";

export const requestTypeLabel: Record<RequestType, string> = {
  new_account: "New account",
  role_grant: "Grant role",
  role_revoke: "Remove role",
  branch_transfer: "Branch transfer",
  suspension: "Suspension",
  reactivation: "Reactivation",
  deactivation: "Deactivation",
};

export const docTypeLabel: Record<string, string> = {
  government_id: "Government ID",
  health_certificate: "Health certificate",
  drivers_license: "Driver's license",
  contract: "Contract",
  nda: "NDA",
  accountability_form: "Accountability form",
  training_certificate: "Training certificate",
  other: "Document",
};

/** What each kind of record is called in the activity log. */
export const tableLabel: Record<string, string> = {
  employees: "employee",
  employee_roles: "role assignment",
  employee_sensitive: "restricted HR record",
  employee_documents: "document",
  change_requests: "request",
  branches: "branch",
  departments: "department",
  business_units: "business unit",
  roles: "role",
  role_permissions: "role permission",
  decisions: "decision",
  decision_notes: "decision update",
  tasks: "task",
  task_updates: "task update",
  attendance: "attendance",
  vendor_deductions: "vendor deduction",
  vendor_report_lines: "vendor report line",
  branch_remittances: "branch remittance",
  candlings: "candling",
  harvests: "final candling",
  incubation_batches: "egg batch",
  deliveries: "egg delivery",
  delivery_lines: "egg delivery line",
  dispatches: "dispatch",
  cost_rates: "cost rate",
  active_roles: "active role",
  stock_movements: "stock change",
  stock_counts: "stock count",
  vendor_reports: "vendor daily report",
  branch_reports: "branch closing report",
  inventory_locations: "stock location",
  collections: "collection",
  driver_collections: "driver pick-up of money",
  settlements: "settlement",
  wholesale_orders: "wholesale order",
  wholesale_payments: "wholesale payment",
  wholesale_customers: "wholesale customer",
  products: "product",
  product_prices: "selling price",
  suppliers: "supplier",
  supplier_prices: "supplier price",
  sales: "sale",
  sale_returns: "sale return",
  expenses: "expense",
  budgets: "budget",
  cookings: "cooking",
  equipment: "equipment",
  equipment_reports: "equipment report",
};

const actionVerb: Record<string, string> = {
  INSERT: "created",
  UPDATE: "updated",
  DELETE: "removed",
};

export function describeActivity(action: string, table: string, changed: string[] | null): string {
  if (table === "active_roles") return action === "INSERT" ? "chose a role after signing in" : "switched role";
  if (table === "logins") return changed?.[0] === "password_reset" ? "reset a staff password" : "created a staff login";
  const what = tableLabel[table] ?? table.replace(/_/g, " ");
  if (action === "UPDATE" && changed?.length) {
    const fields = changed.slice(0, 3).map((c) => c.replace(/_/g, " ")).join(", ");
    return `updated ${what} (${fields}${changed.length > 3 ? ", …" : ""})`;
  }
  return `${actionVerb[action] ?? action.toLowerCase()} ${what}`;
}

const rtf = new Intl.RelativeTimeFormat("en-PH", { numeric: "auto" });

export function timeAgo(iso: string): string {
  const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return rtf.format(seconds, "second");
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour");
  return rtf.format(Math.round(seconds / 86400), "day");
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeZone: TZ }).format(new Date(iso));
}

export function todayLong(): string {
  return new Intl.DateTimeFormat("en-PH", { dateStyle: "full", timeZone: TZ }).format(new Date());
}

export function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat("en-PH", { hour: "numeric", hour12: false, timeZone: TZ }).format(new Date()));
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export const formatInt = (n: number) => new Intl.NumberFormat("en-PH").format(n);

export const formatPeso = (n: number) =>
  new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(n);

export const statusLabel: Record<string, string> = {
  pending: "Pending approval",
  active: "Active",
  suspended: "Suspended",
  deactivated: "Deactivated",
  rejected: "Rejected",
};

export const employmentTypeLabel: Record<string, string> = {
  regular: "Regular",
  probationary: "Probationary",
  contractual: "Contractual",
  commission_based: "Commission-based",
  part_time: "Part-time",
};

export const requestStatusLabel: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

/** Today's date (Manila) as YYYY-MM-DD for <input type="date">. */
export function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

/** First and last day of a "YYYY-MM" month. */
export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
