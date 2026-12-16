import { tableLabel } from "./format";

/** One row of the audit trail, with only the few values the feed needs (the whole record stays on the server). */
export interface ActivityRow {
  id: number;
  occurred_at: string;
  table_name: string;
  action: "INSERT" | "UPDATE" | "DELETE";
  record_id: string | null;
  record_ref: string | null;
  changed_columns: string[] | null;
  actor_employee_id: string | null;
  actor_name: string;
  /** The role the person was working in. */
  active_role: string | null;
  status: string | null;
  is_active: string | null;
  title: string | null;
  first_name: string | null;
  last_name: string | null;
  task_id: string | null;
}

export const ACTIVITY_COLUMNS =
  "id, occurred_at, table_name, action, record_id, record_ref, changed_columns, actor_employee_id, actor_name, active_role, " +
  ["status", "is_active", "title", "first_name", "last_name", "task_id"].map((c) => `${c}:new_data->>${c}`).join(", ");

export interface ActivityEntry {
  id: number;
  at: string;
  who: string;
  role: string | null;
  /** "completed a task", "recorded 3 sales" */
  text: string;
  /** What it was about: task titles, names or reference numbers. */
  subjects: string[];
  /** The one record it was about, when it has a page. */
  link: { page: "tasks" | "employees" | "decisions"; id: string } | null;
}

// Saved together with something that says more: a sale also writes a stock change.
const SIDE_EFFECTS = new Set(["stock_movements", "supply_movements", "task_updates", "delivery_lines", "vendor_report_lines", "employee_roles", "concern_replies", "decision_notes", "equipment"]);
const rank = (r: ActivityRow) => (r.table_name === "change_requests" ? 0 : SIDE_EFFECTS.has(r.table_name) ? 2 : 1);

const CREATED: Record<string, string> = {
  tasks: "assigned",
  task_updates: "posted",
  decision_notes: "posted",
  announcements: "posted",
  change_requests: "sent",
  concerns: "sent",
  concern_replies: "sent",
  vendor_reports: "sent",
  branch_reports: "sent",
  equipment_reports: "sent",
  logins: "created",
  incubation_batches: "started",
  dispatches: "assigned",
  ...Object.fromEntries(
    ["sales", "sale_returns", "stock_movements", "supply_movements", "stock_counts", "collections", "driver_collections", "branch_remittances", "settlements", "vendor_deductions", "wholesale_orders", "wholesale_payments", "expenses", "deliveries", "candlings", "harvests", "cookings", "attendance", "decisions"].map((t) => [t, "recorded"]),
  ),
};

const STATUS: Record<string, string> = {
  todo: "reopened",
  open: "reopened",
  in_progress: "started",
  in_review: "started reviewing",
  done: "completed",
  resolved: "resolved",
  approved: "approved",
  rejected: "rejected",
  cancelled: "cancelled",
  dispatched: "dispatched",
  received: "received",
  delivered: "delivered",
  active: "activated",
  suspended: "suspended",
  deactivated: "deactivated",
  disposed: "disposed of",
};

const UNCOUNTED = new Set(["attendance", "equipment", "cooking"]);
const plural = (s: string) => (/[^aeiou]y$/.test(s) ? `${s.slice(0, -1)}ies` : /(s|x|ch|sh)$/.test(s) ? `${s}es` : `${s}s`);

function verbOf(r: ActivityRow): string {
  if (r.action === "INSERT") return CREATED[r.table_name] ?? "added";
  if (r.action === "DELETE") return "removed";
  const changed = r.changed_columns ?? [];
  if (r.table_name === "logins") return "reset";
  if (changed.includes("status") && r.status && STATUS[r.status]) return STATUS[r.status];
  if (changed.includes("voided_at")) return "voided";
  if (changed.includes("taken_down_at")) return "took down";
  // Restricted records (IDs) are logged without values.
  if (changed.includes("is_active")) return r.is_active === null ? "archived or restored" : r.is_active === "true" ? "restored" : "archived";
  if (changed.length > 0 && changed.every((c) => c.endsWith("_path"))) return "added a photo to";
  // Who, when and links to other records say nothing here; the audit trail has them.
  const fields = changed.filter((c) => !/_(at|by|id|role|path)$/.test(c)).map((c) => c.replace(/_on$/, " date").replace(/_/g, " "));
  return fields.length === 1 || fields.length === 2 ? `changed the ${fields.join(" and ")} of` : "updated";
}

