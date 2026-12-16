import { ClipboardList, Lock } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { blankToNull, Button, Field, Input, Select, Textarea } from "../components/form";
import { BranchPerformance } from "../components/branch/Performance";
import { BranchToday } from "../components/branch/Today";
import { Accountability } from "../components/stock/Accountability";
import { ExportButton } from "../components/ExportButton";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { allBranchReports, useBranchReports, useSubmitBranchReport, type BranchReportRow, type BranchStockLine } from "../lib/branch";
import { formatDate, formatInt, formatPeso, todayIso } from "../lib/format";
import { useSalesTotals } from "../lib/sales";
import { useBranches, useLocations } from "../lib/setup";
import { useDaySummary } from "../lib/stock";
import { PAGE_SIZE } from "../lib/paging";

const signed = (n: number) => (n === 0 ? "Balanced" : n < 0 ? `${formatPeso(-n)} short` : `${formatPeso(n)} over`);
const diffClass = (n: number) => (n < 0 ? "text-red-700" : n > 0 ? "text-amber-700" : "text-emerald-700");

const tabs = [
  { key: "reports", label: "Daily reports" },
  { key: "today", label: "Staff & stock" },
  { key: "accountability", label: "Stock accountability" },
  { key: "performance", label: "Performance" },
];

export default function BranchOps() {
  const { canFor } = useAuth();
  const [tab, setTab] = useTab(tabs);
  const branches = (useBranches().data ?? []).filter((b) => b.is_active && (canFor("sales.view", b.id) || canFor("sales.record", b.id)));
  const [picked, setPicked] = useState("");
  const branchId = branches.some((b) => b.id === picked) ? picked : (branches[0]?.id ?? "");

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex items-end gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <ClipboardList className="size-6 text-stone-500" /> Branch operations
          </h1>
          <p className="text-sm text-stone-500">Each store closes its day; see who is at work, what stock each branch holds, and how the branches compare.</p>
        </div>
        {tab === "today" && (
          <Select aria-label="Branch" className="w-48!" value={branchId} onChange={(e) => setPicked(e.target.value)}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}
      </header>
      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {tab === "reports" && <DailyReports />}
      {tab === "today" && (branchId ? <BranchToday branchId={branchId} /> : <p className="text-sm text-stone-500">No branch to show.</p>)}
      {tab === "accountability" && <StoreAccountability />}
      {tab === "performance" && <BranchPerformance />}
    </div>
  );
}

function StoreAccountability() {
  const { canFor } = useAuth();
  const stores = (useLocations().data ?? []).filter((l) => l.kind === "branch_store" && canFor("stock.view", l.branch_id));
  return <Accountability kinds={["branch_store"]} places={stores} />;
}

