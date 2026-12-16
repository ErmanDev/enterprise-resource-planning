import { useState, type FormEvent } from "react";
import {
  allDeductions,
  deductionCategory,
  deductionLabel,
  deductionTone,
  useDecideDeduction,
  useDeductions,
  type DeductionRow,
  type DeductionView,
} from "../../lib/collections";
import { openFile } from "../../lib/expenses";
import type { Column } from "../../lib/export";
import { formatDate, formatPeso, monthRange, todayIso } from "../../lib/format";
import { ExportButton } from "../ExportButton";
import { blankToNull, Button, Input, Select } from "../form";
import { Pager } from "../Pager";
import { Badge, ErrorNote, QueryState } from "../ui";
import { PAGE_SIZE } from "../../lib/paging";

const columns: Column<DeductionRow>[] = [
  ["Deduction", (d) => d.ref_no],
  ["Date", (d) => d.deduct_on],
  ["Vendor or kiosk", (d) => d.location_name],
  ["Branch", (d) => d.branch_name],
  ["Category", (d) => deductionCategory[d.category]],
  ["Amount", (d) => Number(d.amount)],
  ["Reason", (d) => d.description],
  ["Status", (d) => deductionLabel[d.status]],
  ["Entered by", (d) => d.entered_by],
  ["Decided by", (d) => d.decided_by],
  ["Decision note", (d) => d.decision_note],
];

/** Salaries and other deductions vendors entered on their phones. Only approved ones lower what they must remit. */
export function Deductions() {
  const [show, setShow] = useState<"pending" | "month">("pending");
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [page, setPage] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const view: DeductionView = show === "pending" ? { mode: "pending" } : { mode: "month", ...monthRange(month) };
  const list = useDeductions(view, page);

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-xs text-stone-500">Only approved deductions lower the final expected remittance.</p>
        <Select
          aria-label="Show"
          className="w-auto!"
          value={show}
          onChange={(e) => {
            setShow(e.target.value as "pending" | "month");
            setPage(0);
          }}
        >
          <option value="pending">Waiting for a decision</option>
          <option value="month">All in a month</option>
        </Select>
        {show === "month" && (
          <Input
            aria-label="Month"
            type="month"
            max={todayIso().slice(0, 7)}
            className="w-auto!"
            value={month}
            onChange={(e) => {
              if (!e.target.value) return;
              setMonth(e.target.value);
              setPage(0);
            }}
          />
        )}
        <ExportButton name={`Deductions ${show === "month" ? month : "waiting"}`} rows={() => allDeductions(view)} columns={columns} />
      </header>
      {error !== null && (
        <div className="px-4 pt-2">
          <ErrorNote error={error} />
        </div>
      )}
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={show === "pending" ? "No deductions are waiting." : "No deductions this month."}>
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">From</th>
                  <th className="px-3 py-2">For</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2">Reason</th>
                  <th className="px-4 py-2">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((d) => (
                  <tr key={d.id} className="align-top">
                    <td className="px-4 py-2">
                      {d.entered_by ?? d.location_name}
                      <span className="block text-xs text-stone-500">
                        {d.location_name} · {d.branch_name} · {d.ref_no}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {deductionCategory[d.category]}
                      <span className="block text-xs text-stone-500">{formatDate(d.deduct_on)}</span>
                    </td>
                    <td className="num px-3 py-2 text-right font-medium">{formatPeso(Number(d.amount))}</td>
                    <td className="max-w-72 px-3 py-2">
                      {d.description}
                      {d.attachment_path && (
                        <button type="button" className="block text-xs font-medium text-brand-700 underline" onClick={() => void openFile("deduction-photos", d.attachment_path!).then(() => setError(null), setError)}>
                          View photo
                        </button>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      {d.can_decide ? (
                        <Decide deduction={d} />
                      ) : (
                        <>
                          <Badge tone={deductionTone[d.status]}>{deductionLabel[d.status]}</Badge>
                          {d.decided_by && <span className="block text-xs text-stone-500">by {d.decided_by}</span>}
                          {d.decision_note && <span className="block text-xs text-stone-500">{d.decision_note}</span>}
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

function Decide({ deduction: d }: { deduction: DeductionRow }) {
  const decide = useDecideDeduction();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");

  function onReject(e: FormEvent) {
    e.preventDefault();
    decide.mutate({ id: d.id, approve: false, note: blankToNull(note) });
  }

  return (
    <>
      {rejecting ? (
        <form onSubmit={onReject} className="flex flex-wrap items-center gap-2">
          <Input aria-label="Reason for rejecting" required placeholder="Why (required)" className="w-52!" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" variant="danger" busy={decide.isPending}>
            Reject
          </Button>
          <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
            Back
          </Button>
        </form>
      ) : (
        <span className="flex gap-2">
          <Button variant="success" aria-label={`Approve ${d.ref_no}`} busy={decide.isPending} onClick={() => decide.mutate({ id: d.id, approve: true, note: null })}>
            Approve
          </Button>
          <Button variant="ghost" aria-label={`Reject ${d.ref_no}`} onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </span>
      )}
      {decide.error && <ErrorNote error={decide.error} />}
    </>
  );
}
