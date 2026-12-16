import { Calculator } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { Pricing } from "../components/costs/Pricing";
import { ExportButton } from "../components/ExportButton";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, Empty, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import {
  channelLabel,
  rateLabel,
  useBatchCosts,
  useBranchProfit,
  useProductProfit,
  useCostRates,
  useSetCostRate,
  useUnitCosts,
  useWholesaleProfit,
  type CostRateRow,
  type ProductProfitRow,
  type RateCode,
} from "../lib/costing";
import { formatDate, formatInt, formatPeso, monthRange, todayIso } from "../lib/format";
import { PAGE_SIZE } from "../lib/paging";

const peso4 = (n: number) => `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;

const num = (n: number | null) => (n === null ? null : Number(n));

/** The server refuses the figures anyway; this says why instead of showing empty lists. */
export default function Costs() {
  const { canGlobally } = useAuth();
  if (canGlobally("costing.view")) return <CostTabs />;
  return (
    <div className="mx-auto max-w-6xl p-6">
      <Empty>Costs and profit are only for the CEO and people the CEO allows.</Empty>
    </div>
  );
}

/** What a piece of raw balut, penoy or egg really costs, and what wholesale earns. */
function CostTabs() {
  const { canGlobally } = useAuth();
  const tabs = [
    { key: "batches", label: "Product cost" },
    ...(canGlobally("profit.view")
      ? [
          { key: "pricing", label: "Pricing" },
          { key: "branches", label: "Profit by branch" },
          { key: "products", label: "Profit by product" },
        ]
      : []),
    ...(canGlobally("wholesale.view") ? [{ key: "wholesale", label: "Wholesale profit" }] : []),
    { key: "rates", label: "Cost rates" },
  ];
  const [tab, setTab] = useTab(tabs);
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Calculator className="size-6 text-stone-500" /> Costs & profit
        </h1>
        <p className="text-sm text-stone-500">
          What each product really costs (losses included), and what each branch, product and channel earns.
        </p>
      </header>
      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {tab === "batches" && <Batches />}
      {tab === "pricing" && <Pricing />}
      {tab === "branches" && <BranchProfit />}
      {tab === "products" && <ProductProfit />}
      {tab === "wholesale" && <WholesaleProfit />}
      {tab === "rates" && <Rates />}
    </div>
  );
}

function Batches() {
  const [page, setPage] = useState(0);
  const units = useUnitCosts(todayIso()).data ?? [];
  const list = useBatchCosts(page);
  return (
    <>
      <div className="grid grid-cols-4 gap-3">
        {units.map((u) => (
          <div key={u.product_id} className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm">
            <p className="text-xs text-stone-500">{u.product_name}, per piece</p>
            {u.unit_cost != null ? (
              <p className="num text-xl font-semibold">{peso4(Number(u.unit_cost))}</p>
            ) : (
              <p className="text-sm text-stone-500">Not known yet: no harvest in the last 60 days</p>
            )}
            <p className="text-xs text-stone-500">
              {u.category === "fresh_egg"
                ? "Average paid, last 30 days"
                : u.category === "cooked_balut"
                  ? "Raw cost with cooking losses + cooking rate"
                  : "Batches harvested in the last 60 days"}
            </p>
          </div>
        ))}
      </div>
      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No batches loaded yet.">
          {({ rows, total }) => (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2">Batch</th>
                    <th className="px-3 py-2 text-right">Eggs</th>
                    <th className="px-3 py-2 text-right">Egg cost</th>
                    <th className="px-3 py-2 text-right">Incubation</th>
                    <th className="px-3 py-2 text-right">Overhead</th>
                    <th className="px-3 py-2 text-right">Total</th>
                    <th className="px-3 py-2">Good output</th>
                    <th className="px-3 py-2 text-right">Per good piece</th>
                    <th className="px-4 py-2 text-right">Cost of losses</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((b) => (
                    <tr key={b.batch_id} className="align-top">
                      <td className="px-4 py-2">
                        {b.ref_no}
                        <span className="block text-xs text-stone-500">
                          {b.supplier_name} · {formatDate(b.loaded_on)}
                        </span>
                      </td>
                      <td className="num px-3 py-2 text-right">{formatInt(b.eggs)}</td>
                      <td className="num px-3 py-2 text-right">
                        {b.egg_cost != null ? formatPeso(Number(b.egg_cost)) : "No price"}
                        {b.egg_unit_cost != null && <span className="block text-xs text-stone-500">{peso4(Number(b.egg_unit_cost))} each</span>}
                      </td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(b.incubation_cost))}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(b.overhead_cost))}</td>
                      <td className="num px-3 py-2 text-right font-medium">{b.total_cost != null ? formatPeso(Number(b.total_cost)) : ""}</td>
                      <td className="px-3 py-2">
                        {b.harvested_on ? (
                          <>
                            {formatInt(b.good ?? 0)} of {formatInt(b.eggs)}
                            <span className="block text-xs text-stone-500">
                              {formatInt(b.balut ?? 0)} balut, {formatInt(b.penoy ?? 0)} penoy
                            </span>
                          </>
                        ) : (
                          <Badge tone="blue">In the incubator</Badge>
                        )}
                      </td>
                      <td className="num px-3 py-2 text-right font-medium">{b.cost_per_good != null ? peso4(Number(b.cost_per_good)) : ""}</td>
                      <td className="num px-4 py-2 text-right">{b.loss_cost != null ? formatPeso(Number(b.loss_cost)) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
            </div>
          )}
        </QueryState>
      </section>
    </>
  );
}

function WholesaleProfit() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { from, to } = monthRange(month);
  const q = useWholesaleProfit(from, to);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-stone-500">Orders delivered in the month. Profit = sales + delivery fees − cost of the goods − our delivery cost.</p>
        <Input aria-label="Month" type="month" max={todayIso().slice(0, 7)} className="w-auto!" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        <ExportButton
          name={`Wholesale profit ${month}`}
          rows={q.data ?? []}
          columns={[
            ["Customer", (r) => r.customer_name],
            ["Orders", (r) => r.orders],
            ["Units", (r) => r.units],
            ["Sales", (r) => Number(r.sales)],
            ["Delivery fees", (r) => Number(r.fees)],
            ["Cost of goods", (r) => num(r.goods_cost)],
            ["Our delivery cost", (r) => Number(r.delivery_cost)],
            ["Profit", (r) => num(r.profit)],
          ]}
        />
      </header>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No wholesale orders delivered this month.">
        {(rows) => {
          const sum = (k: "sales" | "fees" | "delivery_cost") => rows.reduce((s, r) => s + Number(r[k]), 0);
          const known = rows.every((r) => r.profit != null);
          const goods = rows.reduce((s, r) => s + Number(r.goods_cost ?? 0), 0);
          const profit = rows.reduce((s, r) => s + Number(r.profit ?? 0), 0);
          return (
            <>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2">Customer</th>
                    <th className="px-3 py-2 text-right">Units</th>
                    <th className="px-3 py-2 text-right">Sales</th>
                    <th className="px-3 py-2 text-right">Delivery fees</th>
                    <th className="px-3 py-2 text-right">Cost of goods</th>
                    <th className="px-3 py-2 text-right">Our delivery cost</th>
                    <th className="px-3 py-2 text-right">Profit</th>
                    <th className="px-4 py-2 text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((r) => (
                    <tr key={r.customer_id}>
                      <td className="px-4 py-2">
                        {r.customer_name}
                        <span className="block text-xs text-stone-500">
                          {r.orders} {r.orders === 1 ? "order" : "orders"}
                        </span>
                      </td>
                      <td className="num px-3 py-2 text-right">{formatInt(r.units)}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.sales))}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.fees))}</td>
                      <td className="num px-3 py-2 text-right">{r.goods_cost != null ? formatPeso(Number(r.goods_cost)) : "Not known"}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.delivery_cost))}</td>
                      <td className={`num px-3 py-2 text-right font-medium ${r.profit != null && Number(r.profit) < 0 ? "text-red-700" : ""}`}>
                        {r.profit != null ? formatPeso(Number(r.profit)) : "Not known"}
                      </td>
                      <td className="num px-4 py-2 text-right">
                        {r.profit != null ? `${((Number(r.profit) / (Number(r.sales) + Number(r.fees))) * 100).toFixed(1)}%` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-stone-200 font-medium">
                  <tr>
                    <td className="px-4 py-2">Total</td>
                    <td className="num px-3 py-2 text-right">{formatInt(rows.reduce((s, r) => s + r.units, 0))}</td>
                    <td className="num px-3 py-2 text-right">{formatPeso(sum("sales"))}</td>
                    <td className="num px-3 py-2 text-right">{formatPeso(sum("fees"))}</td>
                    <td className="num px-3 py-2 text-right">{known ? formatPeso(goods) : ""}</td>
                    <td className="num px-3 py-2 text-right">{formatPeso(sum("delivery_cost"))}</td>
                    <td className="num px-3 py-2 text-right">{known ? formatPeso(profit) : ""}</td>
                    <td className="num px-4 py-2 text-right">{known ? `${((profit / (sum("sales") + sum("fees"))) * 100).toFixed(1)}%` : ""}</td>
                  </tr>
                </tfoot>
              </table>
              {!known && (
                <p className="border-t border-stone-100 px-4 py-2 text-sm text-amber-700">
                  Raw balut and penoy can be costed once a batch has been harvested in the 60 days before the delivery.
                </p>
              )}
            </>
          );
        }}
      </QueryState>
    </section>
  );
}

function currentRate(rows: CostRateRow[], code: RateCode) {
  const mine = rows.filter((r) => r.code === code);
  const today = todayIso();
  // Rows come newest first; before the first rate, the first rate applies.
  return { now: mine.find((r) => r.effective_from <= today) ?? mine[mine.length - 1], next: mine.filter((r) => r.scheduled).pop() };
}

function Rates() {
  const { canGlobally } = useAuth();
  const canManage = canGlobally("costing.manage");
  const q = useCostRates();
  const set = useSetCostRate();
  const [code, setCode] = useState<RateCode>("incubation_per_egg");
  const [amount, setAmount] = useState("");
  const [from, setFrom] = useState(todayIso());
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await set.mutateAsync({ code, amount: Number(amount), from, note: blankToNull(note) });
    setSaved(`${rateLabel[code].name} set to ${formatPeso(Number(amount))} ${rateLabel[code].per} from ${formatDate(from)}.`);
    setAmount("");
    setNote("");
  }

  return (
    <QueryState query={q} isEmpty={() => false} empty="">
      {(rows) => (
        <>
          <div className="grid grid-cols-4 gap-3">
            {(Object.keys(rateLabel) as RateCode[]).map((c) => {
              const { now, next } = currentRate(rows, c);
              return (
                <div key={c} className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm">
                  <p className="text-xs text-stone-500">
                    {rateLabel[c].name}, {rateLabel[c].per}
                  </p>
                  <p className="num text-xl font-semibold">{now ? formatPeso(Number(now.amount)) : "Not set"}</p>
                  <p className="text-xs text-stone-500">{rateLabel[c].hint}</p>
                  {next && (
                    <p className="text-xs text-amber-700">
                      {formatPeso(Number(next.amount))} from {formatDate(next.effective_from)}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          {canManage && (
            <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Set a rate" className="space-y-3 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
              <div className="grid grid-cols-4 gap-3">
                <Field label="Rate" required>
                  <Select value={code} onChange={(e) => setCode(e.target.value as RateCode)}>
                    {(Object.keys(rateLabel) as RateCode[]).map((c) => (
                      <option key={c} value={c}>
                        {rateLabel[c].name} ({rateLabel[c].per})
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Amount (₱)" required>
                  <Input type="number" required min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
                </Field>
                <Field label="From" required>
                  <Input type="date" required min={todayIso()} value={from} onChange={(e) => setFrom(e.target.value)} />
                </Field>
                <Field label="Note">
                  <Input placeholder="e.g. New electricity rate" value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
              </div>
              {set.error && <ErrorNote error={set.error} />}
              <div className="flex items-center gap-3">
                <Button type="submit" variant="primary" busy={set.isPending}>
                  Set rate
                </Button>
                <p className="text-sm text-emerald-700">{saved}</p>
              </div>
            </form>
          )}
          {/* Latest changes only: rates change a few times a year. */}
          {rows.length > 0 && (
            <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
              <h2 className="border-b border-stone-100 px-4 py-2 text-sm font-semibold">Latest changes</h2>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2">Rate</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                    <th className="px-3 py-2">From</th>
                    <th className="px-4 py-2">Set by</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.slice(0, 6).map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2">
                        {rateLabel[r.code].name} {r.scheduled && <Badge tone="amber">Scheduled</Badge>}
                        {r.note && <span className="block text-xs text-stone-500">{r.note}</span>}
                      </td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.amount))}</td>
                      <td className="px-3 py-2">{formatDate(r.effective_from)}</td>
                      <td className="px-4 py-2">{r.set_by}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </QueryState>
  );
}

const money = (n: number | null) => (n == null ? "Not known" : formatPeso(Number(n)));
const margin = (profit: number | null, sales: number) => (profit == null || !sales ? "" : `${((Number(profit) / sales) * 100).toFixed(1)}%`);

function MonthPicker({ month, onMonth }: { month: string; onMonth: (m: string) => void }) {
  return <Input aria-label="Month" type="month" max={todayIso().slice(0, 7)} className="w-auto!" value={month} onChange={(e) => e.target.value && onMonth(e.target.value)} />;
}

function BranchProfit() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { from, to } = monthRange(month);
  const q = useBranchProfit(from, to);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-stone-500">Sales − cost of the goods sold − stock lost (damage, count shortfalls) − approved expenses.</p>
        <MonthPicker month={month} onMonth={setMonth} />
        <ExportButton
          name={`Profit by branch ${month}`}
          rows={q.data ?? []}
          columns={[
            ["Branch", (r) => r.name],
            ["Sales", (r) => Number(r.revenue)],
            ["Cost of goods", (r) => num(r.goods_cost)],
            ["Stock lost", (r) => num(r.stock_lost)],
            ["Gross profit", (r) => num(r.gross_profit)],
            ["Expenses", (r) => Number(r.expenses)],
            ["Profit", (r) => num(r.profit)],
          ]}
        />
      </header>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="Nothing this month.">
        {(rows) => {
          const known = rows.every((r) => r.profit != null);
          const sum = (k: "revenue" | "goods_cost" | "stock_lost" | "gross_profit" | "expenses" | "profit") => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
          return (
            <>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2" />
                    <th className="px-3 py-2 text-right">Sales</th>
                    <th className="px-3 py-2 text-right">Cost of goods</th>
                    <th className="px-3 py-2 text-right">Stock lost</th>
                    <th className="px-3 py-2 text-right">Gross profit</th>
                    <th className="px-3 py-2 text-right">Expenses</th>
                    <th className="px-3 py-2 text-right">Profit</th>
                    <th className="px-4 py-2 text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((r) => (
                    <tr key={r.line + (r.branch_id ?? "")}>
                      <td className="px-4 py-2">
                        {r.name}
                        {r.line === "wholesale" && <span className="block text-xs text-stone-500">Expense is our delivery cost</span>}
                        {r.line === "head_office" && <span className="block text-xs text-stone-500">Expenses with no branch</span>}
                      </td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.revenue))}</td>
                      <td className="num px-3 py-2 text-right">{money(r.goods_cost)}</td>
                      <td className="num px-3 py-2 text-right">{money(r.stock_lost)}</td>
                      <td className="num px-3 py-2 text-right">{money(r.gross_profit)}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.expenses))}</td>
                      <td className={`num px-3 py-2 text-right font-medium ${r.profit != null && Number(r.profit) < 0 ? "text-red-700" : ""}`}>{money(r.profit)}</td>
                      <td className="num px-4 py-2 text-right">{margin(r.profit, Number(r.revenue))}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-stone-200 font-medium">
                  <tr>
                    <td className="px-4 py-2">Whole business</td>
                    <td className="num px-3 py-2 text-right">{formatPeso(sum("revenue"))}</td>
                    <td className="num px-3 py-2 text-right">{known ? formatPeso(sum("goods_cost")) : ""}</td>
                    <td className="num px-3 py-2 text-right">{known ? formatPeso(sum("stock_lost")) : ""}</td>
                    <td className="num px-3 py-2 text-right">{known ? formatPeso(sum("gross_profit")) : ""}</td>
                    <td className="num px-3 py-2 text-right">{formatPeso(sum("expenses"))}</td>
                    <td className={`num px-3 py-2 text-right ${known && sum("profit") < 0 ? "text-red-700" : ""}`}>{known ? formatPeso(sum("profit")) : ""}</td>
                    <td className="num px-4 py-2 text-right">{known ? margin(sum("profit"), sum("revenue")) : ""}</td>
                  </tr>
                </tfoot>
              </table>
              {!known && (
                <p className="border-t border-stone-100 px-4 py-2 text-sm text-amber-700">
                  Some products can't be costed yet: they need a batch harvested in the 60 days before the sale.
                </p>
              )}
            </>
          );
        }}
      </QueryState>
    </section>
  );
}

function ProductProfit() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { from, to } = monthRange(month);
  const q = useProductProfit(from, to);
  return (
    <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No sales this month.">
      {(rows) => {
        const part = (ch: (r: ProductProfitRow) => boolean) => {
          const xs = rows.filter(ch);
          const sales = xs.reduce((s, r) => s + Number(r.revenue), 0);
          const known = xs.every((r) => r.gross_profit != null);
          return { sales, gross: known ? xs.reduce((s, r) => s + Number(r.gross_profit), 0) : null, units: xs.reduce((s, r) => s + r.units, 0) };
        };
        const retail = part((r) => r.channel !== "wholesale");
        const wholesale = part((r) => r.channel === "wholesale");
        return (
          <>
            <div className="grid grid-cols-2 gap-3">
              {[
                { label: "Retail (stores, kiosks, vendors)", ...retail },
                { label: "Wholesale", ...wholesale },
              ].map((c) => (
                <div key={c.label} className="flex items-end justify-between rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm">
                  <div>
                    <p className="text-xs text-stone-500">{c.label}</p>
                    <p className="num text-xl font-semibold">{formatPeso(c.sales)}</p>
                    <p className="text-xs text-stone-500">{formatInt(c.units)} units</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-stone-500">Gross profit</p>
                    <p className="num font-semibold">{money(c.gross)}</p>
                    <p className="text-xs text-stone-500">{margin(c.gross, c.sales)}</p>
                  </div>
                </div>
              ))}
            </div>
            <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
              <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
                <p className="flex-1 text-sm text-stone-500">Gross profit = sales − what the goods cost. A damaged return refunds the money but keeps the cost.</p>
                <MonthPicker month={month} onMonth={setMonth} />
                <ExportButton
                  name={`Profit by product ${month}`}
                  rows={rows}
                  columns={[
                    ["Product", (r) => r.product_name],
                    ["Sold through", (r) => channelLabel[r.channel]],
                    ["Units", (r) => r.units],
                    ["Sales", (r) => Number(r.revenue)],
                    ["Cost of goods", (r) => num(r.goods_cost)],
                    ["Gross profit", (r) => num(r.gross_profit)],
                  ]}
                />
              </header>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2">Product</th>
                    <th className="px-3 py-2">Sold through</th>
                    <th className="px-3 py-2 text-right">Units</th>
                    <th className="px-3 py-2 text-right">Sales</th>
                    <th className="px-3 py-2 text-right">Average price</th>
                    <th className="px-3 py-2 text-right">Cost of goods</th>
                    <th className="px-3 py-2 text-right">Gross profit</th>
                    <th className="px-4 py-2 text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((r, i) => (
                    <tr key={r.product_id + r.channel}>
                      <td className="px-4 py-2 font-medium">{rows[i - 1]?.product_id === r.product_id ? "" : r.product_name}</td>
                      <td className="px-3 py-2">{channelLabel[r.channel]}</td>
                      <td className="num px-3 py-2 text-right">{formatInt(r.units)}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.revenue))}</td>
                      <td className="num px-3 py-2 text-right">{r.units ? formatPeso(Number(r.revenue) / r.units) : ""}</td>
                      <td className="num px-3 py-2 text-right">{money(r.goods_cost)}</td>
                      <td className="num px-3 py-2 text-right font-medium">{money(r.gross_profit)}</td>
                      <td className="num px-4 py-2 text-right">{margin(r.gross_profit, Number(r.revenue))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        );
      }}
    </QueryState>
  );
}