function DailyReports() {
  const { canFor } = useAuth();
  const stores = (useLocations().data ?? []).filter((l) => l.kind === "branch_store");
  const closable = stores.filter((l) => l.is_active && canFor("sales.record", l.branch_id));
  const [locationId, setLocationId] = useState("");
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<"list" | "close" | BranchReportRow>("list");
  const [saved, setSaved] = useState<string | null>(null);
  const list = useBranchReports(locationId, page);
  const done = (msg: string | null) => {
    setMode("list");
    setSaved(msg);
    if (msg) setPage(0);
  };

  return (
    <>
      {mode === "close" ? (
        <CloseDay stores={closable} onDone={done} />
      ) : mode !== "list" ? (
        <ReportDetail report={mode} onBack={() => setMode("list")} />
      ) : (
        <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
          <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
            <p className="flex-1 text-sm text-emerald-700">{saved}</p>
            <Select
              aria-label="Store"
              className="w-56!"
              value={locationId}
              onChange={(e) => {
                setLocationId(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All stores</option>
              {stores.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
            <ExportButton
              name={`Branch daily reports ${todayIso()}`}
              rows={async () => (await allBranchReports(locationId)).flatMap((r) => (r.stock.length ? r.stock : [null]).map((s) => ({ r, s })))}
              columns={[
                ["Date", ({ r }) => r.report_date],
                ["Report", ({ r }) => r.ref_no],
                ["Store", ({ r }) => r.location_name],
                ["Counter sales", ({ r }) => Number(r.sales_total)],
                ["Refunded", ({ r }) => Number(r.refunded)],
                ["Cash expected", ({ r }) => Number(r.cash_expected)],
                ["Cash counted", ({ r }) => Number(r.cash_counted)],
                ["Difference", ({ r }) => Number(r.cash_diff)],
                ["GCash", ({ r }) => Number(r.gcash)],
                ["Product", ({ s }) => s?.product_name],
                ["Beginning", ({ s }) => s?.start_qty],
                ["Received", ({ s }) => s && s.received + s.moved_in],
                ["Sent out or returned", ({ s }) => s?.moved_out],
                ["Sold", ({ s }) => s?.sold],
                ["Damaged", ({ s }) => s?.damaged],
                ["Count fixes", ({ s }) => s && s.count_fix + s.adjusted],
                ["Ending", ({ s }) => s?.end_qty],
                ["Closed by", ({ r }) => r.closed_by],
                ["Concerns", ({ r }) => r.concerns],
              ]}
            />
            {closable.length > 0 && (
              <Button variant="primary" onClick={() => setMode("close")}>
                <Lock className="size-4" /> Close the day
              </Button>
            )}
          </header>
          <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No daily reports yet.">
            {({ rows, total }) => (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="text-left text-xs text-stone-500">
                    <tr className="border-b border-stone-200">
                      <th className="px-4 py-2">Report</th>
                      <th className="px-3 py-2 text-right">Counter sales</th>
                      <th className="px-3 py-2 text-right">Cash expected</th>
                      <th className="px-3 py-2 text-right">Cash counted</th>
                      <th className="px-3 py-2 text-right">GCash</th>
                      <th className="px-3 py-2">Concerns</th>
                      <th className="px-4 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {rows.map((r) => (
                      <tr key={r.id} className="align-top">
                        <td className="px-4 py-2">
                          {r.location_name}
                          <span className="block text-xs text-stone-500">
                            {formatDate(r.report_date)} · {r.ref_no}
                          </span>
                        </td>
                        <td className="num px-3 py-2 text-right">
                          {formatPeso(Number(r.sales_total))}
                          <span className="block text-xs text-stone-500">
                            {formatInt(r.sales)} sales{Number(r.refunded) > 0 && ` · ${formatPeso(Number(r.refunded))} refunded`}
                          </span>
                        </td>
                        <td className="num px-3 py-2 text-right">{formatPeso(Number(r.cash_expected))}</td>
                        <td className="num px-3 py-2 text-right">
                          {formatPeso(Number(r.cash_counted))}
                          <span className={`block text-xs ${diffClass(Number(r.cash_diff))}`}>{signed(Number(r.cash_diff))}</span>
                        </td>
                        <td className="num px-3 py-2 text-right">{formatPeso(Number(r.gcash))}</td>
                        <td className="max-w-64 px-3 py-2 text-stone-600">
                          <span className="line-clamp-2">{r.concerns ?? "—"}</span>
                        </td>
                        <td className="px-4 py-2 text-right">
                          <Button variant="ghost" aria-label={`View ${r.ref_no}`} onClick={() => setMode(r)}>
                            View
                          </Button>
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
      )}
    </>
  );
}

function StockTable({ lines }: { lines: BranchStockLine[] }) {
  if (lines.length === 0) return <p className="text-sm text-stone-500">No stock at this store that day.</p>;
  return (
    <table className="w-full text-sm">
      <thead className="text-xs text-stone-500">
        <tr className="border-b border-stone-200">
          <th className="py-2 text-left">Product</th>
          <th className="px-3 py-2 text-right">Opening</th>
          <th className="px-3 py-2 text-right">In</th>
          <th className="px-3 py-2 text-right">Out</th>
          <th className="px-3 py-2 text-right">Sold</th>
          <th className="px-3 py-2 text-right">Damaged</th>
          <th className="px-3 py-2 text-right">Count fixes</th>
          <th className="py-2 text-right">Ending</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-stone-100">
        {lines.map((l) => (
          <tr key={l.product_name}>
            <td className="py-1.5">{l.product_name}</td>
            <td className="num px-3 py-1.5 text-right">{formatInt(l.start_qty)}</td>
            <td className="num px-3 py-1.5 text-right">{formatInt(l.received + l.moved_in)}</td>
            <td className="num px-3 py-1.5 text-right">{formatInt(l.moved_out)}</td>
            <td className="num px-3 py-1.5 text-right">{formatInt(l.sold)}</td>
            <td className={`num px-3 py-1.5 text-right ${l.damaged ? "text-red-700" : ""}`}>{formatInt(l.damaged)}</td>
            <td className="num px-3 py-1.5 text-right">{formatInt(l.count_fix + l.adjusted)}</td>
            <td className="num py-1.5 text-right font-medium">{formatInt(l.end_qty)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ReportDetail({ report: r, onBack }: { report: BranchReportRow; onBack: () => void }) {
  return (
    <section className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <h2 className="font-semibold">
            {r.location_name} · {formatDate(r.report_date)}
          </h2>
          <p className="text-sm text-stone-500">
            {r.ref_no} · closed by {r.closed_by ?? "—"}
          </p>
        </div>
        <Button variant="ghost" onClick={onBack}>
          Back to reports
        </Button>
      </div>
      <div className="grid grid-cols-4 gap-3 text-sm">
        <Figure label={`Counter sales (${formatInt(r.sales)})`} value={formatPeso(Number(r.sales_total))} />
        <Figure label="Refunded" value={formatPeso(Number(r.refunded))} />
        <Figure label="Cash expected · GCash" value={`${formatPeso(Number(r.cash_expected))} · ${formatPeso(Number(r.gcash))}`} />
        <Figure label="Cash counted" value={formatPeso(Number(r.cash_counted))} note={<span className={diffClass(Number(r.cash_diff))}>{signed(Number(r.cash_diff))}</span>} />
      </div>
      <StockTable lines={r.stock} />
      {r.concerns && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <span className="font-medium">Concerns: </span>
          {r.concerns}
        </p>
      )}
    </section>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <p className="rounded-lg border border-stone-100 p-3">
      <span className="block text-xs text-stone-500">{label}</span>
      <span className="num font-semibold">{value}</span>
      {note && <span className="block text-xs">{note}</span>}
    </p>
  );
}

function CloseDay({ stores, onDone }: { stores: { id: string; name: string }[]; onDone: (msg: string | null) => void }) {
  const submit = useSubmitBranchReport();
  const [locationId, setLocationId] = useState(stores[0]?.id ?? "");
  const [day, setDay] = useState(todayIso());
  const [cash, setCash] = useState("");
  const [concerns, setConcerns] = useState("");
  const totals = useSalesTotals(day, locationId);
  const stock = useDaySummary(locationId, day);
  const expected = totals.data?.cash ?? 0;
  const diff = Number(cash || 0) - expected;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const r = await submit.mutateAsync({ locationId, day, cashCounted: Number(cash), concerns: blankToNull(concerns) });
    const store = stores.find((s) => s.id === locationId)?.name;
    onDone(r ? `${r.ref_no}: ${store} closed for ${formatDate(day)}.` : `${store} closed for ${formatDate(day)}, saved on this computer. It sends when you're back online.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Close the day" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Close the day</h2>
      <div className="grid grid-cols-4 gap-3">
        <Field label="Store" required>
          <Select required value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {stores.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Day" required>
          <Input
            type="date"
            required
            max={todayIso()}
            min={new Date(Date.parse(todayIso()) - 7 * 86_400_000).toISOString().slice(0, 10)}
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </Field>
        <Field label="Cash counted" required>
          <Input type="number" required min={0} step="0.01" placeholder="₱" value={cash} onChange={(e) => setCash(e.target.value)} />
        </Field>
        <div className="text-sm">
          <span className="block text-xs text-stone-500">Cash expected (sales − cash refunds)</span>
          <span className="num font-semibold">{formatPeso(expected)}</span>
          {cash !== "" && <span className={`block text-xs ${diffClass(diff)}`}>{signed(diff)}</span>}
        </div>
      </div>
      <p className="text-sm text-stone-600">
        Counter sales: <span className="num font-medium">{formatInt(totals.data?.count ?? 0)}</span>, {formatPeso(totals.data?.total ?? 0)} · GCash{" "}
        {formatPeso(totals.data?.gcash ?? 0)}
        {(totals.data?.refunded ?? 0) > 0 && ` · ${formatPeso(totals.data?.refunded ?? 0)} refunded`}
      </p>
      <QueryState query={stock} isEmpty={() => false} empty={null}>
        {(lines) => <StockTable lines={lines} />}
      </QueryState>
      <Field label="Concerns">
        <Textarea rows={2} placeholder="Anything the office should know: shortages, equipment, customers, staff" value={concerns} onChange={(e) => setConcerns(e.target.value)} />
      </Field>
      {submit.error && <ErrorNote error={submit.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!locationId} busy={submit.isPending}>
          Close the day
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
