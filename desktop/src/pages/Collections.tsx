import { Wallet } from "lucide-react";
import { useState, type FormEvent } from "react";
import { BranchRemittances } from "../components/collections/BranchRemittances";
import { Deductions } from "../components/collections/Deductions";
import { FromDrivers } from "../components/collections/FromDrivers";
import { Statement } from "../components/collections/Statement";
import { ExportButton } from "../components/ExportButton";
import { blankToNull, Button, Input, Select } from "../components/form";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { Voidable } from "../components/Voidable";
import { useAuth } from "../lib/auth";
import {
  settlementLabel,
  statusLabel,
  statusTone,
  allCollections,
  useCollections,
  useCollectionTotals,
  useRecordCollection,
  useSettle,
  type CollectionRow,
  type CollectionView,
  type SettlementKind,
} from "../lib/collections";
import type { Column } from "../lib/export";
import { formatDate, formatPeso, todayIso } from "../lib/format";
import { PAGE_SIZE } from "../lib/paging";

const tabs = [
  { key: "day", label: "By day" },
  { key: "outstanding", label: "Not settled" },
  { key: "deductions", label: "Deductions" },
  { key: "branches", label: "Branches" },
  { key: "drivers", label: "From drivers" },
  { key: "statements", label: "Statements" },
];

/** Final expected remittance (accounted sales less approved deductions) against the money actually received. */
export default function Collections() {
  const [tab, setTab] = useTab(tabs);
  const [day, setDay] = useState(todayIso());

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3 print:hidden">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Wallet className="size-6 text-stone-500" /> Collections
          </h1>
          <p className="text-sm text-stone-500">What each vendor, kiosk and branch should hand over, and what has actually been received.</p>
        </div>
        {tab === "day" && <Input aria-label="Day" type="date" max={todayIso()} className="w-auto!" value={day} onChange={(e) => setDay(e.target.value)} />}
      </header>

      <div className="print:hidden">
        <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      </div>
      {tab === "day" && <DayTotals day={day} />}
      {/* Keyed so the list goes back to page 1 when the day or tab changes. */}
      {tab === "day" && <CollectionList key={`day-${day}`} view={{ mode: "day", day }} empty="No reports for this day." />}
      {tab === "outstanding" && <CollectionList key="outstanding" view={{ mode: "outstanding" }} empty="Every report is settled." />}
      {tab === "deductions" && <Deductions />}
      {tab === "branches" && <BranchRemittances />}
      {tab === "drivers" && <FromDrivers />}
      {tab === "statements" && <Statement />}
    </div>
  );
}

function DayTotals({ day }: { day: string }) {
  const totals = useCollectionTotals(day);
  if (!totals.data) return null;
  const t = totals.data;
  return (
    <div className="grid grid-cols-5 gap-3">
      {[
        { label: "Total sales", value: t.sales, tone: "text-stone-900" },
        { label: "Approved deductions", value: t.deductions, tone: "text-stone-900" },
        { label: "Final expected remittance", value: t.expected, tone: "text-stone-900" },
        { label: "Collected", value: t.collected, tone: "text-stone-900" },
        { label: t.outstanding < 0 ? "Over" : "Outstanding", value: Math.abs(t.outstanding), tone: t.outstanding > 0.005 ? "text-red-700" : "text-emerald-700" },
      ].map((x) => (
        <div key={x.label} className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm">
          <p className="text-xs text-stone-500">{x.label}</p>
          <p className={`num text-xl font-semibold ${x.tone}`}>{formatPeso(x.value)}</p>
        </div>
      ))}
    </div>
  );
}

