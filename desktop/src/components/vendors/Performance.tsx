import { useState } from "react";
import { Input } from "../form";
import { Pager } from "../Pager";
import { QueryState } from "../ui";
import { useVendorPerformance } from "../../lib/collections";
import { formatInt, formatPeso, monthRange, todayIso } from "../../lib/format";
import type { LocationRow } from "../../lib/setup";
import { OUTLETS_PAGE } from "../../lib/vendors";

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—");

/** A month per vendor or kiosk: reporting, selling, damage and money, not sales volume alone. */
export function Performance({ outlets }: { outlets: LocationRow[] }) {
  const [month, setMonthRaw] = useState(todayIso().slice(0, 7));
  const [page, setPage] = useState(0);
  const { from, to } = monthRange(month);
  const perf = useVendorPerformance(from, to);
  const byId = new Map(outlets.map((o) => [o.id, o]));
  const rows = (perf.data ?? []).filter((r) => byId.has(r.location_id));
  const shown = rows.slice(page * OUTLETS_PAGE, page * OUTLETS_PAGE + OUTLETS_PAGE);
  const setMonth = (m: string) => {
    setMonthRaw(m);
    setPage(0);
  };

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-xs text-stone-500">Sell-through = sold ÷ (opening + received) on reported days. Expected = accounted sales less approved deductions. Collected = money received ÷ expected.</p>
        <Input aria-label="Month" type="month" max={todayIso().slice(0, 7)} className="w-auto!" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </header>
      <QueryState query={perf} isEmpty={() => rows.length === 0} empty="No vendor or kiosk activity this month.">
        {() => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2 text-left">From</th>
                  <th className="px-3 py-2 text-right">Reports</th>
                  <th className="px-3 py-2 text-right">Sold</th>
                  <th className="px-3 py-2 text-right">Sell-through</th>
                  <th className="px-3 py-2 text-right">Damaged</th>
                  <th className="px-3 py-2 text-right">Accounted</th>
                  <th className="px-3 py-2 text-right">Deductions</th>
                  <th className="px-3 py-2 text-right">Expected</th>
                  <th className="px-3 py-2 text-right">Collected</th>
                  <th className="px-4 py-2 text-right">Concerns</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {shown.map((r) => {
                  const o = byId.get(r.location_id)!;
                  const missed = r.days_out - r.reports;
                  const expected = Number(r.accounted) - Number(r.deductions);
                  const owed = expected - Number(r.collected);
                  return (
                    <tr key={r.location_id}>
                      <td className="px-4 py-2">
                        {o.kind === "vendor" ? (o.vendor_name ?? o.name) : o.name}
                        <span className="block text-xs text-stone-500">{o.branch_name}</span>
                      </td>
                      <td className={`num px-3 py-2 text-right ${missed > 0 ? "text-red-700" : ""}`}>
                        {r.reports} of {r.days_out} days
                      </td>
                      <td className="num px-3 py-2 text-right">{formatInt(r.sold)}</td>
                      <td className="num px-3 py-2 text-right">{pct(r.sold, r.available)}</td>
                      <td className="num px-3 py-2 text-right">{pct(r.damaged, r.available)}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.accounted))}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.deductions))}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(expected)}</td>
                      <td className="num px-3 py-2 text-right">
                        {pct(Number(r.collected), expected)}
                        {owed > 0.005 && <span className="block text-xs text-red-700">{formatPeso(owed)} owed</span>}
                      </td>
                      <td className="num px-4 py-2 text-right">{r.concerns}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager page={page} total={rows.length} size={OUTLETS_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}
