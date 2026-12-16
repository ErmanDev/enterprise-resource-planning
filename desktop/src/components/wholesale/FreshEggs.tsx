import { useState, type ReactNode } from "react";
import { useAuth } from "../../lib/auth";
import type { Column } from "../../lib/export";
import { formatDate, formatInt, formatPeso } from "../../lib/format";
import { useFreshEggCustomers, useFreshEggSummary, type FreshEggCustomerRow } from "../../lib/wholesale";
import { ExportButton } from "../ExportButton";
import { Pager } from "../Pager";
import { usePeriod } from "../Period";
import { QueryState } from "../ui";
import { PAGE_SIZE } from "../../lib/paging";

const columns: Column<FreshEggCustomerRow>[] = [
  ["Customer", (r) => r.customer_name],
  ["Orders", (r) => r.orders],
  ["Fresh eggs", (r) => r.eggs],
  ["Sales", (r) => Number(r.sales)],
  ["Last delivery", (r) => r.last_on],
];

/** Fresh eggs sold as eggs, apart from the ones that went into incubators. */
export function FreshEggs() {
  const seesCost = useAuth().canGlobally("costing.view");
  const [page, setPage] = useState(0);
  const { period, picker } = usePeriod("month", () => setPage(0));
  const summary = useFreshEggSummary(period.from, period.to);
  const customers = useFreshEggCustomers(period.from, period.to);

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-xs text-stone-500">Fresh egg wholesale only. Eggs loaded into incubators are counted apart.</p>
        {picker}
        <ExportButton name={`Fresh egg sales ${period.stamp}`} rows={customers.data ?? []} columns={columns} />
      </header>
      <QueryState query={summary} isEmpty={(d) => d === null} empty="No fresh egg figures to show.">
        {(s) =>
          s && (
            <dl className="grid grid-cols-5 gap-3 border-b border-stone-100 p-4 text-sm">
              <Figure label="Received from suppliers">{formatInt(s.received)}</Figure>
              <Figure label="Loaded into incubators">{formatInt(s.incubated)}</Figure>
              <Figure label="Sold as fresh eggs">{formatInt(s.sold)}</Figure>
              <Figure label="Fresh egg sales">{formatPeso(Number(s.sales))}</Figure>
              <Figure label="On hand now">{formatInt(s.on_hand)}</Figure>
              {seesCost && (
                <>
                  <Figure label="Average cost per egg">{s.unit_cost === null ? "Not known" : formatPeso(Number(s.unit_cost))}</Figure>
                  <Figure label="Cost of the eggs sold">{s.sold === 0 ? formatPeso(0) : s.sold_cost === null ? "Not known" : formatPeso(Number(s.sold_cost))}</Figure>
                  <Figure label="Sales less egg cost">{s.sold === 0 ? formatPeso(0) : s.sold_cost === null ? "Not known" : formatPeso(Number(s.sales) - Number(s.sold_cost))}</Figure>
                </>
              )}
            </dl>
          )
        }
      </QueryState>
      <QueryState query={customers} isEmpty={(d) => d.length === 0} empty={`No fresh eggs sold wholesale, ${period.label}.`}>
        {(rows) => (
          <>
            <table className="w-full text-sm">
              <thead className="text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2 text-left">Customer</th>
                  <th className="px-3 py-2 text-right">Orders</th>
                  <th className="px-3 py-2 text-right">Fresh eggs</th>
                  <th className="px-3 py-2 text-right">Sales</th>
                  <th className="px-4 py-2 text-right">Last delivery</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE).map((r) => (
                  <tr key={r.customer_id}>
                    <td className="px-4 py-2">{r.customer_name}</td>
                    <td className="num px-3 py-2 text-right">{formatInt(r.orders)}</td>
                    <td className="num px-3 py-2 text-right">{formatInt(r.eggs)}</td>
                    <td className="num px-3 py-2 text-right font-medium">{formatPeso(Number(r.sales))}</td>
                    <td className="px-4 py-2 text-right">{formatDate(r.last_on)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} total={rows.length} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </>
        )}
      </QueryState>
    </section>
  );
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="num text-lg font-semibold">{children}</dd>
    </div>
  );
}
