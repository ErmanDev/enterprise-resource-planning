import { useQueryClient } from "@tanstack/react-query";
import { Check, CheckCheck, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useAuth } from "../../lib/auth";
import type { QueueRow } from "../../lib/approvals";
import { requestTypeLabel, timeAgo } from "../../lib/format";
import { useLookups } from "../../lib/queries";
import { decisionOrder, describeRequest } from "../../lib/requests";
import { hr } from "../../lib/supabase";
import StatusBadge from "../employees/StatusBadge";
import { Button, Input } from "../form";
import { Badge, Empty, ErrorNote } from "../ui";

interface Group {
  employeeId: string;
  rows: QueueRow[];
}

const typeTone = (t: QueueRow["request_type"]) =>
  t === "suspension" || t === "deactivation" ? "red" : t === "new_account" ? "blue" : "stone";

/** Decides requests one by one, in the right order, and reports what failed. */
async function decideMany(rows: QueueRow[], approve: boolean, note: string | null) {
  const ordered = [...rows].sort((a, b) => decisionOrder[a.request_type] - decisionOrder[b.request_type]);
  const failures: string[] = [];
  for (const r of ordered) {
    const res = await hr().rpc("decide_request", { p_request_id: r.id, p_approve: approve, p_note: note });
    if (res.error && !res.error.message.includes("is already")) failures.push(`${r.ref_no}: ${res.error.message}`);
  }
  return failures;
}

