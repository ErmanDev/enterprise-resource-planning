import { Wallet } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Input } from "../components/form";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import {
  COLLECTIONS_PAGE,
  statusLabel,
  useCollections,
  useCollectionTotals,
  useRecordCollection,
  type CollectionRow,
  type CollectionView,
} from "../lib/collections";
import { formatDate, formatPeso, todayIso } from "../lib/format";

const statusTone = { unpaid: "red", short: "amber", settled: "green", over: "blue" } as const;

const tabs = [
  { key: "day", label: "By day" },
  { key: "outstanding", label: "Outstanding" },
];

/** Expected collections (each daily report's accounted sales) against the money actually received. */
export default function Collections() {
  const [tab, setTab] = useTab(tabs);
  const [day, setDay] = useState(todayIso());

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Wallet className="size-6 text-stone-500" /> Collections
          </h1>
          <p className="text-sm text-stone-500">What each vendor and kiosk should hand over, and what has actually been received.</p>
        </div>
        {tab === "day" && <Input aria-label="Day" type="date" max={todayIso()} className="w-auto!" value={day} onChange={(e) => setDay(e.target.value)} />}
      </header>

      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {tab === "day" && <DayTotals day={day} />}
      {/* Keyed so the list goes back to page 1 when the day or tab changes. */}
      {tab === "day" ? (
        <CollectionList key={`day-${day}`} view={{ mode: "day", day }} empty="No reports for this day." />
      ) : (
        <CollectionList key="outstanding" view={{ mode: "outstanding" }} empty="Nothing outstanding. Every report is settled." />
      )}
    </div>
  );
}

function DayTotals({ day }: { day: string }) {
  const totals = useCollectionTotals(day);
  if (!totals.data) return null;
  const t = totals.data;
  return (
    <div className="grid grid-cols-3 gap-3">
      {[
        { label: "Expected", value: t.expected, tone: "text-stone-900" },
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

function CollectionList({ view, empty }: { view: CollectionView; empty: string }) {
  const [page, setPage] = useState(0);
  const list = useCollections(view, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={empty}>
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">From</th>
                  <th className="px-3 py-2 text-right">Expected</th>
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
            <Pager page={page} total={total} size={COLLECTIONS_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

function CollectionLine({ row: r }: { row: CollectionRow }) {
  const { canFor } = useAuth();
  const record = useRecordCollection();
  const [open, setOpen] = useState(false);
  const [cash, setCash] = useState("");
  const [gcash, setGcash] = useState("");
  const [note, setNote] = useState("");
  const balance = Number(r.balance);

  function start() {
    record.reset();
    setCash(balance > 0 ? String(balance) : "");
    setGcash("");
    setNote("");
    setOpen(true);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await record.mutateAsync({ reportId: r.report_id, cash: Number(cash || 0), gcash: Number(gcash || 0), note: blankToNull(note) });
    setOpen(false);
  }

  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        {r.location_kind === "vendor" ? r.reported_by : r.location_name}
        <span className="block text-xs text-stone-500">
          {r.branch_name} · {formatDate(r.report_date)} · {r.report_ref}
        </span>
      </td>
      <td className="num px-3 py-2 text-right font-medium">
        {formatPeso(Number(r.expected))}
        <span className="block text-xs font-normal text-stone-500">they said {formatPeso(Number(r.declared))}</span>
      </td>
      <td className="px-3 py-2">
        {open ? (
          <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="flex flex-wrap items-center gap-2">
            <Input aria-label={`Cash from ${r.reported_by}`} type="number" min={0} step="0.01" placeholder="Cash" className="w-28!" value={cash} onChange={(e) => setCash(e.target.value)} />
            <Input aria-label={`GCash from ${r.reported_by}`} type="number" min={0} step="0.01" placeholder="GCash" className="w-28!" value={gcash} onChange={(e) => setGcash(e.target.value)} />
            <Input aria-label="Note" placeholder="Note (optional)" className="w-44!" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button type="submit" variant="primary" busy={record.isPending}>
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            {record.error && <ErrorNote error={record.error} />}
          </form>
        ) : r.payments.length === 0 ? (
          <span className="text-stone-500">Nothing yet</span>
        ) : (
          r.payments.map((p) => (
            <span key={p.ref_no} className="block">
              <span className="num font-medium">{formatPeso(Number(p.cash) + Number(p.gcash))}</span>
              <span className="text-xs text-stone-500">
                {" "}
                {[Number(p.cash) ? `${formatPeso(Number(p.cash))} cash` : null, Number(p.gcash) ? `${formatPeso(Number(p.gcash))} GCash` : null].filter(Boolean).join(" + ")}
                {" · "}
                {formatDate(p.received_on)}
                {p.received_by ? ` · ${p.received_by}` : ""}
              </span>
            </span>
          ))
        )}
      </td>
      <td className="px-3 py-2 text-right">
        <Badge tone={statusTone[r.status]}>{statusLabel[r.status]}</Badge>
        {Math.abs(balance) >= 0.005 && <span className={`num block font-medium ${balance > 0 ? "text-red-700" : "text-stone-700"}`}>{formatPeso(Math.abs(balance))}</span>}
      </td>
      <td className="px-4 py-2 text-right">
        {!open && canFor("remittance.record", r.branch_id) && (
          <Button variant="ghost" className="text-xs" aria-label={`Record money from ${r.reported_by}`} onClick={start}>
            Record money
          </Button>
        )}
      </td>
    </tr>
  );
}
