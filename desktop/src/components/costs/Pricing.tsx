import { RotateCcw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useAuth } from "../../lib/auth";
import { usePricingInputs, useSetCostRate, type PricingInputs, type PricingProduct } from "../../lib/costing";
import { formatDate, formatInt, formatPeso, todayIso } from "../../lib/format";
import { estimate, type Assumptions, type Estimate } from "../../lib/pricing";
import { ExportButton } from "../ExportButton";
import { Button, Field, Input } from "../form";
import { monthName } from "../Period";
import { ErrorNote, QueryState } from "../ui";

/** Suggested prices and what they would earn. The CEO can try other figures; nothing changes until a price is set under Products. */
export function Pricing() {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const q = usePricingInputs(month);
  return (
    <>
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm text-stone-600">Estimates from the month's real figures. Change any figure to see what would happen; nothing is saved and no selling price changes.</p>
        <Input aria-label="Month" type="month" max={todayIso().slice(0, 7)} className="w-auto!" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </div>
      <QueryState query={q} isEmpty={(d) => d === null} empty="Only the CEO, or someone the CEO authorises, sees these figures.">
        {(d) => d && <Calculator key={month} month={month} inputs={d} />}
      </QueryState>
    </>
  );
}

type Draft = Record<"eggCost" | "rawAddition" | "cookedAddition" | "recovery" | "cookingLoss" | "expenses" | "produced", string>;
const round = (n: number, digits = 2) => String(Number(n.toFixed(digits)));

const fresh = (d: PricingInputs): Draft => ({
  eggCost: d.egg_cost === null ? "" : round(Number(d.egg_cost)),
  rawAddition: round(Number(d.raw_addition)),
  cookedAddition: round(Number(d.cooked_addition)),
  recovery: d.eggs_per_good === null ? "" : round(100 / Number(d.eggs_per_good), 1),
  cookingLoss: d.raw_per_cooked === null ? "" : round(100 - 100 / Number(d.raw_per_cooked), 1),
  expenses: round(Number(d.expenses)),
  produced: round(Number(d.produced), 0),
});

const kindOf = (p: PricingProduct) => (p.category === "cooked_balut" ? "cooked" : "raw");
const freshPrices = (d: PricingInputs) =>
  Object.fromEntries(d.products.map((p) => [p.product_id, { price: p.retail ?? p.wholesale, pieces: Number(p.units) }])) as Record<string, { price: number | null; pieces: number }>;

