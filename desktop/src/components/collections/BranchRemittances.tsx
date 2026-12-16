import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import {
  allBranchRemittances,
  statusLabel,
  statusTone,
  useBranchRemittances,
  useRecordBranchRemittance,
  type BranchRemittanceRow,
} from "../../lib/collections";
import type { Column } from "../../lib/export";
import { formatDate, formatPeso, todayIso } from "../../lib/format";
import { ExportButton } from "../ExportButton";
import { blankToNull, Button, Input, Select } from "../form";
import { Pager } from "../Pager";
import { Badge, ErrorNote, QueryState } from "../ui";
import { Voidable } from "../Voidable";
import { PAGE_SIZE } from "../../lib/paging";

const columns: Column<BranchRemittanceRow>[] = [
  ["Date", (r) => r.report_date],
  ["Report", (r) => r.report_ref],
  ["Store", (r) => r.location_name],
  ["Branch", (r) => r.branch_name],
  ["Closed by", (r) => r.closed_by],
  ["Cash expected", (r) => Number(r.cash_expected)],
  ["GCash expected", (r) => Number(r.gcash_expected)],
  ["Expected remittance", (r) => Number(r.expected)],
  ["Cash counted at closing", (r) => Number(r.cash_counted)],
  ["Actual remittance", (r) => Number(r.received)],
  ["Difference", (r) => Number(r.difference)],
  ["Status", (r) => statusLabel[r.status]],
];

/** Each store's closing report against the money finance actually received from it. */
export function BranchRemittances() {
  const [open, setOpen] = useState(true);
  const [page, setPage] = useState(0);
  const list = useBranchRemittances(open, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-xs text-stone-500">Expected = the counter sales on the store's closing report. Stock and sales details are under Branch operations.</p>
        <Select
          aria-label="Show"
          className="w-auto!"
          value={open ? "open" : "all"}
          onChange={(e) => {
            setOpen(e.target.value === "open");
            setPage(0);
          }}
        >
          <option value="open">Not settled</option>
          <option value="all">All days</option>
        </Select>
        <ExportButton name={`Branch remittances ${todayIso()}`} rows={() => allBranchRemittances(open)} columns={columns} />
      </header>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={open ? "Every closed day is settled." : "No store has closed a day yet."}>
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Store</th>
                  <th className="px-3 py-2 text-right">Expected</th>
                  <th className="px-3 py-2">Received</th>
                  <th className="px-3 py-2 text-right">Balance</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <Line key={r.report_id} row={r} />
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

function Line({ row: r }: { row: BranchRemittanceRow }) {
  const { canGlobally } = useAuth();
  const record = useRecordBranchRemittance();
  const [editing, setEditing] = useState(false);
  const [cash, setCash] = useState("");
  const [gcash, setGcash] = useState("");
  const [note, setNote] = useState("");
  const diff = Number(r.difference);
  const counted = Number(r.cash_counted) - Number(r.cash_expected);

  function start() {
    record.reset();
    const first = r.payments.every((p) => p.voided_at);
    setCash(first ? String(r.cash_expected) : "");
    setGcash(first && Number(r.gcash_expected) ? String(r.gcash_expected) : "");
    setNote("");
    setEditing(true);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await record.mutateAsync({ reportId: r.report_id, cash: Number(cash || 0), gcash: Number(gcash || 0), note: blankToNull(note) });
    setEditing(false);
  }

  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        {r.location_name}
        <span className="block text-xs text-stone-500">
          {formatDate(r.report_date)} · {r.report_ref}
          {r.closed_by && ` · closed by ${r.closed_by}`}
        </span>
      </td>
      <td className="num px-3 py-2 text-right font-medium">
        {formatPeso(Number(r.expected))}
        <span className="block text-xs font-normal text-stone-500">
          {formatPeso(Number(r.cash_expected))} cash · {formatPeso(Number(r.gcash_expected))} GCash
        </span>
        {Math.abs(counted) >= 0.005 && (
          <span className="block text-xs font-normal text-red-700">
            drawer {formatPeso(Math.abs(counted))} {counted < 0 ? "short" : "over"} at closing
          </span>
        )}
      </td>
      <td className="px-3 py-2">
        {editing ? (
          <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={`Money from ${r.location_name}`} className="flex flex-wrap items-center gap-2">
            <Input aria-label="Cash" type="number" min={0} step="0.01" placeholder="Cash" className="w-28!" value={cash} onChange={(e) => setCash(e.target.value)} />
            <Input aria-label="GCash" type="number" min={0} step="0.01" placeholder="GCash" className="w-28!" value={gcash} onChange={(e) => setGcash(e.target.value)} />
            <Input aria-label="Note" placeholder="Note (optional)" className="w-44!" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button type="submit" variant="primary" busy={record.isPending}>
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            {record.error && <ErrorNote error={record.error} />}
          </form>
        ) : r.payments.length === 0 ? (
          <span className="text-stone-500">Nothing yet</span>
        ) : (
          r.payments.map((p) => (
            <Voidable key={p.ref_no} kind="branch_remittance" payment={p} canVoid={canGlobally("remittance.settle")}>
              <span className="num font-medium">{formatPeso(Number(p.cash) + Number(p.gcash))}</span>
              <span className="text-xs text-stone-500">
                {" "}
                {formatDate(p.received_on)}
                {p.received_by && ` · ${p.received_by}`}
                {p.note && ` · ${p.note}`}
              </span>
            </Voidable>
          ))
        )}
      </td>
      <td className="px-3 py-2 text-right">
        <Badge tone={statusTone[r.status]}>{statusLabel[r.status]}</Badge>
        {Math.abs(diff) >= 0.005 && <span className={`num block font-medium ${diff < 0 ? "text-red-700" : "text-stone-700"}`}>{formatPeso(Math.abs(diff))}</span>}
      </td>
      <td className="px-4 py-2 text-right">
        {!editing && canGlobally("remittance.record") && (
          <Button variant="ghost" className="text-xs" aria-label={`Record money from ${r.location_name}, ${r.report_ref}`} onClick={start}>
            Record money
          </Button>
        )}
      </td>
    </tr>
  );
}
