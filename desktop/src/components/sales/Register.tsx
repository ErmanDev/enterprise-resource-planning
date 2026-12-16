import { CircleCheck, CloudOff, Minus, Plus, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { formatInt, formatPeso, formatTime } from "../../lib/format";
import { money, newSaleId, toCents, usePosProducts, useRecordSale, type PosProduct } from "../../lib/sales";
import type { LocationRow } from "../../lib/setup";
import { Button, Field, Input, Select } from "../form";
import { Empty, ErrorNote, QueryState } from "../ui";

interface Receipt {
  /** null while the sale waits on this computer for a connection. */
  ref_no: string | null;
  at: string;
  lines: { name: string; qty: number; price: number }[];
  total: number;
  received: number;
  gcash: number;
  change: number;
}

/** What a customer is likely to hand over for an amount: the next ₱50, ₱100, ₱500 and ₱1,000. */
const likelyCash = (amount: number) => [...new Set([50, 100, 500, 1000].map((step) => Math.ceil(amount / step) * step))].filter((n) => n > amount);

/** Products on the left, the cart on the right. A finished sale's receipt takes the cart's place until the next one starts. */
export function Register({ location, locations, onLocation }: { location: LocationRow; locations: LocationRow[]; onLocation: (id: string) => void }) {
  const products = usePosProducts(location.id);
  const record = useRecordSale();
  const [cart, setCart] = useState<Record<string, { p: PosProduct; qty: number }>>({});
  const [tendered, setTendered] = useState("");
  const [gcash, setGcash] = useState("");
  const [clientId, setClientId] = useState(newSaleId);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  // The latest stock and price for each line. A product that sold out meanwhile stays in the cart and says so.
  const lines = Object.entries(cart).map(([id, c]) => ({
    p: products.data?.find((x) => x.product_id === id) ?? { ...c.p, on_hand: products.data ? 0 : c.p.on_hand },
    qty: c.qty,
  }));
  const total = toCents(lines.reduce((s, l) => s + l.qty * Number(l.p.price ?? 0), 0));
  const gcashPart = money(gcash);
  const cashPart = toCents(Math.max(total - gcashPart, 0));
  const change = cashPart > 0 ? toCents(money(tendered) - cashPart) : 0;
  const stockOk = lines.every((l) => l.qty > 0 && l.qty <= l.p.on_hand);
  const gcashOver = gcashPart > total + 0.005;
  const nothingPaid = tendered.trim() === "" && gcash.trim() === "" && total > 0;
  const ready = lines.length > 0 && stockOk && !gcashOver && !nothingPaid && change >= 0;

  function setQty(p: PosProduct, qty: number) {
    if (record.isPending) return; // what is being saved stays what is on screen
    setCart((c) => ({ ...c, [p.product_id]: { p, qty } }));
  }
  function remove(p: PosProduct) {
    if (record.isPending) return;
    setCart((c) => Object.fromEntries(Object.entries(c).filter(([id]) => id !== p.product_id)));
  }

  function startOver() {
    setCart({});
    setTendered("");
    setGcash("");
    setClientId(newSaleId());
    setReceipt(null);
    record.reset();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ready || record.isPending) return;
    const at = new Date().toISOString();
    const sale = await record.mutateAsync({
      clientId,
      locationId: location.id,
      lines: lines.map((l) => ({ product_id: l.p.product_id, qty: l.qty })),
      cash: cashPart,
      gcash: gcashPart,
    });
    setReceipt({
      ref_no: sale?.ref_no ?? null,
      at,
      lines: lines.map((l) => ({ name: l.p.product_name, qty: l.qty, price: Number(l.p.price) })),
      total,
      received: cashPart > 0 ? money(tendered) : 0,
      gcash: gcashPart,
      change,
    });
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_23rem] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
      <section aria-label="Products" className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <header className="flex min-h-14 items-center gap-3 border-b border-stone-100 px-4 py-2">
          <h2 className="flex-1 text-sm font-semibold">Products</h2>
          {locations.length > 1 ? (
            <Select
              aria-label="Sell at"
              className="w-72!"
              disabled={record.isPending}
              value={location.id}
              onChange={(e) => {
                if (lines.length && !receipt && !window.confirm(`This empties the cart at ${location.name}. Change location?`)) return;
                onLocation(e.target.value);
              }}
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.branch_name})
                </option>
              ))}
            </Select>
          ) : (
            <span className="text-sm text-stone-600">{location.name}</span>
          )}
        </header>
        <div className="p-4">
          <QueryState query={products} isEmpty={(d) => d.length === 0} empty="Nothing in stock here. Issue or transfer stock to this location first.">
            {(rows) => (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
                {rows.map((p) => {
                  const inCart = receipt ? 0 : (cart[p.product_id]?.qty ?? 0);
                  const left = Math.max(p.on_hand - inCart, 0);
                  return (
                    <button
                      key={p.product_id}
                      type="button"
                      aria-label={`Add ${p.product_name}${p.price === null ? "" : `, ${formatPeso(Number(p.price))}`}`}
                      disabled={p.price === null || left === 0 || record.isPending}
                      onClick={() => {
                        if (receipt) startOver(); // the next customer
                        setQty(p, inCart + 1);
                      }}
                      className={`rounded-lg border px-4 py-3 text-left transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none enabled:hover:border-brand-600 enabled:hover:bg-brand-50 enabled:active:bg-brand-100 disabled:cursor-not-allowed disabled:text-stone-500 ${
                        inCart ? "border-brand-600 bg-brand-50" : "border-stone-200 disabled:bg-stone-50"
                      }`}
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="min-w-0 font-medium break-words">{p.product_name}</span>
                        {inCart > 0 && <span className="num shrink-0 rounded-full bg-brand-600 px-2 text-xs leading-5 font-medium text-white">{formatInt(inCart)}</span>}
                      </span>
                      <span className="num mt-1 block text-lg font-semibold">{p.price === null ? "No price set" : formatPeso(Number(p.price))}</span>
                      <span className="num block text-xs text-stone-600">
                        {left === 0 ? "None left" : `${formatInt(left)} ${p.unit}${left === 1 ? "" : "s"} left`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </QueryState>
        </div>
      </section>

      {receipt ? (
        <ReceiptCard receipt={receipt} place={location.name} onNext={startOver} />
      ) : (
        <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Cart" className="rounded-xl border border-stone-200 bg-white shadow-sm">
          <header className="flex min-h-14 items-center gap-3 border-b border-stone-100 px-4 py-2">
            <h2 className="flex-1 text-sm font-semibold">Cart</h2>
            {lines.length > 0 && (
              <Button type="button" variant="ghost" disabled={record.isPending} onClick={startOver}>
                Clear
              </Button>
            )}
          </header>
          {lines.length === 0 ? (
            <div className="px-4">
              <Empty>Tap a product to add it.</Empty>
            </div>
          ) : (
            <div className="space-y-4 px-4 pt-1.5 pb-4">
              <ul className="divide-y divide-stone-100 text-sm">
                {lines.map(({ p, qty }) => (
                  <li key={p.product_id} className="py-2">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <span className="block font-medium break-words">{p.product_name}</span>
                        <span className="num block text-xs text-stone-500">{formatPeso(Number(p.price ?? 0))} each</span>
                      </div>
                      <span className="flex items-center gap-1">
                        <StepButton label={`${qty <= 1 ? "Remove" : "Less"} ${p.product_name}`} onClick={() => (qty <= 1 ? remove(p) : setQty(p, qty - 1))}>
                          {qty <= 1 ? <X className="size-4" /> : <Minus className="size-4" />}
                        </StepButton>
                        <Input
                          aria-label={`How many ${p.product_name}`}
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={5}
                          className="num w-14! px-1! py-1.5! text-center font-medium"
                          value={qty || ""}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => setQty(p, Number(e.target.value.replace(/\D/g, "")))}
                        />
                        <StepButton label={`More ${p.product_name}`} disabled={qty >= p.on_hand} onClick={() => setQty(p, qty + 1)}>
                          <Plus className="size-4" />
                        </StepButton>
                      </span>
                      <span className="num min-w-18 text-right font-medium">{formatPeso(qty * Number(p.price ?? 0))}</span>
                    </div>
                    {(qty === 0 || qty > p.on_hand) && (
                      <p className="mt-1 text-xs text-red-700">{qty === 0 ? "Type how many, or remove it." : p.on_hand ? `Only ${formatInt(p.on_hand)} left.` : "None left. Remove it."}</p>
                    )}
                  </li>
                ))}
              </ul>

              <div className="flex items-baseline justify-between border-t border-stone-200 pt-3">
                <span className="font-medium">Total</span>
                <span className="num text-2xl font-semibold">{formatPeso(total)}</span>
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Cash received">
                    <Input className="num" type="number" min={0} step="0.01" value={tendered} onChange={(e) => setTendered(e.target.value)} />
                  </Field>
                  <Field label="GCash">
                    <Input className="num" type="number" min={0} step="0.01" value={gcash} onChange={(e) => setGcash(e.target.value)} />
                  </Field>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cashPart > 0 && (
                    <>
                      <Quick onClick={() => setTendered(String(cashPart))}>Exact cash</Quick>
                      {likelyCash(cashPart).map((n) => (
                        <Quick key={n} label={`Cash ₱${formatInt(n)}`} onClick={() => setTendered(String(n))}>
                          ₱{formatInt(n)}
                        </Quick>
                      ))}
                    </>
                  )}
                  <Quick
                    pressed={total > 0 && gcashPart === total}
                    onClick={() => {
                      setGcash(gcashPart === total ? "" : String(total));
                      setTendered("");
                    }}
                  >
                    All GCash
                  </Quick>
                </div>
              </div>

              <p role="status" className="flex min-h-7 items-baseline justify-between text-sm">
                {gcashOver ? (
                  <span className="text-red-700">GCash is more than the total.</span>
                ) : nothingPaid ? (
                  <span className="text-stone-500">Enter the cash or GCash received.</span>
                ) : (
                  <>
                    <span className={`font-medium ${change < 0 ? "text-red-700" : ""}`}>{change < 0 ? "Still to pay" : "Change"}</span>
                    <span className={`num text-xl font-semibold ${change < 0 ? "text-red-700" : ""}`}>{formatPeso(Math.abs(change))}</span>
                  </>
                )}
              </p>
              {record.error && <ErrorNote error={record.error} />}
              <Button type="submit" variant="primary" className="w-full py-2.5!" disabled={!ready} busy={record.isPending}>
                Complete sale
              </Button>
            </div>
          )}
        </form>
      )}
    </div>
  );
}

function StepButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button type="button" aria-label={label} disabled={disabled} onClick={onClick} className="size-8 p-0!">
      {children}
    </Button>
  );
}

/** A one-tap way to fill a money box. */
function Quick({ label, pressed, onClick, children }: { label?: string; pressed?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button type="button" aria-label={label} aria-pressed={pressed} onClick={onClick} className={`num px-2.5! py-1.5! text-xs! ${pressed ? "border-brand-600! bg-brand-50! text-brand-700!" : ""}`}>
      {children}
    </Button>
  );
}

function ReceiptCard({ receipt: r, place, onNext }: { receipt: Receipt; place: string; onNext: () => void }) {
  const Icon = r.ref_no ? CircleCheck : CloudOff;
  return (
    <section aria-label="Receipt" className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-start gap-2 border-b border-stone-100 px-4 py-3">
        <Icon className={`mt-0.5 size-5 shrink-0 ${r.ref_no ? "text-emerald-700" : "text-amber-700"}`} />
        <div>
          <h2 className="font-semibold">{r.ref_no ? `Sold · ${r.ref_no}` : "Saved on this computer"}</h2>
          <p className="text-xs text-stone-500">
            {place} · {formatTime(r.at)}
          </p>
          {!r.ref_no && <p className="mt-1 text-xs text-stone-600">It is sent and gets its receipt number when the connection is back.</p>}
        </div>
      </header>
      <div className="space-y-3 p-4">
        <p className={`flex items-baseline justify-between rounded-lg px-3 py-2.5 ${r.change > 0 ? "bg-emerald-50 text-emerald-800" : "bg-stone-100 text-stone-700"}`}>
          <span className="font-medium">{r.change > 0 ? "Change" : "No change"}</span>
          {r.change > 0 && <span className="num text-2xl font-semibold">{formatPeso(r.change)}</span>}
        </p>
        <ul className="divide-y divide-stone-100 text-sm">
          {r.lines.map((l) => (
            <li key={l.name} className="flex justify-between gap-3 py-1.5">
              <span className="num min-w-0 break-words">
                {formatInt(l.qty)} × {l.name} <span className="text-stone-500">@ {formatPeso(l.price)}</span>
              </span>
              <span className="num">{formatPeso(l.qty * l.price)}</span>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 border-t border-stone-200 pt-3 text-sm">
          <Amount label="Total" value={r.total} strong />
          {r.received > 0 && <Amount label="Cash received" value={r.received} />}
          {r.gcash > 0 && <Amount label="GCash" value={r.gcash} />}
        </dl>
        <Button variant="primary" className="w-full py-2.5!" autoFocus onClick={onNext}>
          New sale
        </Button>
      </div>
    </section>
  );
}

function Amount({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? "font-semibold" : ""}`}>
      <dt>{label}</dt>
      <dd className="num">{formatPeso(value)}</dd>
    </div>
  );
}
