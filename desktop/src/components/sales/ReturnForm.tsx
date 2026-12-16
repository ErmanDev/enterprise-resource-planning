import { CircleCheck, CloudOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { formatDate, formatInt, formatPeso, formatTime } from "../../lib/format";
import { money, newSaleId, paidBy, toCents, useRecordReturn, type ReturnCondition, type SaleRow } from "../../lib/sales";
import { Button, Field, Input } from "../form";
import { Badge, ErrorNote } from "../ui";

const conditions = ["resell", "damaged"] as const;
const key = (id: string, c: ReturnCondition) => `${id}:${c}`;

/** "₱22.00 cash and ₱18.00 by GCash" */
const refundText = (cash: number, gcash: number) => [cash > 0 && `${formatPeso(cash)} cash`, gcash > 0 && `${formatPeso(gcash)} by GCash`].filter(Boolean).join(" and ");

/** Take back items from one sale: what can be sold again, what is damaged, and the refund. */
export function ReturnForm({ sale, onDone }: { sale: SaleRow; onDone: () => void }) {
  const record = useRecordReturn();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [gcash, setGcash] = useState("");
  const [reason, setReason] = useState("");
  const [clientId] = useState(newSaleId);
  const [done, setDone] = useState<{ ref_no: string | null; cash: number; gcash: number } | null>(null);

  const num = (id: string, c: ReturnCondition) => money(qty[key(id, c)] ?? "");
  const items = sale.items.map((i) => ({ ...i, left: i.qty - i.returned, back: num(i.product_id, "resell") + num(i.product_id, "damaged") }));
  const firstOpen = items.find((i) => i.left > 0)?.product_id;
  const total = toCents(items.reduce((s, i) => s + i.back * Number(i.unit_price), 0));
  const g = money(gcash);
  const cash = Math.max(toCents(total - g), 0);
  const gcashOver = g > total + 0.005;
  const ready = total > 0 && items.every((i) => i.back <= i.left) && !gcashOver && reason.trim() !== "";

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ready || record.isPending) return;
    const lines = items.flatMap((i) => conditions.filter((c) => num(i.product_id, c) > 0).map((c) => ({ product_id: i.product_id, qty: num(i.product_id, c), condition: c })));
    const r = await record.mutateAsync({ clientId, saleId: sale.id, lines, cash, gcash: g, reason: reason.trim() });
    setDone({ ref_no: r?.ref_no ?? null, cash, gcash: g });
  }

  if (done) {
    const Icon = done.ref_no ? CircleCheck : CloudOff;
    return (
      <section aria-label="Return saved" className="mx-auto max-w-md space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
        <div className="flex items-start gap-2">
          <Icon className={`mt-0.5 size-5 shrink-0 ${done.ref_no ? "text-emerald-700" : "text-amber-700"}`} />
          <div>
            <h2 className="font-semibold">{done.ref_no ? `Returned · ${done.ref_no}` : "Return saved on this computer"}</h2>
            <p className="text-xs text-stone-500">
              From {sale.ref_no}
              {done.ref_no ? "" : ". It is sent when the connection is back."}
            </p>
          </div>
        </div>
        <p className="num rounded-lg bg-emerald-50 px-3 py-2.5 font-medium text-emerald-800">Give back {refundText(done.cash, done.gcash)}.</p>
        <Button variant="primary" className="w-full" autoFocus onClick={onDone}>
          Back to sales
        </Button>
      </section>
    );
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={`Return items from ${sale.ref_no}`} className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <header className="flex flex-wrap items-start gap-3">
        <div className="flex-1">
          <h2 className="font-semibold">Return items from {sale.ref_no}</h2>
          <p className="text-xs text-stone-500">
            {sale.location_name} · {formatDate(sale.sold_on)} {formatTime(sale.sold_at)}
            {sale.sold_by ? ` · sold by ${sale.sold_by}` : ""} · paid {formatPeso(Number(sale.total))} ({paidBy(sale)})
          </p>
        </div>
        {sale.returns.map((r) => (
          <Badge key={r.ref_no} tone="amber">
            {r.ref_no}: −{formatPeso(Number(r.total))}
          </Badge>
        ))}
      </header>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-stone-500">
          <tr className="border-b border-stone-200 whitespace-nowrap">
            <th className="w-full py-2">Product</th>
            <th className="px-4 py-2 text-right">Sold</th>
            <th className="px-4 py-2 text-right">Already back</th>
            <th className="px-2 py-2">Can sell again</th>
            <th className="px-2 py-2">Damaged</th>
            <th className="min-w-28 py-2 text-right">Refund</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {items.map((i) => (
            <tr key={i.product_id}>
              <td className="py-2">
                {i.product_name}
                {i.back > i.left ? (
                  <span className="block text-xs text-red-700">Only {formatInt(i.left)} can still come back.</span>
                ) : (
                  <span className="num block text-xs text-stone-500">@ {formatPeso(Number(i.unit_price))}</span>
                )}
              </td>
              <td className="num px-4 py-2 text-right">{formatInt(i.qty)}</td>
              <td className="num px-4 py-2 text-right">{formatInt(i.returned)}</td>
              {conditions.map((c) => (
                <td key={c} className="px-2 py-2">
                  <Input
                    aria-label={`${c === "resell" ? "Can sell again" : "Damaged"}, ${i.product_name}`}
                    type="number"
                    min={0}
                    max={i.left}
                    step={1}
                    autoFocus={c === "resell" && i.product_id === firstOpen}
                    className="num w-24!"
                    disabled={i.left <= 0}
                    value={qty[key(i.product_id, c)] ?? ""}
                    onChange={(e) => setQty({ ...qty, [key(i.product_id, c)]: e.target.value })}
                  />
                </td>
              ))}
              <td className="num py-2 text-right font-medium whitespace-nowrap">{i.back ? formatPeso(i.back * Number(i.unit_price)) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid grid-cols-3 gap-3 border-t border-stone-200 pt-4">
        <Field label="Reason" required className="col-span-2">
          <Input required placeholder="Why the items came back" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Field label="Refund by GCash" hint="Leave empty to refund in cash.">
          <Input className="num" type="number" min={0} step="0.01" value={gcash} onChange={(e) => setGcash(e.target.value)} />
        </Field>
      </div>
      {record.error && <ErrorNote error={record.error} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={!ready} busy={record.isPending}>
          Save return
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <p role="status" className="num ml-auto text-sm">
          {total <= 0 ? (
            <span className="text-stone-500">Enter how many came back.</span>
          ) : gcashOver ? (
            <span className="text-red-700">GCash is more than the refund.</span>
          ) : (
            <>
              Give back <span className="font-semibold">{refundText(cash, g)}</span>
              {reason.trim() === "" && <span className="text-stone-500"> · write the reason to save</span>}
            </>
          )}
        </p>
      </div>
    </form>
  );
}
