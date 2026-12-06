import { useState } from "react";
import { Input } from "../form";
import { QueryState } from "../ui";
import { formatInt, monthRange, todayIso } from "../../lib/format";
import { pct, useRecovery } from "../../lib/production";

/** A month of harvests per supplier, and the month's cooking losses. One row per supplier, so no paging. */
export function Recovery() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { from, to } = monthRange(month);
  const q = useRecovery(from, to);

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-xs text-stone-500">By harvest date. Recovery = (balut + penoy) ÷ eggs loaded. Rejects = dead at candling, unusable infertile, bad at harvest.</p>
        <Input aria-label="Month" type="month" max={todayIso().slice(0, 7)} className="w-auto!" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </header>
      <QueryState query={q} isEmpty={(d) => d.suppliers.length === 0 && d.cooking.cookings === 0} empty="No harvests or cooking this month.">
        {({ suppliers, cooking }) => {
          const all = suppliers.reduce((t, r) => ({ eggs: t.eggs + r.eggs, good: t.good + r.balut + r.penoy }), { eggs: 0, good: 0 });
          return (
            <>
              <div className="grid grid-cols-3 gap-3 border-b border-stone-100 p-4 text-sm">
                <p>
                  <span className="block text-xs text-stone-500">Recovery, all suppliers</span>
                  <span className="num text-xl font-semibold">{pct(all.good, all.eggs)}</span>
                </p>
                <p>
                  <span className="block text-xs text-stone-500">Cooked ({formatInt(cooking.cookings)} cookings)</span>
                  <span className="num text-xl font-semibold">{formatInt(cooking.cooked_out)}</span>
                  <span className="text-stone-500"> of {formatInt(cooking.raw_in)} raw</span>
                </p>
                <p>
                  <span className="block text-xs text-stone-500">Cooking losses</span>
                  <span className="num text-xl font-semibold">{formatInt(cooking.losses)}</span>
                  <span className="text-stone-500"> ({pct(cooking.losses, cooking.raw_in)})</span>
                </p>
              </div>
              <table className="w-full text-sm">
                <thead className="text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2 text-left">Supplier</th>
                    <th className="px-3 py-2 text-right">Batches</th>
                    <th className="px-3 py-2 text-right">Eggs loaded</th>
                    <th className="px-3 py-2 text-right">Balut</th>
                    <th className="px-3 py-2 text-right">Penoy</th>
                    <th className="px-3 py-2 text-right">Rejects</th>
                    <th className="px-4 py-2 text-right">Recovery</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {[...suppliers]
                    .sort((a, b) => (b.balut + b.penoy) / b.eggs - (a.balut + a.penoy) / a.eggs)
                    .map((r) => (
                      <tr key={r.supplier_id}>
                        <td className="px-4 py-2">{r.supplier_name}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.batches)}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.eggs)}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.balut)}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.penoy)}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.rejects)}</td>
                        <td className="num px-4 py-2 text-right font-medium">{pct(r.balut + r.penoy, r.eggs)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          );
        }}
      </QueryState>
    </section>
  );
}