const columns: Column<CollectionRow>[] = [
  ["Date", (r) => r.report_date],
  ["Report", (r) => r.report_ref],
  ["Vendor or kiosk", (r) => (r.location_kind === "vendor" ? r.reported_by : r.location_name)],
  ["Branch", (r) => r.branch_name],
  ["Balut sales", (r) => Number(r.sales_split?.balut ?? 0)],
  ["Penoy sales", (r) => Number(r.sales_split?.penoy ?? 0)],
  ["Other sales", (r) => Number(r.sales_split?.other ?? 0)],
  ["Total sales", (r) => Number(r.sales)],
  ["Salary deductions", (r) => Number(r.salary_deductions)],
  ["Other deductions", (r) => Number(r.other_deductions)],
  ["Total deductions", (r) => Number(r.salary_deductions) + Number(r.other_deductions)],
  ["Deductions still waiting", (r) => Number(r.pending_deductions)],
  ["Final expected remittance", (r) => Number(r.expected)],
  ["Actual remittance", (r) => Number(r.collected)],
  ["Balance", (r) => Number(r.balance)],
  ["Status", (r) => statusLabel[r.status]],
];

function CollectionList({ view, empty }: { view: CollectionView; empty: string }) {
  const [page, setPage] = useState(0);
  const list = useCollections(view, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-xs text-stone-500">Final expected = balut and penoy sales, less approved salary and other deductions.</p>
        <ExportButton name={view.mode === "day" ? `Remittances ${view.day}` : "Remittances not settled"} rows={() => allCollections(view)} columns={columns} />
      </header>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={empty}>
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">From</th>
                  <th className="px-3 py-2 text-right">Sales</th>
                  <th className="px-3 py-2 text-right">Deductions</th>
                  <th className="px-3 py-2 text-right">Final expected</th>
                  <th className="px-3 py-2">Received</th>
                  <th className="px-3 py-2 text-right">Balance</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <CollectionLine key={r.report_id} row={r} />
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

function CollectionLine({ row: r }: { row: CollectionRow }) {
  const { canFor } = useAuth();
  const record = useRecordCollection();
  const settle = useSettle();
  const [open, setOpen] = useState<"money" | "settle" | null>(null);
  const [cash, setCash] = useState("");
  const [gcash, setGcash] = useState("");
  const [note, setNote] = useState("");
  const [kind, setKind] = useState<SettlementKind>("deduction");
  const [amount, setAmount] = useState("");
  const balance = Number(r.balance);
  const deducted = Number(r.salary_deductions) + Number(r.other_deductions);
  const split = (Object.entries(r.sales_split ?? {}) as [string, number][]).map(([k, v]) => [k, Number(v)] as const).filter(([, v]) => v !== 0);
  const kinds: SettlementKind[] = balance > 0 ? ["deduction", "write_off"] : ["refund", "kept"];

  function start() {
    record.reset();
    setCash(balance > 0 ? String(balance) : "");
    setGcash("");
    setNote("");
    setOpen("money");
  }

  function startSettle() {
    settle.reset();
    setKind(kinds[0]);
    setAmount(String(Math.abs(balance)));
    setNote("");
    setOpen("settle");
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await record.mutateAsync({ reportId: r.report_id, cash: Number(cash || 0), gcash: Number(gcash || 0), note: blankToNull(note) });
    setOpen(null);
  }

  async function onSettle(e: FormEvent) {
    e.preventDefault();
    await settle.mutateAsync({ reportId: r.report_id, kind, amount: Number(amount || 0), reason: note });
    setOpen(null);
  }

  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        {r.location_kind === "vendor" ? r.reported_by : r.location_name}
        <span className="block text-xs text-stone-500">
          {r.branch_name} · {formatDate(r.report_date)} · {r.report_ref}
        </span>
        {r.review_pending && <Badge tone="amber">Damage to check</Badge>}
      </td>
      <td className="num px-3 py-2 text-right">
        {formatPeso(Number(r.sales))}
        {split.map(([label, v]) => (
          <span key={label} className="block whitespace-nowrap text-xs text-stone-500">
            {label} {formatPeso(v)}
          </span>
        ))}
      </td>
      <td className="num px-3 py-2 text-right">
        {deducted ? formatPeso(deducted) : <span className="text-stone-500">None</span>}
        {Number(r.salary_deductions) > 0 && <span className="block text-xs text-stone-500">salaries {formatPeso(Number(r.salary_deductions))}</span>}
        {Number(r.other_deductions) > 0 && <span className="block text-xs text-stone-500">others {formatPeso(Number(r.other_deductions))}</span>}
        {Number(r.pending_deductions) > 0 && <span className="block text-xs text-amber-700">{formatPeso(Number(r.pending_deductions))} waiting</span>}
      </td>
      <td className="num px-3 py-2 text-right font-medium">
        {formatPeso(Number(r.expected))}
        <span className="block whitespace-nowrap text-xs font-normal text-stone-500">they said {formatPeso(Number(r.declared))}</span>
      </td>
      <td className="px-3 py-2">
        {open === "settle" ? (
          <form onSubmit={(e) => void onSettle(e).catch(() => undefined)} className="flex flex-wrap items-center gap-2">
            <Select aria-label={`How to settle for ${r.reported_by}`} className="w-auto!" value={kind} onChange={(e) => setKind(e.target.value as SettlementKind)}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {settlementLabel[k]}
                </option>
              ))}
            </Select>
            <Input aria-label={`Amount to settle for ${r.reported_by}`} type="number" min={0.01} step="0.01" className="w-28!" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Input aria-label="Reason" required placeholder="Why (required)" className="w-56!" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button type="submit" variant="primary" busy={settle.isPending}>
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            {settle.error && <ErrorNote error={settle.error} />}
          </form>
        ) : open === "money" ? (
          <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="flex flex-wrap items-center gap-2">
            <Input aria-label={`Cash from ${r.reported_by}`} type="number" min={0} step="0.01" placeholder="Cash" className="w-28!" value={cash} onChange={(e) => setCash(e.target.value)} />
            <Input aria-label={`GCash from ${r.reported_by}`} type="number" min={0} step="0.01" placeholder="GCash" className="w-28!" value={gcash} onChange={(e) => setGcash(e.target.value)} />
            <Input aria-label="Note" placeholder="Note (optional)" className="w-44!" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button type="submit" variant="primary" busy={record.isPending}>
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(null)}>
              Cancel
            </Button>
            {record.error && <ErrorNote error={record.error} />}
          </form>
        ) : (
          <>
            {r.payments.length === 0 && r.settlements.length === 0 && <span className="text-stone-500">Nothing yet</span>}
            {r.payments.map((p) => (
            <Voidable key={p.ref_no} kind="collection" payment={p} canVoid={r.settlements.length === 0 && canFor("remittance.settle", r.branch_id)}>
              <span className="num font-medium">{formatPeso(Number(p.cash) + Number(p.gcash))}</span>
              <span className="text-xs text-stone-500">
                {" "}
                {[Number(p.cash) ? `${formatPeso(Number(p.cash))} cash` : null, Number(p.gcash) ? `${formatPeso(Number(p.gcash))} GCash` : null].filter(Boolean).join(" + ")}
                {" · "}
                {formatDate(p.received_on)}
                {p.received_by ? ` · ${p.received_by}` : ""}
              </span>
            </Voidable>
            ))}
            {r.settlements.map((s) => (
              <span key={s.ref_no} className="block text-xs">
                <span className="font-medium text-stone-700">
                  {settlementLabel[s.kind]} {formatPeso(Number(s.amount))}
                </span>
                <span className="text-stone-500">
                  {" · "}
                  {s.reason} · {formatDate(s.settled_on)}
                  {s.settled_by ? ` · ${s.settled_by}` : ""}
                </span>
              </span>
            ))}
          </>
        )}
      </td>
      <td className="px-3 py-2 text-right">
        <Badge tone={statusTone[r.status]}>{statusLabel[r.status]}</Badge>
        {Math.abs(balance) >= 0.005 && <span className={`num block font-medium ${balance > 0 ? "text-red-700" : "text-stone-700"}`}>{formatPeso(Math.abs(balance))}</span>}
      </td>
      <td className="whitespace-nowrap px-4 py-2 text-right">
        {!open && canFor("remittance.record", r.branch_id) && (
          <Button variant="ghost" className="text-xs" aria-label={`Record money from ${r.reported_by}`} onClick={start}>
            Record money
          </Button>
        )}
        {!open && Math.abs(balance) >= 0.005 && canFor("remittance.settle", r.branch_id) && (
          <Button variant="ghost" className="text-xs" aria-label={`Settle for ${r.reported_by}`} onClick={startSettle}>
            Settle
          </Button>
        )}
      </td>
    </tr>
  );
}
