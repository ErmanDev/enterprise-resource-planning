import { useState } from "react";
import { useAuth } from "../../lib/auth";
import type { Column } from "../../lib/export";
import { ExportButton } from "../ExportButton";
import { Input } from "../form";
import { Pager } from "../Pager";
import { QueryState } from "../ui";
import { formatDate, formatInt, formatPeso, monthRange, todayIso } from "../../lib/format";
import { useSupplierPerformance, type SupplierPerformanceRow, type SupplierRow } from "../../lib/suppliers";
import { PAGE_SIZE } from "../../lib/paging";

const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");

/** A month per supplier: how much came, how much broke, what a good egg cost. */
export function SupplierPerformance({ suppliers }: { suppliers: SupplierRow[] }) {
  const seesCost = useAuth().canGlobally("costing.view");
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [page, setPage] = useState(0);
  const { from, to } = monthRange(month);
  const perf = useSupplierPerformance(from, to);
  const name = new Map(suppliers.map((s) => [s.id, s.name]));
  const rows = [...(perf.data ?? [])].sort((a, b) => b.accepted - a.accepted);
  const columns: Column<SupplierPerformanceRow>[] = [
    ["Supplier", (r) => name.get(r.supplier_id)],
    ["Deliveries", (r) => r.deliveries],
    ["Delivered", (r) => r.delivered],
    ["Broken", (r) => r.broken],
    ["Good eggs", (r) => r.accepted],
    ["Last delivery", (r) => r.last_received_on],
    ...(seesCost
      ? ([
          ["Paid", (r) => (r.cost === null ? null : Number(r.cost))],
          ["Deliveries without a cost", (r) => r.unpriced],
        ] as Column<SupplierPerformanceRow>[])
      : []),
  ];
  const shown = rows.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-xs text-stone-500">Broken = broken on arrival ÷ delivered.{seesCost && " Cost per good egg = what was paid ÷ good eggs."} Recovery per supplier: Production → Recovery.</p>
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
        <ExportButton name={`Suppliers ${month}`} rows={rows} columns={columns} />
      </header>
      <QueryState query={perf} isEmpty={() => rows.length === 0} empty="No deliveries this month.">
        {() => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2 text-left">Supplier</th>
                  <th className="px-3 py-2 text-right">Deliveries</th>
                  <th className="px-3 py-2 text-right">Delivered</th>
                  <th className="px-3 py-2 text-right">Broken</th>
                  <th className="px-3 py-2 text-right">Good eggs</th>
                  {seesCost && (
                    <>
                      <th className="px-3 py-2 text-right">Paid</th>
                      <th className="px-3 py-2 text-right">Per good egg</th>
                    </>
                  )}
                  <th className="px-4 py-2 text-right">Last delivery</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {shown.map((r) => {
                  const broken = r.delivered ? r.broken / r.delivered : 0;
                  return (
                    <tr key={r.supplier_id}>
                      <td className="px-4 py-2">{name.get(r.supplier_id) ?? "—"}</td>
                      <td className="num px-3 py-2 text-right">{formatInt(r.deliveries)}</td>
                      <td className="num px-3 py-2 text-right">{formatInt(r.delivered)}</td>
                      <td className={`num px-3 py-2 text-right ${broken > 0.03 ? "text-red-700" : ""}`}>
                        {formatInt(r.broken)} <span className="text-xs">({pct(r.broken, r.delivered)})</span>
                      </td>
                      <td className="num px-3 py-2 text-right">{formatInt(r.accepted)}</td>
                      {seesCost && (
                        <>
                          <td className="num px-3 py-2 text-right">
                            {r.cost === null ? "—" : formatPeso(Number(r.cost))}
                            {r.unpriced ? <span className="block text-xs text-amber-700">{r.unpriced} without a cost</span> : null}
                          </td>
                          <td className="num px-3 py-2 text-right">{r.accepted && r.cost !== null && !r.unpriced ? formatPeso(Number(r.cost) / r.accepted) : "—"}</td>
                        </>
                      )}
                      <td className="px-4 py-2 text-right">{formatDate(r.last_received_on)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager page={page} total={rows.length} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}
