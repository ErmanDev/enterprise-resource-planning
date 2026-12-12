import type { ReactNode } from "react";
import { Link } from "react-router";
import { formatInt, formatPeso } from "../../lib/format";
import { categoryLabel, type DispatchCategory } from "../../lib/logistics";
import { kindLabel, useCeoDashboard, type CeoDashboard, type GroupTotals, type PerformanceKind } from "../../lib/performance";
import { usePeriod } from "../Period";
import { Card, QueryState } from "../ui";

const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");
const kinds = Object.keys(kindLabel) as PerformanceKind[];

/** The whole business for a day or a month: production, stock, selling, money and what waits for a decision. */
export default function CeoOverview() {
  const { period, picker } = usePeriod("day");
  const q = useCeoDashboard(period.from, period.to);
  return (
    <section aria-label="Business overview" className="space-y-3">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-lg font-semibold">Business, {period.label}</h2>
        {picker}
        <Link to="/performance" className="text-sm font-medium text-brand-700 underline">
          Monthly performance
        </Link>
      </div>
      <QueryState query={q} isEmpty={(d) => d === null} empty="No figures to show.">
        {(d) => d && <Overview d={d} />}
      </QueryState>
    </section>
  );
}

function Overview({ d }: { d: CeoDashboard }) {
  const groups = kinds.map((k) => [k, d.groups[k]] as const).filter((g): g is readonly [PerformanceKind, GroupTotals] => !!g[1]);
  const sum = (k: "revenue" | "expected" | "actual" | "salary_deductions" | "other_deductions" | "damaged" | "returned") => groups.reduce((s, [, g]) => s + Number(g[k]), 0);
  const p = d.production;
  const waiting = [
    { n: d.waiting.deductions, label: `vendor deductions to approve (${formatPeso(Number(d.waiting.deductions_amount))})`, to: "/collections?tab=deductions" },
    { n: d.waiting.reviews, label: "daily reports with damage or returns to check", to: "/vendors" },
    { n: d.waiting.expenses, label: "expenses to approve", to: "/expenses" },
    { n: d.waiting.unpriced_deliveries, label: "egg deliveries without a cost", to: "/suppliers?tab=deliveries" },
  ];
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Total sales" value={formatPeso(sum("revenue"))} />
        <Tile label="Expected remittance" value={formatPeso(sum("expected"))} note={`${formatPeso(sum("salary_deductions") + sum("other_deductions"))} vendor deductions taken off`} />
        <Tile
          label="Actual remittance"
          value={formatPeso(sum("actual"))}
          note={sum("actual") - sum("expected") < -0.005 ? `${formatPeso(sum("expected") - sum("actual"))} still to come` : "All in"}
          alert={sum("actual") - sum("expected") < -0.005}
        />
        <Tile label="Estimated profit" value={d.profit === null ? "Not known" : formatPeso(Number(d.profit))} note={d.profit === null ? "A product's cost is missing" : "After goods, losses and approved expenses"} alert={Number(d.profit) < 0} />
        <Tile label="First candling recovery" value={pct(p.first_balut, p.first_eggs)} note={`${formatInt(p.first_balut)} balut of ${formatInt(p.first_eggs)} eggs loaded`} />
        <Tile label="Final output" value={`${formatInt(p.balut)} balut`} note={`${formatInt(p.penoy)} penoy · ${formatInt(p.rejects)} damaged · ${formatInt(p.cooked)} cooked`} />
        <Tile label="Egg purchases" value={formatPeso(Number(d.procurement.cost))} note={`${formatInt(d.procurement.eggs)} good eggs${d.procurement.unpriced ? `, ${formatInt(d.procurement.unpriced)} without a cost` : ""}`} />
        <Tile label="In the incubators now" value={formatInt(p.incubating)} note={`${formatInt(p.eggs_loaded)} eggs loaded in this period`} />
      </div>

      <div className="grid gap-3 xl:grid-cols-3">
        <Card title="Selling and remittances" className="xl:col-span-2">
          {groups.length === 0 ? (
            <p className="text-sm text-stone-500">Nothing was sold in this period.</p>
          ) : (
            <Table heads={["", "Received", "Sold", "Damaged", "Returned", "Sales", "Expected", "Actual", "Difference"]}>
              {groups.map(([k, g]) => {
                const diff = Number(g.difference);
                return (
                  <tr key={k}>
                    <td className="py-1.5">
                      <Link to={`/performance?tab=${k}`} className="hover:underline">
                        {kindLabel[k]}
                      </Link>{" "}
                      <span className="text-xs text-stone-500">({formatInt(g.n)})</span>
                    </td>
                    <Num>{k === "wholesale" ? "" : formatInt(g.acquired)}</Num>
                    <Num>{formatInt(g.sold)}</Num>
                    <Num>{formatInt(g.damaged)}</Num>
                    <Num>{formatInt(g.returned)}</Num>
                    <Num>{formatPeso(Number(g.revenue))}</Num>
                    <Num>{formatPeso(Number(g.expected))}</Num>
                    <Num>{formatPeso(Number(g.actual))}</Num>
                    <Num className={diff < -0.005 ? "text-red-700" : ""}>{Math.abs(diff) < 0.005 ? "None" : `${formatPeso(Math.abs(diff))} ${diff < 0 ? "short" : "over"}`}</Num>
                  </tr>
                );
              })}
            </Table>
          )}
        </Card>
        <Card title="Waiting for a decision">
          <ul className="-my-2 divide-y divide-stone-100">
            {waiting.map((w) => (
              <li key={w.label} className="flex items-center gap-3 py-2 text-sm">
                <span className={`num w-8 text-right text-lg font-semibold ${w.n ? "text-brand-700" : "text-stone-400"}`}>{w.n}</span>
                <Link to={w.to} className="hover:underline">
                  {w.label}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Stock now" className="xl:col-span-2">
          {d.stock.length === 0 ? (
            <p className="text-sm text-stone-500">No stock anywhere.</p>
          ) : (
            <Table heads={["", "Warehouse & production", "Branches", "Vendors & kiosks", "On the road", "Total"]}>
              {d.stock.map((s) => (
                <tr key={s.product}>
                  <td className="py-1.5">{s.product}</td>
                  <Num>{formatInt(s.central)}</Num>
                  <Num>{formatInt(s.branches)}</Num>
                  <Num>{formatInt(s.vendors)}</Num>
                  <Num>{formatInt(s.transit)}</Num>
                  <Num className="font-medium">{formatInt(s.central + s.branches + s.vendors + s.transit)}</Num>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card
          title="Dispatched"
          action={
            <Link to="/logistics?tab=report" className="text-xs font-medium text-brand-700 underline">
              Dispatch report
            </Link>
          }
        >
          <dl className="space-y-1.5 text-sm">
            {(Object.keys(categoryLabel) as DispatchCategory[]).map((c) => (
              <div key={c} className="flex justify-between">
                <dt>{categoryLabel[c]}</dt>
                <dd className="num font-medium">{formatInt(d.dispatched[c])}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  );
}

function Tile({ label, value, note, alert }: { label: string; value: string; note?: string; alert?: boolean }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm">
      <p className="text-xs font-medium text-stone-500">{label}</p>
      <p className="num text-xl font-semibold">{value}</p>
      {note && <p className={`num text-xs ${alert ? "text-red-700" : "text-stone-500"}`}>{note}</p>}
    </div>
  );
}

function Table({ heads, children }: { heads: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-stone-500">
          <tr className="border-b border-stone-200">
            {heads.map((h, i) => (
              <th key={h} className={i === 0 ? "" : "py-1.5 pl-3 text-right"}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">{children}</tbody>
      </table>
    </div>
  );
}

function Num({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <td className={`num py-1.5 pl-3 text-right ${className}`}>{children}</td>;
}
