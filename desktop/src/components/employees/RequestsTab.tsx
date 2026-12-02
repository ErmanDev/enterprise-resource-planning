import { useAuth } from "../../lib/auth";
import { useCancelRequest, useEmployeeRequests, useOptions } from "../../lib/employees";
import { formatDate, requestStatusLabel, requestTypeLabel, timeAgo } from "../../lib/format";
import type { EmployeeRow, RequestRow } from "../../lib/types";
import { Button } from "../form";
import { Badge, ErrorNote, QueryState } from "../ui";

const tone = { pending: "amber", approved: "green", rejected: "red", cancelled: "stone" } as const;

export default function RequestsTab({ employee }: { employee: EmployeeRow }) {
  const { profile } = useAuth();
  const q = useEmployeeRequests(employee.id);
  const options = useOptions();
  const cancel = useCancelRequest();

  const detail = (r: RequestRow): string | null => {
    const role = (id?: string | null) => options.data?.roles.find((x) => x.id === id)?.name ?? "role";
    const branch = (id?: string | null) => (id ? options.data?.branches.find((x) => x.id === id)?.name ?? "branch" : null);
    if (r.request_type === "role_grant") return `${role(r.payload.role_id)} at ${branch(r.payload.branch_id) ?? "all branches"}`;
    if (r.request_type === "branch_transfer") return `To ${branch(r.payload.branch_id)}`;
    if (r.request_type === "deactivation" && r.payload.date_separated) return `Last day ${formatDate(r.payload.date_separated)}`;
    return null;
  };

  return (
    <div className="space-y-3">
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No requests yet.">
        {(rows) => (
          <ul className="divide-y divide-stone-100">
            {rows.map((r) => (
              <li key={r.id} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{requestTypeLabel[r.request_type]}</span>
                    <Badge tone={tone[r.status]}>{requestStatusLabel[r.status]}</Badge>
                    <span className="text-xs text-stone-500">{r.ref_no}</span>
                  </div>
                  {detail(r) && <p className="text-sm text-stone-700">{detail(r)}</p>}
                  {r.reason && <p className="text-sm text-stone-600">“{r.reason}”</p>}
                  <p className="mt-0.5 text-xs text-stone-500">
                    Requested by {r.requested_by_name ?? "—"} · {timeAgo(r.requested_at)}
                    {r.decided_at && ` · ${requestStatusLabel[r.status].toLowerCase()} by ${r.decided_by_name ?? "—"} ${timeAgo(r.decided_at)}`}
                  </p>
                  {r.decision_note && <p className="text-xs text-stone-600">Note: {r.decision_note}</p>}
                </div>
                {/* new_account can't be re-opened once withdrawn, so it is only approved or rejected */}
                {r.status === "pending" && r.request_type !== "new_account" && r.requested_by === profile?.employee_id && (
                  <Button variant="ghost" className="text-xs" busy={cancel.isPending} onClick={() => cancel.mutate(r.id)}>
                    Withdraw
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {cancel.error && <ErrorNote error={cancel.error} />}
    </div>
  );
}
