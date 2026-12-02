import { Check, ClipboardCheck, X } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../../lib/auth";
import { requestTypeLabel, timeAgo } from "../../lib/format";
import { useDecideRequest, useLookups, usePendingRequests } from "../../lib/queries";
import type { PendingRequest } from "../../lib/types";
import { Badge, Card, ErrorNote, QueryState, Spinner } from "../ui";

export default function PendingApprovals() {
  const { canGlobally, profile } = useAuth();
  const q = usePendingRequests(true);
  const lookups = useLookups();
  const canDecide = canGlobally("hr.request.approve");

  const describe = (r: PendingRequest): string | null => {
    const roles = lookups.data?.roles;
    const branches = lookups.data?.branches;
    const branchName = (id: string | null | undefined) => (id ? branches?.get(id) ?? "branch" : null);
    switch (r.request_type) {
      case "role_grant": {
        const role = roles?.get(r.payload.role_id ?? "") ?? "role";
        const where = branchName(r.payload.branch_id);
        return `Role: ${role} ${where ? `at ${where}` : "for all branches"}`;
      }
      case "branch_transfer":
        return `${r.branch_name ?? "Head office"} → ${branchName(r.payload.branch_id)}`;
      case "deactivation":
        return r.payload.reason ?? null;
      default:
        return null;
    }
  };

  /** Mirrors the database rules so the buttons only appear when the action is allowed. */
  const blockedReason = (r: PendingRequest): string | null => {
    if (!canDecide) return null;
    if (r.employee_id === profile?.employee_id) return "About you — another approver must decide";
    return null;
  };

  return (
    <Card
      title="Pending approvals"
      icon={<ClipboardCheck className="size-4" />}
      action={q.data && q.data.length > 0 ? <Badge tone="amber">{q.data.length}</Badge> : undefined}
      className="xl:col-span-2"
    >
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="Nothing waiting for approval.">
        {(rows) => (
          <ul className="-my-2 divide-y divide-stone-100">
            {rows.map((r) => (
              <RequestRow
                key={r.id}
                r={r}
                detail={describe(r)}
                canDecide={canDecide && !blockedReason(r)}
                note={blockedReason(r) ?? (!canDecide ? "Awaiting CEO decision" : null)}
              />
            ))}
          </ul>
        )}
      </QueryState>
    </Card>
  );
}

function RequestRow({
  r,
  detail,
  canDecide,
  note,
}: {
  r: PendingRequest;
  detail: string | null;
  canDecide: boolean;
  note: string | null;
}) {
  const decide = useDecideRequest();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  const tone = r.request_type === "suspension" || r.request_type === "deactivation" ? "red" : r.request_type === "new_account" ? "blue" : "stone";

  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={tone}>{requestTypeLabel[r.request_type]}</Badge>
            <span className="truncate text-sm font-medium">{r.employee_name}</span>
            <span className="text-xs text-stone-500">
              {r.position_title} · {r.branch_name ?? "Head office"}
            </span>
          </div>
          {detail && <p className="mt-1 text-sm text-stone-700">{detail}</p>}
          <p className="mt-1 text-xs text-stone-500">
            {r.ref_no} · requested by {r.requested_by_name} · {timeAgo(r.requested_at)}
            {r.reason && r.request_type !== "new_account" ? ` · “${r.reason}”` : ""}
          </p>
          {note && <p className="mt-1 text-xs italic text-stone-500">{note}</p>}
        </div>

        {canDecide && !rejecting && (
          <div className="flex shrink-0 gap-1.5">
            <button
              disabled={decide.isPending}
              onClick={() => decide.mutate({ id: r.id, approve: true })}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
            >
              {decide.isPending ? <Spinner className="size-3 text-white" /> : <Check className="size-3.5" />}
              Approve
            </button>
            <button
              disabled={decide.isPending}
              onClick={() => setRejecting(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-60"
            >
              <X className="size-3.5" />
              Reject
            </button>
          </div>
        )}
      </div>

      {rejecting && (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            decide.mutate({ id: r.id, approve: false, note: reason }, { onSuccess: () => setRejecting(false) });
          }}
        >
          <input
            autoFocus
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for rejecting (shown to the requester)"
            className="min-w-0 flex-1 rounded-lg border border-stone-300 px-3 py-1.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
          />
          <button
            type="submit"
            disabled={decide.isPending}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
          >
            Reject
          </button>
          <button
            type="button"
            onClick={() => setRejecting(false)}
            className="rounded-lg px-2 py-1.5 text-xs text-stone-600 hover:bg-stone-100"
          >
            Cancel
          </button>
        </form>
      )}

      {decide.error && (
        <div className="mt-2">
          <ErrorNote error={decide.error} />
        </div>
      )}
    </li>
  );
}