const isEdit = (r: ActivityRow) => r.action === "UPDATE" && !r.changed_columns?.some((c) => ["status", "is_active", "voided_at", "taken_down_at"].includes(c));

function whatOf(r: ActivityRow): string {
  if (r.table_name === "logins") return r.action === "INSERT" ? "staff login" : "staff password";
  return tableLabel[r.table_name] ?? r.table_name.replace(/_/g, " ");
}

function sentence(verb: string, what: string, n: number, atLeast: boolean): string {
  const count = `${n}${atLeast ? "+" : ""}`;
  if (what === "active role") return "signed in and chose a role";
  if (UNCOUNTED.has(what)) return n > 1 ? `${verb} ${what} ${count} times` : `${verb} ${what}`;
  return n > 1 ? `${verb} ${count} ${plural(what)}` : `${verb} ${/^[aeiou]/.test(what) ? "an" : "a"} ${what}`;
}

const fullName = (r: ActivityRow) => (r.table_name === "employees" && r.first_name ? `${r.first_name} ${r.last_name ?? ""}`.trim() : null);

/** Records are merged when the same person does the same thing again within this time. */
const SAME_RUN_MS = 60 * 60_000;

/**
 * The audit trail (newest first) as things people did. Rows saved at the same
 * moment are one action; a person's steps on one record show as the latest
 * step; and the same action on several records is one line with a count.
 */
export function activityFeed(rows: ActivityRow[], limit: number, hasOlder: boolean): ActivityEntry[] {
  const names = new Map(rows.flatMap((r) => (fullName(r) ? [[r.record_id, fullName(r)!] as const] : [])));

  const actions = new Map<string, ActivityRow[]>();
  for (const r of rows) {
    // The second half of "created a staff login", saved by the system.
    if (r.table_name === "employees" && r.changed_columns?.join() === "auth_user_id") continue;
    const key = `${r.occurred_at}|${r.actor_employee_id}`;
    actions.set(key, [...(actions.get(key) ?? []), r]);
  }

  type Run = { first: ActivityRow; lastAt: number; verb: string; what: string; records: Map<string, string | null>; link: ActivityEntry["link"] };
  const runs: Run[] = [];
  for (const together of actions.values()) {
    const r = [...together].sort((a, b) => rank(a) - rank(b) || a.id - b.id)[0];
    const person = together.find((x) => x.table_name === "employees") ?? (r.table_name === "logins" ? r : undefined);
    const record = r.task_id ?? r.record_id ?? String(r.id);
    const subject = r.title ?? (person && names.get(person.record_id)) ?? r.record_ref;
    const [verb, what, at] = [verbOf(r), whatOf(r), Date.parse(r.occurred_at)];

    const run = runs[runs.length - 1] as Run | undefined;
    if (run && run.first.actor_employee_id === r.actor_employee_id && run.first.active_role === r.active_role && run.lastAt - at < SAME_RUN_MS) {
      const seen = run.records.has(record);
      if (seen || (run.verb === verb && run.what === what)) {
        run.lastAt = at;
        // Added and then edited is still "added"; added and then approved is "approved".
        if (seen && run.records.size === 1 && r.action === "INSERT" && isEdit(run.first)) [run.verb, run.what] = [verb, what];
        if (!run.records.get(record)) run.records.set(record, subject);
        continue;
      }
    }
    if (runs.length === limit) return runs.map((x) => entry(x, false));
    const link: ActivityEntry["link"] =
      r.action === "DELETE"
        ? null
        : r.task_id || r.table_name === "tasks"
          ? { page: "tasks", id: record }
          : person?.record_id
            ? { page: "employees", id: person.record_id }
            : r.table_name === "decisions"
              ? { page: "decisions", id: record }
              : null;
    runs.push({ first: r, lastAt: at, verb, what, records: new Map([[record, subject]]), link });
  }
  // The oldest run may go on past the rows we have.
  return runs.map((x, i) => entry(x, hasOlder && i === runs.length - 1));

  function entry(x: Run, atLeast: boolean): ActivityEntry {
    return {
      id: x.first.id,
      at: x.first.occurred_at,
      who: x.first.actor_name,
      role: x.first.active_role,
      text: sentence(x.verb, x.what, x.records.size, atLeast),
      subjects: [...new Set([...x.records.values()].filter((s) => s !== null))],
      link: x.records.size === 1 ? x.link : null,
    };
  }
}
