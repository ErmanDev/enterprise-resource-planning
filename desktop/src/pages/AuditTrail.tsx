import { History } from "lucide-react";
import { useState } from "react";
import { Navigate } from "react-router";
import { ExportButton } from "../components/ExportButton";
import { Button, Input, Select } from "../components/form";
import { Pager } from "../components/Pager";
import { usePeriod } from "../components/Period";
import { Badge, QueryState } from "../components/ui";
import { AUDIT_AREAS, allAuditTrail, auditChanges, useAuditTrail, type AuditRow } from "../lib/audit";
import { useAuth } from "../lib/auth";
import type { Column } from "../lib/export";
import { tableLabel } from "../lib/format";
import { PAGE_SIZE } from "../lib/paging";

const SHOWN = 2;
const when = (iso: string) => new Date(iso).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "medium", timeZone: "Asia/Manila" });
const actionLabel = { INSERT: "Created", UPDATE: "Changed", DELETE: "Removed" } as const;
const actionTone = { INSERT: "green", UPDATE: "blue", DELETE: "red" } as const;
const kind = (r: AuditRow) => tableLabel[r.table_name] ?? r.table_name.replace(/_/g, " ");

const columns: Column<AuditRow>[] = [
  ["Date and time", (r) => when(r.occurred_at)],
  ["Employee", (r) => r.actor_name],
  ["Employee no.", (r) => r.actor_ref],
  ["Active role", (r) => r.active_role],
  ["Type", (r) => `${kind(r)}, ${actionLabel[r.action].toLowerCase()}`],
  ["Record", (r) => r.record_ref ?? r.record_id],
  ["Change", (r) => auditChanges(r).join("; ")],
];

/** Who did what, in which role, when, on which record, and what it was before. Nobody can edit or delete it. */
export default function AuditTrail() {
  const { can } = useAuth();
  const [page, setPage] = useState(0);
  const { period, picker } = usePeriod("day", () => setPage(0));
  const [area, setArea] = useState("");
  const [action, setAction] = useState("");
  const [who, setWho] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const filter = { from: period.from, to: period.to, area, action, who };
  const q = useAuditTrail(filter, page);
  if (!can("audit.view")) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <History className="size-6 text-stone-500" /> Audit trail
        </h1>
        <p className="text-sm text-stone-500">Who did what, in which role, when, and what it was before. It can't be edited or deleted.</p>
      </header>
      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 py-2">
          <Input
            aria-label="Employee name"
            placeholder="Employee name"
            className="w-48!"
            value={who}
            onChange={(e) => {
              setWho(e.target.value);
              setPage(0);
            }}
          />
          <Select
            aria-label="Kind of record"
            className="w-60!"
            value={area}
            onChange={(e) => {
              setArea(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Everything</option>
            {Object.entries(AUDIT_AREAS).map(([k, a]) => (
              <option key={k} value={k}>
                {a.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Action"
            className="w-36!"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Any action</option>
            {Object.entries(actionLabel).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
          <span className="flex-1" />
          {picker}
          <ExportButton name={`Audit trail ${period.stamp}`} rows={() => allAuditTrail(filter)} columns={columns} />
        </div>
        <QueryState query={q} isEmpty={(d) => d.rows.length === 0} empty="Nothing recorded for this choice.">
          {({ rows, total }) => (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] table-fixed text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="w-44 px-4 py-2">When</th>
                    <th className="w-56 px-3 py-2">Employee and role</th>
                    <th className="w-52 px-3 py-2">Record</th>
                    <th className="px-4 py-2">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((r) => {
                    const changes = auditChanges(r);
                    const all = open === r.id;
                    return (
                      <tr key={r.id} className="align-top">
                        <td className="num px-4 py-1.5 text-xs">{when(r.occurred_at)}</td>
                        <td className="px-3 py-1.5">
                          {r.actor_name}
                          {r.active_role && <span className="block text-xs text-stone-500">as {r.active_role}</span>}
                        </td>
                        <td className="px-3 py-1.5">
                          <Badge tone={actionTone[r.action]}>{actionLabel[r.action]}</Badge> {kind(r)}
                          {r.record_ref && <span className="block truncate text-xs text-stone-500">{r.record_ref}</span>}
                        </td>
                        <td className="px-4 py-1.5 text-xs break-words text-stone-700">
                          {(all ? changes : changes.slice(0, SHOWN)).map((c, i) => (
                            <span key={i} className={all ? "block" : "block truncate"}>
                              {c}
                            </span>
                          ))}
                          {changes.length > SHOWN && (
                            <Button variant="ghost" className="px-0! py-0! text-xs text-brand-700!" onClick={() => setOpen(all ? null : r.id)}>
                              {all ? "Show less" : `${changes.length - SHOWN} more`}
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
            </div>
          )}
        </QueryState>
      </section>
    </div>
  );
}
