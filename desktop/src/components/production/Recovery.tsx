import { useState } from "react";
import type { Column } from "../../lib/export";
import { formatDate, formatInt, monthRange, todayIso } from "../../lib/format";
import { pct, recoveryByLabel, useRecovery, type RecoveryBy, type RecoveryRow } from "../../lib/production";
import { ExportButton } from "../ExportButton";
import { Input, Select } from "../form";
import { Pager } from "../Pager";
import { QueryState } from "../ui";
import { PAGE_SIZE } from "../../lib/paging";

const rate = (part: number, whole: number) => (whole ? Number(((part / whole) * 100).toFixed(1)) : null);

/** Recovery of the batches loaded in a month, by supplier, loading date or the person who candled. */
export function Recovery() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [by, setBy] = useState<RecoveryBy>("supplier");
  const [page, setPage] = useState(0);
  const { from, to } = monthRange(month);
  const q = useRecovery(from, to, by);
  const columns: Column<RecoveryRow>[] = [
    [recoveryByLabel[by], (r) => r.label],
    ["Batches", (r) => r.batches],
    ["Eggs loaded", (r) => r.eggs],
    ["First candling: eggs", (r) => r.first_eggs],
    ["First candling: balut", (r) => r.first_balut],
    ["First candling: penoy", (r) => r.first_penoy],
    ["First candling: damaged", (r) => r.first_rejected],
    ["First recovery %", (r) => rate(r.first_balut, r.first_eggs)],
    ["Finished batches: eggs loaded", (r) => r.final_eggs],
    ["Final balut", (r) => r.final_balut],
    ["Total penoy", (r) => r.penoy],
    ["Total damaged", (r) => r.rejected],
    ["Final balut recovery %", (r) => rate(r.final_balut, r.final_eggs)],
  ];

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-xs text-stone-500">Batches loaded this month. Recovery = balut ÷ eggs loaded. Final figures count finished batches only.</p>
        <Select
          aria-label="Compare by"
          className="w-auto!"
          value={by}
          onChange={(e) => {
            setBy(e.target.value as RecoveryBy);
            setPage(0);
          }}
        >
          {(Object.keys(recoveryByLabel) as RecoveryBy[]).map((k) => (
            <option key={k} value={k}>
              {recoveryByLabel[k]}
            </option>
          ))}
        </Select>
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
        <ExportButton name={`Recovery by ${by} ${month}`} rows={q.data?.rows ?? []} columns={columns} />
      </header>
      <QueryState query={q} isEmpty={(d) => d.rows.length === 0 && d.cooking.cookings === 0} empty="No batches or cooking this month.">
        {({ rows, cooking }) => {
          const sum = (k: keyof Omit<RecoveryRow, "label">) => rows.reduce((t, r) => t + r[k], 0);
          const sorted = by === "date" ? rows : [...rows].sort((a, b) => b.first_balut / (b.first_eggs || 1) - a.first_balut / (a.first_eggs || 1));
          return (
            <>
              <dl className="grid grid-cols-4 gap-3 border-b border-stone-100 p-4 text-sm">
                <Figure
                  label="First candling recovery"
                  value={pct(sum("first_balut"), sum("first_eggs"))}
                  note={`${formatInt(sum("first_balut"))} balut of ${formatInt(sum("first_eggs"))} eggs`}
                />
                <Figure
                  label="Final balut recovery"
                  value={pct(sum("final_balut"), sum("final_eggs"))}
                  note={`${formatInt(sum("final_balut"))} balut of ${formatInt(sum("final_eggs"))} eggs`}
                />
                <Figure label="Cooked balut" value={formatInt(cooking.cooked_out)} note={`from ${formatInt(cooking.raw_in)} raw, ${formatInt(cooking.cookings)} ${cooking.cookings === 1 ? "cooking" : "cookings"}`} />
                <Figure label="Cooking losses" value={formatInt(cooking.losses)} note={pct(cooking.losses, cooking.raw_in)} />
              </dl>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[960px] text-sm">
                  <thead className="text-xs text-stone-500">
                    <tr>
                      <th colSpan={3} />
                      <th colSpan={4} className="border-l border-stone-100 px-3 pt-2 text-center font-medium">
                        First candling
                      </th>
                      <th colSpan={4} className="border-l border-stone-100 px-3 pt-2 text-center font-medium">
                        After final candling
                      </th>
                    </tr>
                    <tr className="border-b border-stone-200">
                      <th className="px-4 py-2 text-left">{recoveryByLabel[by]}</th>
                      <th className="px-3 py-2 text-right">Batches</th>
                      <th className="px-3 py-2 text-right">Eggs loaded</th>
                      <th className="border-l border-stone-100 px-3 py-2 text-right">Balut</th>
                      <th className="px-3 py-2 text-right">Penoy</th>
                      <th className="px-3 py-2 text-right">Damaged</th>
                      <th className="px-3 py-2 text-right">Recovery</th>
                      <th className="border-l border-stone-100 px-3 py-2 text-right">Balut</th>
                      <th className="px-3 py-2 text-right">Penoy</th>
                      <th className="px-3 py-2 text-right">Damaged</th>
                      <th className="px-4 py-2 text-right">Recovery</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {sorted.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE).map((r) => (
                      <tr key={r.label}>
                        <td className="px-4 py-2">{by === "date" ? formatDate(r.label) : r.label}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.batches)}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.eggs)}</td>
                        <td className="num border-l border-stone-100 px-3 py-2 text-right">{formatInt(r.first_balut)}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.first_penoy)}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.first_rejected)}</td>
                        <td className="num px-3 py-2 text-right font-medium">{pct(r.first_balut, r.first_eggs)}</td>
                        <td className="num border-l border-stone-100 px-3 py-2 text-right">{formatInt(r.final_balut)}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.penoy)}</td>
                        <td className="num px-3 py-2 text-right">{formatInt(r.rejected)}</td>
                        <td className="num px-4 py-2 text-right font-medium">{pct(r.final_balut, r.final_eggs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pager page={page} total={rows.length} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
              </div>
            </>
          );
        }}
      </QueryState>
    </section>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div>
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="num text-xl font-semibold">{value}</dd>
      <dd className="num text-xs text-stone-500">{note}</dd>
    </div>
  );
}
