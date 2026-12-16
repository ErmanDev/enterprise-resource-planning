import { ArrowLeft, Plus, Printer } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useAuth } from "../../lib/auth";
import type { Column } from "../../lib/export";
import { formatDate, formatInt, todayIso } from "../../lib/format";
import { allBatches, pct, useBatches, type BatchRow } from "../../lib/production";
import { useSuppliers } from "../../lib/suppliers";
import { ExportButton } from "../ExportButton";
import { Button, Select } from "../form";
import { Pager } from "../Pager";
import { Badge, QueryState } from "../ui";
import { CandlingForm } from "./CandlingForm";
import { PAGE_SIZE } from "../../lib/paging";

const columns: Column<BatchRow>[] = [
  ["Batch", (b) => b.ref_no],
  ["Date loaded", (b) => b.loaded_on],
  ["Supplier", (b) => b.supplier_name],
  ["Loaded by", (b) => b.loaded_by],
  ["Eggs loaded", (b) => b.eggs],
  ["First candling date", (b) => b.first_on],
  ["First candling by", (b) => b.first_by],
  ["First balut", (b) => b.first_balut],
  ["First penoy", (b) => b.first_penoy],
  ["First damaged", (b) => b.first_rejected],
  ["First recovery %", (b) => (b.first_recovery === null ? null : Number(b.first_recovery))],
  ["Final candling date", (b) => b.harvested_on],
  ["Final candling by", (b) => b.final_by],
  ["Final balut", (b) => b.balut],
  ["Total penoy", (b) => b.penoy],
  ["Total damaged", (b) => b.rejects],
  ["Final balut recovery %", (b) => (b.balut === null ? null : Number(((b.balut / b.eggs) * 100).toFixed(1)))],
  ["Cooked balut", (b) => b.cooked],
  ["Left to cook", (b) => b.uncooked],
];