function Calculator({ month, inputs }: { month: string; inputs: PricingInputs }) {
  const { canGlobally } = useAuth();
  const setRate = useSetCostRate();
  const [draft, setDraft] = useState(() => fresh(inputs));
  const [sell, setSell] = useState(() => {
    const p = freshPrices(inputs);
    return Object.fromEntries(Object.entries(p).map(([id, v]) => [id, { price: v.price === null ? "" : String(v.price), pieces: String(v.pieces) }]));
  });
  const [saved, setSaved] = useState<string | null>(null);
  const set = (k: keyof Draft, v: string) => setDraft({ ...draft, [k]: v });
  const num = (v: string) => Number(v || 0);
  const recovery = num(draft.recovery);
  const a: Assumptions = {
    eggCost: num(draft.eggCost),
    rawAddition: num(draft.rawAddition),
    cookedAddition: num(draft.cookedAddition),
    eggsPerGood: recovery > 0 ? 100 / recovery : 1,
    rawPerCooked: num(draft.cookingLoss) < 100 ? 100 / (100 - num(draft.cookingLoss)) : 1,
    expenses: num(draft.expenses),
    produced: num(draft.produced),
  };
  const rows = inputs.products.map((p) => ({
    p,
    price: num(sell[p.product_id].price),
    pieces: num(sell[p.product_id].pieces),
    e: estimate(kindOf(p), a, num(sell[p.product_id].price), num(sell[p.product_id].pieces)),
  }));
  const changed = [
    { code: "raw_addition" as const, name: "raw", now: Number(inputs.raw_addition), next: a.rawAddition },
    { code: "cooked_addition" as const, name: "cooked", now: Number(inputs.cooked_addition), next: a.cookedAddition },
  ].filter((r) => r.now !== r.next);

  async function saveAdditions() {
    for (const r of changed) await setRate.mutateAsync({ code: r.code, amount: r.next, from: todayIso(), note: "Set on the pricing page" });
    setSaved(`Additions saved: ${changed.map((r) => `${formatPeso(r.next)} for ${r.name} balut`).join(", ")}, from ${formatDate(todayIso())}.`);
  }

  const peso = (n: number | null) => (n === null ? "Not known" : formatPeso(n));
  const tone = (n: number | null) => (n === null ? "" : n < 0 ? "text-red-700" : "text-emerald-700");
  const lines: { label: string; hint?: string; value: (e: Estimate, price: number) => ReactNode; strong?: boolean }[] = [
    { label: "Egg cost", value: () => peso(a.eggCost) },
    { label: "Addition you set", hint: "not profit: losses and expenses come off it", value: (e) => `+ ${peso(e.addition)}` },
    { label: "Suggested selling price", value: (e) => peso(e.suggested), strong: true },
  ];
  const after: typeof lines = [
    { label: "Egg cost with losses", hint: "eggs and balut that didn't make it", value: (e) => `− ${peso(e.goodsCost)}` },
    { label: "Estimated gross margin", value: (e) => <span className={tone(e.grossMargin)}>{peso(e.grossMargin)}</span>, strong: true },
    { label: "Share of operating and production expenses", hint: "expenses ÷ good pieces made", value: (e) => (e.expenseShare === null ? "Not known" : `− ${peso(e.expenseShare)}`) },
    { label: "Estimated profit per piece", value: (e) => <span className={tone(e.profitPerPiece)}>{peso(e.profitPerPiece)}</span>, strong: true },
    { label: "Break-even price", hint: "selling below this loses money", value: (e) => peso(e.breakEven) },
  ];
  const row = (l: (typeof lines)[number]) => (
    <tr key={l.label} className={l.strong ? "font-medium" : ""}>
      <td className="px-4 py-1.5">
        {l.label}
        {l.hint && <span className="text-xs font-normal text-stone-500"> ({l.hint})</span>}
      </td>
      {rows.map(({ p, e, price }) => (
        <td key={p.product_id} className="num px-4 py-1.5 text-right">
          {l.value(e, price)}
        </td>
      ))}
    </tr>
  );

  return (
    <>
      <section className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="flex-1 text-sm font-semibold">Figures for {monthName(month)}</h2>
          <Button
            variant="ghost"
            onClick={() => {
              setDraft(fresh(inputs));
              setSell(Object.fromEntries(Object.entries(freshPrices(inputs)).map(([id, v]) => [id, { price: v.price === null ? "" : String(v.price), pieces: String(v.pieces) }])));
            }}
          >
            <RotateCcw className="size-4" /> Back to the real figures
          </Button>
        </div>
        <div className="grid grid-cols-4 gap-3">
          {(
            [
              ["eggCost", "Cost per egg (₱)", "Average paid, last 30 days"],
              ["rawAddition", "Addition, raw balut (₱)", "At least ₱4"],
              ["cookedAddition", "Addition, cooked balut (₱)", "At least ₱7"],
              ["recovery", "Egg recovery (%)", "Eggs that become good balut or penoy"],
              ["cookingLoss", "Lost in cooking (%)", "From cookings"],
              ["expenses", "Month's approved expenses (₱)", "Operating and production"],
              ["produced", "Good pieces made", "Finished batches this month"],
            ] as [keyof Draft, string, string][]
          ).map(([k, label, hint]) => (
            <Field key={k} label={label} hint={hint}>
              <Input type="number" min={0} step="any" value={draft[k]} onChange={(e) => set(k, e.target.value)} />
            </Field>
          ))}
        </div>
        {canGlobally("costing.manage") && (
          <div className="mt-3 flex items-center gap-3">
            <Button disabled={changed.length === 0} busy={setRate.isPending} onClick={() => void saveAdditions().catch(() => undefined)}>
              Keep these additions
            </Button>
            <p className="text-sm text-emerald-700">{saved}</p>
            {setRate.error && <ErrorNote error={setRate.error} />}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
          <h2 className="flex-1 text-sm font-semibold">Estimate per piece</h2>
          <ExportButton
            name={`Pricing estimate ${month}`}
            rows={rows}
            columns={[
              ["Product", ({ p }) => p.name],
              ["Egg cost", () => a.eggCost],
              ["Addition", ({ e }) => e.addition],
              ["Suggested price", ({ e }) => e.suggested],
              ["Selling price used", ({ price }) => price],
              ["Egg cost with losses", ({ e }) => Number(e.goodsCost.toFixed(4))],
              ["Gross margin", ({ e }) => Number(e.grossMargin.toFixed(4))],
              ["Share of expenses", ({ e }) => (e.expenseShare === null ? null : Number(e.expenseShare.toFixed(4)))],
              ["Profit per piece", ({ e }) => (e.profitPerPiece === null ? null : Number(e.profitPerPiece.toFixed(4)))],
              ["Break-even price", ({ e }) => (e.breakEven === null ? null : Number(e.breakEven.toFixed(4)))],
              ["Pieces", ({ pieces }) => pieces],
              ["Estimated total profit", ({ e }) => (e.totalProfit === null ? null : Number(e.totalProfit.toFixed(2)))],
            ]}
          />
        </header>
        {inputs.egg_cost === null && draft.eggCost === "" && (
          <p className="px-4 pt-2 text-sm text-amber-700">No egg cost yet: fill in what the deliveries cost under Suppliers, or type a figure above to try one.</p>
        )}
        <table className="w-full text-sm">
          <thead className="text-xs text-stone-500">
            <tr className="border-b border-stone-200">
              <th />
              {rows.map(({ p }) => (
                <th key={p.product_id} className="px-4 py-2 text-right text-sm font-semibold text-stone-800">
                  {p.name}
                  <Link to={`/products/${p.product_id}`} className="block text-xs font-medium text-brand-700 underline">
                    Change its price
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {lines.map(row)}
            <tr className="bg-stone-50">
              <td className="px-4 py-1.5 font-medium">
                Selling price <span className="text-xs font-normal text-stone-500">(today's price; change it to try another)</span>
              </td>
              {rows.map(({ p }) => (
                <td key={p.product_id} className="px-4 py-1.5 text-right">
                  <Input
                    aria-label={`Selling price, ${p.name}`}
                    type="number"
                    min={0}
                    step="0.01"
                    className="num w-28! text-right"
                    value={sell[p.product_id].price}
                    onChange={(e) => setSell({ ...sell, [p.product_id]: { ...sell[p.product_id], price: e.target.value } })}
                  />
                  <span className="block text-xs text-stone-500">
                    {[p.retail !== null && `retail ${formatPeso(Number(p.retail))}`, p.wholesale !== null && `wholesale ${formatPeso(Number(p.wholesale))}`].filter(Boolean).join(" · ") || "no price set"}
                  </span>
                </td>
              ))}
            </tr>
            {after.map(row)}
            <tr className="bg-stone-50">
              <td className="px-4 py-1.5 font-medium">
                Pieces sold <span className="text-xs font-normal text-stone-500">(sold this month; change it to try another)</span>
              </td>
              {rows.map(({ p }) => (
                <td key={p.product_id} className="px-4 py-1.5 text-right">
                  <Input
                    aria-label={`Pieces sold, ${p.name}`}
                    type="number"
                    min={0}
                    step={1}
                    className="num w-28! text-right"
                    value={sell[p.product_id].pieces}
                    onChange={(e) => setSell({ ...sell, [p.product_id]: { ...sell[p.product_id], pieces: e.target.value } })}
                  />
                </td>
              ))}
            </tr>
            <tr className="font-semibold">
              <td className="px-4 py-2">Estimated total profit</td>
              {rows.map(({ p, e, pieces }) => (
                <td key={p.product_id} className={`num px-4 py-2 text-right ${tone(e.totalProfit)}`}>
                  {peso(e.totalProfit)}
                  <span className="block text-xs font-normal text-stone-500">on {formatInt(pieces)} pieces</span>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </section>
    </>
  );
}
