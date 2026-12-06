import { useState } from "react";
import { Input } from "../form";
import { QueryState } from "../ui";
import { useBranchPerformance } from "../../lib/branch";
import { formatInt, formatPeso, monthRange, todayIso } from "../../lib/format";

const signedPeso = (n: number) => (n === 0 ? "₱0.00" : n < 0 ? `${formatPeso(-n)} short` : `${formatPeso(n)} over`);
const signedInt = (n: number) => (n === 0 ? "0" : n < 0 ? `${formatInt(-n)} missing` : `${formatInt(n)} extra`);

/** Branches side by side for a month. One row per branch, so no paging. */
export function BranchPerformance() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { from, to } = monthRange(month);
  const q = useBranchPerformance(from, to);
  const today = todayIso();
  const days = Math.round((Date.parse(to < today ? to : today) - Date.parse(from)) / 86_400_000) + 1;

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-xs text-stone-500">
          Counter sales are store and kiosk POS, net of returns. Vendor and kiosk sales are what the daily reports account for. Missing = found short at a
          physical count.
        </p>
        <Input aria-label="Month" type="month" max={today.slice(0, 7)} className="w-auto!" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </header>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No branch activity this month.">
        {(rows) => (
          <table className="w-full text-sm">
            <thead className="text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="px-4 py-2 text-left">Branch</th>
                <th className="px-3 py-2 text-right">Counter sales</th>
                <th className="px-3 py-2 text-right">Vendor & kiosk sales</th>
                <th className="px-3 py-2 text-right">Total</th>
                <th className="px-3 py-2 text-right">Damaged</th>
                <th className="px-3 py-2 text-right">At counts</th>
                <th className="px-3 py-2 text-right">Cash at closing</th>
                <th className="px-4 py-2 text-right">Days closed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {[...rows]
                .sort((a, b) => Number(b.counter_sales) + Number(b.outlet_sales) - Number(a.counter_sales) - Number(a.outlet_sales))
                .map((r) => (
                  <tr key={r.branch_id}>
                    <td className="px-4 py-2">{r.branch_name}</td>
                    <td className="num px-3 py-2 text-right">{formatPeso(Number(r.counter_sales))}</td>
                    <td className="num px-3 py-2 text-right">{formatPeso(Number(r.outlet_sales))}</td>
                    <td className="num px-3 py-2 text-right font-medium">{formatPeso(Number(r.counter_sales) + Number(r.outlet_sales))}</td>
                    <td className={`num px-3 py-2 text-right ${r.damaged ? "text-red-700" : ""}`}>{formatInt(r.damaged)}</td>
                    <td className={`num px-3 py-2 text-right ${r.count_diff < 0 ? "text-red-700" : ""}`}>{signedInt(r.count_diff)}</td>
                    <td className={`num px-3 py-2 text-right ${Number(r.cash_diff) < 0 ? "text-red-700" : ""}`}>{signedPeso(Number(r.cash_diff))}</td>
                    <td className="num px-4 py-2 text-right">
                      {formatInt(r.days_closed)} <span className="text-xs text-stone-500">of {formatInt(days)}</span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </QueryState>
    </section>
  );
}