export default function PendingQueue({ rows }: { rows: QueueRow[] }) {
  const { canGlobally, profile } = useAuth();
  const lookups = useLookups();
  const qc = useQueryClient();
  const isApprover = canGlobally("hr.request.approve");
  const canApproveOwn = canGlobally("hr.request.approve_own");

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState<string[] | null>(null); // ids being rejected
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<string[]>([]);

  /** Mirrors hr.decide_request() so buttons only show when the database would allow it. */
  const blocked = (r: QueueRow): string | null => {
    if (!isApprover) return "Awaiting CEO decision";
    if (r.employee_id === profile?.employee_id) return "About you — another approver must decide";
    if (r.requested_by === profile?.employee_id && !canApproveOwn) return "You filed this — another approver must decide";
    return null;
  };

  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, QueueRow[]>();
    for (const r of rows) map.set(r.employee_id, [...(map.get(r.employee_id) ?? []), r]);
    return [...map.entries()].map(([employeeId, rs]) => ({
      employeeId,
      rows: rs.sort((a, b) => decisionOrder[a.request_type] - decisionOrder[b.request_type]),
    }));
  }, [rows]);

  const decidable = rows.filter((r) => !blocked(r));
  const selectedRows = rows.filter((r) => selected.has(r.id));

  async function run(target: QueueRow[], approve: boolean, note: string | null) {
    setBusy(true);
    setErrors([]);
    const failures = await decideMany(target, approve, note);
    setErrors(failures);
    setSelected(new Set());
    setRejecting(null);
    setReason("");
    setBusy(false);
    void qc.invalidateQueries({ queryKey: ["approvals"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
    void qc.invalidateQueries({ queryKey: ["employees"] });
  }

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  if (rows.length === 0) return <Empty>Nothing is waiting for a decision.</Empty>;

  return (
    <div className="space-y-4">
      {isApprover && decidable.length > 0 && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-white/95 p-3 shadow-sm backdrop-blur">
          <label className="flex items-center gap-2 text-sm text-stone-700">
            <input
              type="checkbox"
              className="size-4 accent-brand-600"
              checked={selected.size > 0 && selected.size === decidable.length}
              onChange={(e) => setSelected(e.target.checked ? new Set(decidable.map((r) => r.id)) : new Set())}
            />
            {selected.size > 0 ? `${selected.size} selected` : "Select all"}
          </label>
          {selected.size > 0 && rejecting === null && (
            <div className="ml-auto flex gap-2">
              <Button variant="primary" busy={busy} onClick={() => void run(selectedRows, true, null)}>
                <CheckCheck className="size-4" /> Approve selected
              </Button>
              <Button disabled={busy} onClick={() => setRejecting(selectedRows.map((r) => r.id))}>
                <X className="size-4" /> Reject selected
              </Button>
            </div>
          )}
        </div>
      )}

      {rejecting && (
        <form
          className="flex flex-wrap gap-2 rounded-xl border border-red-200 bg-red-50 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(rows.filter((r) => rejecting.includes(r.id)), false, reason.trim());
          }}
        >
          <span className="w-full text-sm text-red-800">
            Rejecting {rejecting.length} request{rejecting.length > 1 ? "s" : ""}. The reason is shown to whoever filed
            them.
          </span>
          <Input
            autoFocus
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-label="Reason for rejecting"
            placeholder="Reason for rejecting"
            className="min-w-64 flex-1"
          />
          <Button type="submit" variant="danger" busy={busy}>
            Reject
          </Button>
          <Button type="button" variant="ghost" onClick={() => setRejecting(null)}>
            Cancel
          </Button>
        </form>
      )}

      {errors.length > 0 && (
        <ErrorNote error={`Some requests were not decided: ${errors.join(" · ")}`} />
      )}

      {groups.map((g) => {
        const first = g.rows[0];
        const groupDecidable = g.rows.filter((r) => !blocked(r));
        return (
          <section key={g.employeeId} className="rounded-xl border border-stone-200 bg-white shadow-sm">
            <header className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 py-3">
              <Link to={`/employees/${g.employeeId}`} className="font-medium hover:underline">
                {first.employee_name}
              </Link>
              <span className="num text-xs text-stone-500">{first.employee_ref_no}</span>
              <span className="text-xs text-stone-500">
                · {first.position_title} · {first.branch_name}
              </span>
              <StatusBadge status={first.employee_status} />
              {groupDecidable.length > 1 && rejecting === null && (
                <Button
                  variant="secondary"
                  className="ml-auto py-1.5 text-xs"
                  busy={busy}
                  onClick={() => void run(groupDecidable, true, null)}
                >
                  <CheckCheck className="size-3.5" /> Approve all {groupDecidable.length}
                </Button>
              )}
            </header>
            <ul className="divide-y divide-stone-100">
              {g.rows.map((r) => {
                const why = blocked(r);
                const detail = describeRequest(r, lookups.data ?? {});
                return (
                  <li key={r.id} className="flex items-start gap-3 px-4 py-3">
                    {isApprover && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.ref_no}`}
                        disabled={Boolean(why)}
                        checked={selected.has(r.id)}
                        onChange={() => toggle(r.id)}
                        className="mt-1 size-4 accent-brand-600 disabled:opacity-30"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={typeTone(r.request_type)}>{requestTypeLabel[r.request_type]}</Badge>
                        {detail && <span className="text-sm text-stone-800">{detail}</span>}
                      </div>
                      {r.reason && r.request_type !== "new_account" && (
                        <p className="mt-1 text-sm text-stone-600">“{r.reason}”</p>
                      )}
                      <p className="mt-1 text-xs text-stone-500">
                        {r.ref_no} · filed by {r.requested_by_name ?? "—"} · {timeAgo(r.requested_at)}
                      </p>
                      {why && <p className="mt-1 text-xs italic text-stone-500">{why}</p>}
                    </div>
                    {!why && rejecting === null && (
                      <div className="flex shrink-0 gap-1.5">
                        <Button
                          variant="primary"
                          className="bg-emerald-700 py-1.5 text-xs hover:bg-emerald-800"
                          busy={busy}
                          onClick={() => void run([r], true, null)}
                        >
                          <Check className="size-3.5" /> Approve
                        </Button>
                        <Button className="py-1.5 text-xs" disabled={busy} onClick={() => setRejecting([r.id])}>
                          <X className="size-3.5" /> Reject
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
