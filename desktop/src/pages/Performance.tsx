import { ChartNoAxesColumn } from "lucide-react";
import { useState } from "react";
import { ExportButton } from "../components/ExportButton";
import { PerformanceCharts } from "../components/performance/Charts";
import { Pager } from "../components/Pager";
import { monthBefore, monthName, usePeriod } from "../components/Period";
import { Tabs, useTab } from "../components/Tabs";
import { QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import type { Column } from "../lib/export";
import { formatInt, formatPeso, monthRange } from "../lib/format";
import { kindLabel, usePerformanceReport, type PerformanceKind, type PerformanceReportRow } from "../lib/performance";
import { PAGE_SIZE } from "../lib/paging";

const tabs = (Object.keys(kindLabel) as PerformanceKind[]).map((key) => ({ key, label: kindLabel[key] }));
const n = (v: number | string | null) => (v === null ? null : Number(v));

/** Each branch, vendor, kiosk and wholesale customer over a day or a month, against the month before. */
export default function Performance() {
  const [tab, setTab] = useTab(tabs);
  const [page, setPage] = useState(0);
  const { period, picker } = usePeriod("month", () => setPage(0));
  const seesCost = useAuth().canGlobally("costing.view");
  const kind = tab as PerformanceKind;
  const monthly = period.mode === "month";
  const before = monthBefore(period.from.slice(0, 7));
  const beforeRange = monthRange(before);
  const q = usePerformanceReport(period.from, period.to);
  // The month before, or (for a day) that same month, so a day always has something to compare with.
  const prev = usePerformanceReport(beforeRange.from, beforeRange.to);
  const rows = (q.data ?? []).filter((r) => r.kind === kind);
  const prevById = new Map((prev.data ?? []).filter((r) => r.kind === kind).map((r) => [r.id, r]));
  const wholesale = kind === "wholesale";
  const sum = (list: PerformanceReportRow[], k: "revenue" | "expected" | "actual" | "difference" | "acquired" | "sold" | "damaged" | "returned") => list.reduce((s, r) => s + Number(r[k]), 0);
  const deductions = (r: PerformanceReportRow) => Number(r.salary_deductions) + Number(r.other_deductions);

  const columns: Column<PerformanceReportRow>[] = [
    ["Type", (r) => kindLabel[r.kind]],
    ["Name", (r) => r.name],
    ["Branch", (r) => r.branch_name],
    ["Balut received", (r) => r.balut_in],
    ["Penoy received", (r) => r.penoy_in],
    ["All received", (r) => r.acquired],
    ["Balut sold", (r) => r.balut_sold],
    ["Penoy sold", (r) => r.penoy_sold],
    ["All sold", (r) => r.sold],
    ["Damaged", (r) => r.damaged],
    ["Returned", (r) => r.returned],
    ["Ending inventory", (r) => r.ending],
    ["Sales", (r) => n(r.revenue)],
    ["Salary deductions", (r) => n(r.salary_deductions)],
    ["Other deductions", (r) => n(r.other_deductions)],
    ["Expected remittance", (r) => n(r.expected)],
    ["Actual remittance", (r) => n(r.actual)],
    ["Difference", (r) => n(r.difference)],
    ["Days reported or orders", (r) => r.days],
    ...(monthly ? ([[`Sales, ${monthName(before)}`, (r) => n(prevById.get(r.id)?.revenue ?? 0)]] as Column<PerformanceReportRow>[]) : []),
    ...(seesCost ? ([["Sales less cost of goods", (r) => n(r.margin)]] as Column<PerformanceReportRow>[]) : []),
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <ChartNoAxesColumn className="size-6 text-stone-500" /> Performance
          </h1>
          <p className="text-sm text-stone-500">What each branch, vendor and wholesale customer took, sold and paid.</p>
        </div>
        {picker}
        <ExportButton name={`Performance ${kindLabel[kind]} ${period.stamp}`} rows={rows} columns={columns} />
      </header>
      <Tabs
        tabs={tabs}
        tab={tab}
        onTab={(t) => {
          setTab(t);
          setPage(0);
        }}
      />
      {q.data && rows.length > 0 && (
        <PerformanceCharts
          kind={kind}
          rows={rows}
          prevById={monthly && prev.data && !prev.isPlaceholderData ? prevById : null}
          periodLabel={period.label}
          prevMonth={before}
          stale={q.isPlaceholderData}
        />
      )}
      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <QueryState query={q} isEmpty={() => rows.length === 0} empty={`Nothing to show for ${period.label}.`}>
          {() => (
            <>
              <dl className="grid grid-cols-4 gap-3 border-b border-stone-100 p-4 text-sm">
                <Figure label={`Sales, ${period.label}`} value={formatPeso(sum(rows, "revenue"))}>
                  {monthly && prev.data && <Change now={sum(rows, "revenue")} then={[...prevById.values()].reduce((s, r) => s + Number(r.revenue), 0)} month={before} />}
                </Figure>
                <Figure label={wholesale ? "To be paid" : "Expected remittance"} value={formatPeso(sum(rows, "expected"))} />
                <Figure label={wholesale ? "Paid" : "Actual remittance"} value={formatPeso(sum(rows, "actual"))} />
                <Figure label="Pieces sold" value={formatInt(sum(rows, "sold"))}>
                  <span className="text-stone-500">
                    {formatInt(sum(rows, "damaged"))} damaged · {formatInt(sum(rows, "returned"))} returned
                  </span>
                </Figure>
              </dl>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1040px] text-sm">
                  <thead className="text-xs text-stone-500">
                    <tr className="border-b border-stone-200">
                      <th className="px-4 py-2 text-left">{wholesale ? "Customer" : kind === "branch" ? "Store" : "Vendor or kiosk"}</th>
                      {!wholesale && <th className="px-3 py-2 text-right">Received</th>}
                      <th className="px-3 py-2 text-right">{wholesale ? "Bought" : "Sold"}</th>
                      {!wholesale && (
                        <>
                          <th className="px-3 py-2 text-right">Damaged / returned</th>
                          <th className="px-3 py-2 text-right">Ending</th>
                        </>
                      )}
                      <th className="px-3 py-2 text-right">Sales</th>
                      {kind === "vendor" && <th className="px-3 py-2 text-right">Deductions</th>}
                      <th className="px-3 py-2 text-right">Expected</th>
                      <th className="px-3 py-2 text-right">Actual</th>
                      <th className="px-3 py-2 text-right">Difference</th>
                      {seesCost && <th className="px-4 py-2 text-right">Sales less cost</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {rows.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE).map((r) => {
                      const diff = Number(r.difference);
                      return (
                        <tr key={r.id} className="align-top">
                          <td className="px-4 py-2">
                            {r.name}
                            <span className="block text-xs text-stone-500">
                              {r.branch_name && `${r.branch_name} · `}
                              {r.days} {wholesale ? (r.days === 1 ? "order" : "orders") : r.days === 1 ? "day reported" : "days reported"}
                            </span>
                          </td>
                          {!wholesale && <Pieces all={r.acquired} balut={r.balut_in} penoy={r.penoy_in} />}
                          <Pieces all={r.sold} balut={r.balut_sold} penoy={r.penoy_sold} />
                          {!wholesale && (
                            <>
                              <td className={`num px-3 py-2 text-right ${r.damaged ? "text-red-700" : ""}`}>
                                {formatInt(r.damaged)} / {formatInt(r.returned)}
                              </td>
                              <td className="num px-3 py-2 text-right">{r.ending === null ? "—" : formatInt(r.ending)}</td>
                            </>
                          )}
                          <td className="num px-3 py-2 text-right font-medium">
                            {formatPeso(Number(r.revenue))}
                            {monthly && prev.data && (
                              <span className="block text-xs font-normal">
                                <Change now={Number(r.revenue)} then={Number(prevById.get(r.id)?.revenue ?? 0)} month={before} short />
                              </span>
                            )}
                          </td>
                          {kind === "vendor" && <td className="num px-3 py-2 text-right">{formatPeso(deductions(r))}</td>}
                          <td className="num px-3 py-2 text-right">{formatPeso(Number(r.expected))}</td>
                          <td className="num px-3 py-2 text-right">{formatPeso(Number(r.actual))}</td>
                          <td className={`num px-3 py-2 text-right font-medium ${diff < -0.005 ? "text-red-700" : ""}`}>
                            {r.days === 0 ? "—" : Math.abs(diff) < 0.005 ? "Settled" : `${formatPeso(Math.abs(diff))} ${diff < 0 ? (wholesale ? "owed" : "short") : "over"}`}
                          </td>
                          {seesCost && <td className="num px-4 py-2 text-right">{r.margin === null ? "Not known" : formatPeso(Number(r.margin))}</td>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <Pager page={page} total={rows.length} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
              </div>
            </>
          )}
        </QueryState>
      </section>
    </div>
  );
}

function Pieces({ all, balut, penoy }: { all: number; balut: number; penoy: number }) {
  return (
    <td className="num px-3 py-2 text-right">
      {formatInt(all)}
      <span className="block whitespace-nowrap text-xs text-stone-500">
        {formatInt(balut)} balut · {formatInt(penoy)} penoy
      </span>
    </td>
  );
}

function Change({ now, then, month, short }: { now: number; then: number; month: string; short?: boolean }) {
  const tail = short ? "" : ` from ${monthName(month)}`;
  if (then <= 0) return <span className="text-stone-500">{now > 0 ? "New" : "No sales"}{short ? "" : `, nothing in ${monthName(month)}`}</span>;
  const change = Math.round((now / then - 1) * 100);
  if (change === 0) return <span className="text-stone-500">Same{tail}</span>;
  return (
    <span className={change > 0 ? "text-emerald-700" : "text-red-700"}>
      {change > 0 ? "Up" : "Down"} {formatInt(Math.abs(change))}%{tail}
    </span>
  );
}

function Figure({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="num text-xl font-semibold">{value}</dd>
      {children && <dd className="num text-xs">{children}</dd>}
    </div>
  );
}
