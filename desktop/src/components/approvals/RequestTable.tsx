import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { QUEUE_PAGE, type QueueRow } from "../../lib/approvals";
import { useCancelRequest } from "../../lib/employees";
import { formatDate, requestStatusLabel, requestTypeLabel, timeAgo } from "../../lib/format";
import { useLookups } from "../../lib/queries";
import { describeRequest } from "../../lib/requests";
import { Button } from "../form";
import { Badge, Empty, ErrorNote } from "../ui";

const tone = { pending: "amber", approved: "green", rejected: "red", cancelled: "stone" } as const;

export default function RequestTable({
  rows,
  total,
  page,
  onPage,
  mine,
}: {
  rows: QueueRow[];
  total: number;
  page: number;
  onPage: (p: number) => void;
  mine: boolean;
}) {
  const lookups = useLookups();
  const cancel = useCancelRequest();
  const pages = Math.max(1, Math.ceil(total / QUEUE_PAGE));

  if (rows.length === 0) return <Empty>No requests match these filters.</Empty>;

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs font-medium text-stone-500">
            <tr>
              <th className="px-4 py-2.5">Request</th>
              <th className="px-4 py-2.5">Employee</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">{mine ? "Filed" : "Decided"}</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {rows.map((r) => {
              const detail = describeRequest(r, lookups.data ?? {});
              return (
                <tr key={r.id} className="align-top">
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{requestTypeLabel[r.request_type]}</div>
                    {detail && <div className="text-xs text-stone-600">{detail}</div>}
                    <div className="num text-xs text-stone-400">{r.ref_no}</div>
                  </td>
                  <td className="px-4 py-2.5">
                    <Link to={`/employees/${r.employee_id}`} className="hover:underline">
                      {r.employee_name}
                    </Link>
                    <div className="text-xs text-stone-500">
                      {r.position_title} · {r.branch_name}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge tone={tone[r.status]}>{requestStatusLabel[r.status]}</Badge>
                    {r.decision_note && <div className="mt-1 max-w-64 text-xs text-stone-600">“{r.decision_note}”</div>}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-stone-600">
                    {mine ? (
                      <span title={formatDate(r.requested_at)}>{timeAgo(r.requested_at)}</span>
                    ) : (
                      <>
                        {r.decided_at && formatDate(r.decided_at)}
                        <div className="text-stone-400">by {r.decided_by_name ?? "—"}</div>
                      </>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {mine && r.status === "pending" && r.request_type !== "new_account" && (
                      <Button
                        variant="ghost"
                        className="text-xs"
                        busy={cancel.isPending && cancel.variables === r.id}
                        onClick={() => cancel.mutate(r.id)}
                      >
                        Withdraw
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {cancel.error && <ErrorNote error={cancel.error} />}
      {total > QUEUE_PAGE && (
        <div className="flex items-center justify-end gap-2 text-sm text-stone-600">
          <span className="num">
            Page {page + 1} of {pages}
          </span>
          <button
            aria-label="Previous page"
            disabled={page === 0}
            onClick={() => onPage(page - 1)}
            className="rounded-lg border border-stone-300 bg-white p-1.5 hover:bg-stone-50 disabled:opacity-40"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            aria-label="Next page"
            disabled={page + 1 >= pages}
            onClick={() => onPage(page + 1)}
            className="rounded-lg border border-stone-300 bg-white p-1.5 hover:bg-stone-50 disabled:opacity-40"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}