/** Both candlings of every batch side by side, and what is due next. */
export function Batches({ loadForm }: { loadForm: (onDone: (msg: string | null) => void) => ReactNode }) {
  const { can } = useAuth();
  const canRecord = can("production.record");
  const suppliers = useSuppliers().data ?? [];
  const [supplierId, setSupplierId] = useState("");
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<"list" | "load" | { kind: "candle" | "report"; batch: BatchRow }>("list");
  const [saved, setSaved] = useState<string | null>(null);
  const list = useBatches(supplierId, page);
  const done = (msg: string | null) => {
    setMode("list");
    setSaved(msg);
  };

  if (mode === "load") return loadForm((msg) => (setPage(0), done(msg)));
  if (mode !== "list")
    return mode.kind === "candle" ? <CandlingForm batch={mode.batch} onDone={done} /> : <BatchReport batch={mode.batch} onBack={() => done(null)} />;

  const today = todayIso();
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-emerald-700">{saved}</p>
        {suppliers.length > 0 && (
          <Select
            aria-label="Supplier"
            className="w-56!"
            value={supplierId}
            onChange={(e) => {
              setSupplierId(e.target.value);
              setPage(0);
            }}
          >
            <option value="">All suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        )}
        <ExportButton name={`Batches ${today}`} rows={() => allBatches(supplierId)} columns={columns} />
        {canRecord && (
          <Button variant="primary" onClick={() => setMode("load")}>
            <Plus className="size-4" /> Load eggs
          </Button>
        )}
      </header>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No batches yet.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Batch</th>
                  <th className="px-3 py-2">Supplier</th>
                  <th className="px-3 py-2 text-right">Loaded</th>
                  <th className="px-3 py-2">First candling</th>
                  <th className="px-3 py-2">Final candling</th>
                  <th className="px-3 py-2">Next</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((b) => {
                  const due = b.next_candling_on !== null && b.next_candling_on <= today;
                  const stage = b.first_on ? "Final" : "First";
                  return (
                    <tr key={b.id} className="align-top">
                      <td className="px-4 py-2">
                        {b.ref_no}
                        <span className="block whitespace-nowrap text-xs text-stone-500">
                          {formatDate(b.loaded_on)} · {b.incubator_name}
                        </span>
                      </td>
                      <td className="px-3 py-2">{b.supplier_name}</td>
                      <td className="num px-3 py-2 text-right">{formatInt(b.eggs)}</td>
                      <td className="px-3 py-2">
                        {b.first_on ? (
                          <Result balut={b.first_balut ?? 0} penoy={b.first_penoy ?? 0} bad={b.first_rejected ?? 0} eggs={b.eggs} />
                        ) : (
                          <span className="text-stone-500">{b.harvested_on ? "Not recorded" : "Not yet"}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {b.harvested_on ? (
                          <Result balut={b.balut ?? 0} penoy={b.penoy ?? 0} bad={b.rejects ?? 0} eggs={b.eggs} totals />
                        ) : (
                          <span className="text-stone-500">Not yet</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {b.harvested_on ? (
                          b.uncooked ? (
                            <>
                              <span className="num">{formatInt(b.uncooked)}</span> left to cook
                            </>
                          ) : (
                            <Badge tone="green">All cooked</Badge>
                          )
                        ) : (
                          <>
                            Day {b.day}
                            <span className="block text-xs">
                              {due ? (
                                <Badge tone="amber">{stage} candling due</Badge>
                              ) : (
                                <span className="text-stone-500">
                                  {stage} {b.next_candling_on && formatDate(b.next_candling_on)}
                                </span>
                              )}
                            </span>
                          </>
                        )}
                      </td>
                      <td className="space-x-1 whitespace-nowrap px-4 py-2 text-right">
                        {canRecord && !b.harvested_on && (
                          <Button variant={due ? "primary" : "secondary"} aria-label={`${stage} candling, ${b.ref_no}`} onClick={() => setMode({ kind: "candle", batch: b })}>
                            {stage} candling
                          </Button>
                        )}
                        <Button variant="ghost" aria-label={`Report, ${b.ref_no}`} onClick={() => setMode({ kind: "report", batch: b })}>
                          Report
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

/** `totals`: penoy and damaged are for the whole batch, not only this candling. */
function Result({ balut, penoy, bad, eggs, totals }: { balut: number; penoy: number; bad: number; eggs: number; totals?: boolean }) {
  return (
    <>
      <span className="num font-medium">{formatInt(balut)}</span> balut <span className="num text-xs text-stone-500">({pct(balut, eggs)})</span>
      <span className="num block whitespace-nowrap text-xs text-stone-500">
        {formatInt(penoy)} penoy · {formatInt(bad)} damaged{totals ? " in all" : ""}
      </span>
    </>
  );
}

/** Everything that happened to one batch, from loading to cooking, with first and final candling compared. */
function BatchReport({ batch: b, onBack }: { batch: BatchRow; onBack: () => void }) {
  const finished = b.harvested_on !== null;
  const n = (v: number | null) => (v === null ? "—" : formatInt(v));
  // What the final candling itself took out: the batch's total less what the first one did.
  const later = (total: number | null, first: number | null) => (finished && total !== null && first !== null ? total - first : null);
  const rows: [string, string, string, string][] = [
    ["Eggs sorted", b.first_on ? formatInt(b.eggs) : "—", b.first_on && finished ? n(b.left_after_first) : "—", formatInt(b.eggs)],
    ["Balut", n(b.first_balut), n(b.balut), n(b.balut)],
    ["Penoy", n(b.first_penoy), n(later(b.penoy, b.first_penoy)), n(b.penoy)],
    ["Damaged or rejected", n(b.first_rejected), n(later(b.rejects, b.first_rejected)), n(b.rejects)],
    ["Date", b.first_on ? formatDate(b.first_on) : "Not yet", b.harvested_on ? formatDate(b.harvested_on) : "Not yet", ""],
    ["Employee", b.first_by ?? "—", b.final_by ?? "—", ""],
  ];
  return (
    <section className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm print:border-0 print:shadow-none">
      <header className="flex items-start gap-2">
        <div className="flex-1">
          <h2 className="font-semibold">Batch report, {b.ref_no}</h2>
          <p className="text-sm text-stone-500">
            {b.supplier_name} · loaded {formatDate(b.loaded_on)}
            {b.loaded_by && ` by ${b.loaded_by}`} · {b.incubator_name}
          </p>
          {b.note && <p className="text-sm text-stone-500">{b.note}</p>}
        </div>
        <Button className="print:hidden" onClick={() => window.print()}>
          <Printer className="size-4" /> Print
        </Button>
        <Button variant="ghost" className="print:hidden" onClick={onBack}>
          <ArrowLeft className="size-4" /> Back
        </Button>
      </header>
      <dl className="grid grid-cols-4 gap-3 text-sm">
        {[
          ["Eggs loaded", formatInt(b.eggs)],
          ["Recovery at first candling", b.first_balut === null ? "—" : pct(b.first_balut, b.eggs)],
          ["Final balut recovery", finished ? pct(b.balut ?? 0, b.eggs) : "—"],
          ["Balut and penoy together", finished ? pct((b.balut ?? 0) + (b.penoy ?? 0), b.eggs) : "—"],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-stone-100 p-3">
            <dt className="text-xs text-stone-500">{label}</dt>
            <dd className="num text-lg font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <table className="w-full max-w-3xl text-sm">
        <thead className="text-xs text-stone-500">
          <tr className="border-b border-stone-200">
            <th />
            <th className="px-3 py-2 text-right">First candling</th>
            <th className="px-3 py-2 text-right">Final candling</th>
            <th className="py-2 text-right">Whole batch</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {rows.map(([label, first, final, all]) => (
            <tr key={label}>
              <td className="py-2">{label}</td>
              <td className="num px-3 py-2 text-right">{first}</td>
              <td className="num px-3 py-2 text-right">{final}</td>
              <td className="num py-2 text-right font-medium">{all}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {finished && (
        <p className="text-sm">
          {b.first_on && `${n(b.lost_since_first)} of the ${n(b.left_after_first)} balut from the first candling did not pass the final one. `}
          {n(b.cooked)} cooked balut produced so far, {n(b.uncooked)} raw balut not cooked yet.
        </p>
      )}
      {b.results.some((x) => x.note) && (
        <ul className="text-sm text-stone-600">
          {b.results
            .filter((x) => x.note)
            .map((x) => (
              <li key={`${x.stage}-${x.candled_on}-${x.note}`}>
                {formatDate(x.candled_on)}: {x.note}
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
