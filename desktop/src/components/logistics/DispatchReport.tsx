import { useState } from "react";
import type { Column } from "../../lib/export";
import { formatInt } from "../../lib/format";
import { allDispatchLog, categoryLabel, DISPATCH_LOG_PAGE, useDispatchLog, useDispatchTotals, type DispatchCategory, type DispatchLogRow } from "../../lib/logistics";
import { ExportButton } from "../ExportButton";
import { Select } from "../form";
import { Pager } from "../Pager";
import { usePeriod } from "../Period";
import { Badge, QueryState } from "../ui";

const when = (iso: string) => new Date(iso).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });
const categories = Object.keys(categoryLabel) as DispatchCategory[];

type LineRow = { d: DispatchLogRow; l: DispatchLogRow["lines"][number] };
const columns: Column<LineRow>[] = [
  ["Reference", ({ d }) => d.ref_no],
  ["Date and time", ({ d }) => when(d.at)],
  ["Category", ({ d }) => categoryLabel[d.category]],
  ["From", ({ d }) => d.from_name],
  ["Destination", ({ d }) => d.receiver],
  ["Released by", ({ d }) => d.released_by],
  ["Received by", ({ d }) => d.received_by],
  ["Status", ({ d }) => (d.status === "received" ? "Received" : "On the road")],
  ["Product", ({ l }) => l.product_name],
  ["Quantity", ({ l }) => l.qty],
  ["Left at the source after this dispatch", ({ l }) => l.left_after],
];

/** Everything that left the warehouse, production and cooking areas, by category, and what is left. */
export function DispatchReport() {
  const [page, setPage] = useState(0);
  const [category, setCategory] = useState<DispatchCategory | "">("");
  const { period, picker } = usePeriod("day", () => setPage(0));
  const totals = useDispatchTotals(period.from, period.to);
  const log = useDispatchLog(period.from, period.to, category, page);

  return (
    <>
      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
          <p className="flex-1 text-xs text-stone-500">Stock is taken off only when a dispatch is confirmed. Left now = warehouse, production and cooking areas together.</p>
          {picker}
        </header>
        <QueryState query={totals} isEmpty={(d) => d.length === 0} empty="Nothing in stock and nothing dispatched.">
          {(rows) => (
            <table className="w-full text-sm">
              <thead className="text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2 text-left">Dispatched, {period.label}</th>
                  {categories.map((c) => (
                    <th key={c} className="px-3 py-2 text-right">
                      {categoryLabel[c]}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-4 py-2 text-right">Left now</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <tr key={r.product_id}>
                    <td className="px-4 py-2">{r.product_name}</td>
                    {categories.map((c) => (
                      <td key={c} className={`num px-3 py-2 text-right ${r[c] ? "" : "text-stone-400"}`}>
                        {formatInt(r[c])}
                      </td>
                    ))}
                    <td className="num px-3 py-2 text-right font-medium">{formatInt(r.total)}</td>
                    <td className="num px-4 py-2 text-right font-medium">{formatInt(r.on_hand)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </QueryState>
      </section>
      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
          <h2 className="flex-1 text-sm font-semibold">Each dispatch</h2>
          <Select
            aria-label="Category"
            className="w-auto!"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value as DispatchCategory | "");
              setPage(0);
            }}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {categoryLabel[c]}
              </option>
            ))}
          </Select>
          <ExportButton
            name={`Dispatches ${period.stamp}`}
            rows={async () => (await allDispatchLog(period.from, period.to, category)).flatMap((d) => d.lines.map((l) => ({ d, l })))}
            columns={columns}
          />
        </header>
        <QueryState query={log} isEmpty={(d) => d.rows.length === 0} empty="Nothing was dispatched.">
          {({ rows, total }) => (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2">Dispatch</th>
                    <th className="px-3 py-2">To</th>
                    <th className="px-3 py-2">Released by</th>
                    <th className="px-3 py-2">Received by</th>
                    <th className="px-4 py-2">Goods</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((d) => (
                    <tr key={d.id} className="align-top">
                      <td className="px-4 py-2">
                        {when(d.at)}
                        <span className="block text-xs text-stone-500">
                          {d.ref_no} · from {d.from_name}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {d.receiver}
                        <span className="block text-xs text-stone-500">{categoryLabel[d.category]}</span>
                      </td>
                      <td className="px-3 py-2">{d.released_by}</td>
                      <td className="px-3 py-2">{d.status === "received" ? (d.received_by ?? "Not named") : <Badge tone="amber">On the road</Badge>}</td>
                      <td className="px-4 py-2">
                        {d.lines.map((l) => (
                          <span key={l.product_id} className="block">
                            <span className="num font-medium">{formatInt(l.qty)}</span> {l.product_name.toLowerCase()}
                            {l.left_after !== null && <span className="text-xs text-stone-500"> ({formatInt(l.left_after)} left at the source)</span>}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager page={page} total={total} size={DISPATCH_LOG_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
            </div>
          )}
        </QueryState>
      </section>
    </>
  );
}
