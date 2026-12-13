import { Minus, Plus, ShoppingCart, Undo2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, Input, Select } from "../components/form";
import { ExportButton } from "../components/ExportButton";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, Empty, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, formatInt, formatPeso, todayIso } from "../lib/format";
import { allSales, newSaleId, SALES_PAGE, usePosProducts, useRecordReturn, useRecordSale, useSales, useSalesTotals, type PosProduct, type ReturnCondition, type SaleRow } from "../lib/sales";
import { useLocations, type LocationRow } from "../lib/setup";

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" });
const money = (s: string) => (s.trim() === "" ? 0 : Number(s));
const isPos = (l: LocationRow) => l.is_active && (l.kind === "branch_store" || l.kind === "kiosk");

/** The branch counter POS and the day's sales. */
export default function Sales() {
  const { canFor } = useAuth();
  const locations = useLocations();
  const all = (locations.data ?? []).filter(isPos).sort((a, b) => a.branch_name.localeCompare(b.branch_name) || a.name.localeCompare(b.name));
  const sellable = all.filter((l) => canFor("sales.record", l.branch_id));
  const viewable = all.filter((l) => canFor("sales.view", l.branch_id));
  const tabs = [...(sellable.length ? [{ key: "sell", label: "Sell" }] : []), { key: "sales", label: "Sales" }];
  const [tab, setTab] = useTab(tabs);
  const [sellAt, setSellAt] = useState("");
  const [listAt, setListAt] = useState("");
  const [day, setDay] = useState(todayIso());
  const [receipt, setReceipt] = useState("");
  const store = sellable.find((l) => l.id === sellAt) ?? sellable[0];

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <ShoppingCart className="size-6 text-stone-500" /> Sales
          </h1>
          <p className="text-sm text-stone-500">Ring up sales at the counter at today&apos;s prices, paid in cash, GCash or both.</p>
        </div>
        {tab === "sell" && store && (
          <Select aria-label="Sell at" className="w-64!" value={store.id} onChange={(e) => setSellAt(e.target.value)}>
            {sellable.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.branch_name})
              </option>
            ))}
          </Select>
        )}
        {tab === "sales" && (
          <>
            <Input aria-label="Find receipt" placeholder="Find receipt, e.g. SALE-0001" className="w-56!" value={receipt} onChange={(e) => setReceipt(e.target.value)} />
            <Select aria-label="Location" className="w-64!" value={listAt} onChange={(e) => setListAt(e.target.value)}>
              <option value="">All locations</option>
              {viewable.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.branch_name})
                </option>
              ))}
            </Select>
            <Input aria-label="Day" type="date" max={todayIso()} className="w-auto!" disabled={!!receipt.trim()} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </>
        )}
      </header>

      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {/* Keyed so the cart and the page reset when the location or day changes. */}
      {tab === "sell" && store && <Register key={store.id} location={store} />}
      {tab === "sales" && <SalesDay key={`${day}-${listAt}-${receipt.trim()}`} day={day} locationId={listAt} receipt={receipt.trim()} />}
    </div>
  );
}

interface Receipt {
  ref_no: string;
  lines: { name: string; qty: number; price: number }[];
  total: number;
  cash: number;
  gcash: number;
  change: number;
}

function Register({ location }: { location: LocationRow }) {
  const products = usePosProducts(location.id);
  const record = useRecordSale();
  const [cart, setCart] = useState<Record<string, number>>({});
  const [tendered, setTendered] = useState("");
  const [gcash, setGcash] = useState("");
  const [clientId, setClientId] = useState(newSaleId);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const list = products.data ?? [];
  const lines = list.filter((p) => cart[p.product_id]).map((p) => ({ p, qty: cart[p.product_id] }));
  const total = lines.reduce((s, l) => s + l.qty * Number(l.p.price ?? 0), 0);
  const gcashPart = money(gcash);
  const cashPart = Math.max(total - gcashPart, 0);
  const change = money(tendered) - cashPart;
  const problem =
    lines.length === 0
      ? null
      : gcashPart > total + 0.005
        ? "GCash is more than the total."
        : cashPart > 0.005 && change < -0.005
          ? `Cash received is ${formatPeso(-change)} short.`
          : null;
  const ready = lines.length > 0 && !problem;

  const add = (p: PosProduct, by: number) =>
    setCart((c) => {
      const qty = Math.min(Math.max((c[p.product_id] ?? 0) + by, 0), p.on_hand);
      const next = { ...c, [p.product_id]: qty };
      if (!qty) delete next[p.product_id];
      return next;
    });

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
    if (!ready) return;
    const sale = await record.mutateAsync({
      clientId,
      locationId: location.id,
      lines: lines.map((l) => ({ product_id: l.p.product_id, qty: l.qty })),
      cash: Math.round(cashPart * 100) / 100,
      gcash: gcashPart,
    });
    setReceipt({
      ref_no: sale?.ref_no ?? "Saved offline",
      lines: lines.map((l) => ({ name: l.p.product_name, qty: l.qty, price: Number(l.p.price) })),
      total,
      cash: cashPart,
      gcash: gcashPart,
      change: cashPart > 0 ? Math.max(change, 0) : 0,
    });
  }

  if (receipt) {
    return (
      <section aria-label="Receipt" className="mx-auto max-w-md rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
        <p className="text-xs text-stone-500">
          {location.name} · {clock(new Date().toISOString())}
        </p>
        <h2 className="text-lg font-semibold">Sold · {receipt.ref_no}</h2>
        <ul className="my-3 divide-y divide-stone-100 text-sm">
          {receipt.lines.map((l) => (
            <li key={l.name} className="flex justify-between py-1.5">
              <span>
                {l.qty} × {l.name} @ {formatPeso(l.price)}
              </span>
              <span className="num">{formatPeso(l.qty * l.price)}</span>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between font-semibold">
            <dt>Total</dt>
            <dd className="num">{formatPeso(receipt.total)}</dd>
          </div>
          {receipt.cash > 0 && (
            <div className="flex justify-between">
              <dt>Cash</dt>
              <dd className="num">{formatPeso(receipt.cash)}</dd>
            </div>
          )}
          {receipt.gcash > 0 && (
            <div className="flex justify-between">
              <dt>GCash</dt>
              <dd className="num">{formatPeso(receipt.gcash)}</dd>
            </div>
          )}
          <div className="flex justify-between text-base font-semibold text-emerald-700">
            <dt>Change</dt>
            <dd className="num">{formatPeso(receipt.change)}</dd>
          </div>
        </dl>
        <Button variant="primary" className="mt-4 w-full" autoFocus onClick={startOver}>
          New sale
        </Button>
      </section>
    );
  }

  return (
    <div className="grid grid-cols-5 gap-4">
      <section aria-label="Products" className="col-span-3 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
        <QueryState query={products} isEmpty={(d) => d.length === 0} empty="Nothing in stock here. Issue or transfer stock to this location first.">
          {(rows) => (
            <div className="grid grid-cols-2 gap-3">
              {rows.map((p) => {
                const left = p.on_hand - (cart[p.product_id] ?? 0);
                return (
                  <button
                    key={p.product_id}
                    type="button"
                    aria-label={`Add ${p.product_name}`}
                    disabled={p.price === null || left <= 0}
                    onClick={() => add(p, 1)}
                    className="rounded-lg border border-stone-200 px-4 py-3 text-left hover:border-brand-600 hover:bg-brand-50 focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="block font-medium">{p.product_name}</span>
                    <span className="num block text-lg font-semibold">{p.price === null ? "No price" : formatPeso(Number(p.price))}</span>
                    <span className="num block text-xs text-stone-500">
                      {formatInt(left)} {p.unit}s left
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </QueryState>
      </section>

      <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Cart" className="col-span-2 space-y-3 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
        {lines.length === 0 ? (
          <Empty>Tap a product to add it.</Empty>
        ) : (
          <ul className="divide-y divide-stone-100 text-sm">
            {lines.map(({ p, qty }) => (
              <li key={p.product_id} className="flex items-center gap-2 py-1.5">
                <span className="flex-1">{p.product_name}</span>
                <button type="button" aria-label={`Less ${p.product_name}`} onClick={() => add(p, -1)} className="rounded-md border border-stone-200 p-1 hover:bg-stone-50">
                  <Minus className="size-4" />
                </button>
                <span className="num w-8 text-center font-medium">{qty}</span>
                <button type="button" aria-label={`More ${p.product_name}`} onClick={() => add(p, 1)} disabled={qty >= p.on_hand} className="rounded-md border border-stone-200 p-1 hover:bg-stone-50 disabled:opacity-50">
                  <Plus className="size-4" />
                </button>
                <span className="num w-24 text-right">{formatPeso(qty * Number(p.price))}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-baseline justify-between border-t border-stone-200 pt-3">
          <span className="font-medium">Total</span>
          <span className="num text-2xl font-semibold">{formatPeso(total)}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-stone-500">
            Cash received
            <Input type="number" min={0} step="0.01" value={tendered} onChange={(e) => setTendered(e.target.value)} />
          </label>
          <label className="text-xs text-stone-500">
            GCash
            <Input type="number" min={0} step="0.01" value={gcash} onChange={(e) => setGcash(e.target.value)} />
          </label>
        </div>
        <div className="flex items-center justify-between text-sm">
          <button type="button" className="text-brand-700 underline-offset-2 hover:underline disabled:opacity-50" disabled={!lines.length} onClick={() => setTendered(String(Math.round(cashPart * 100) / 100))}>
            Exact cash
          </button>
          <span>
            Change <span className="num font-semibold">{formatPeso(cashPart > 0 && change > 0 ? change : 0)}</span>
          </span>
        </div>
        {problem && <p className="text-sm text-red-700">{problem}</p>}
        {record.error && <ErrorNote error={record.error} />}
        <div className="flex gap-2">
          <Button type="submit" variant="primary" className="flex-1" disabled={!ready} busy={record.isPending}>
            Complete sale
          </Button>
          <Button type="button" variant="ghost" onClick={startOver} disabled={!lines.length}>
            Clear
          </Button>
        </div>
      </form>
    </div>
  );
}

function SalesDay({ day, locationId, receipt }: { day: string; locationId: string; receipt: string }) {
  const { canFor } = useAuth();
  const [page, setPage] = useState(0);
  const [returning, setReturning] = useState<SaleRow | null>(null);
  const totals = useSalesTotals(day, locationId);
  const list = useSales(day, locationId, page, receipt);
  const t = totals.data;
  const weekAgo = new Date(Date.parse(todayIso()) - 7 * 86_400_000).toISOString().slice(0, 10);
  const canReturn = (r: SaleRow) => canFor("sales.record", r.branch_id) && r.sold_on >= weekAgo && r.items.some((i) => i.qty > i.returned);

  if (returning) return <ReturnForm sale={returning} onDone={() => setReturning(null)} />;

  return (
    <>
      <div className="grid grid-cols-5 gap-3">
        {[
          { label: receipt ? `Sales on ${formatDate(day)}` : "Sales", value: t ? formatInt(t.count) : "…" },
          { label: "Sold", value: t ? formatPeso(t.total) : "…" },
          { label: t?.returns ? `Refunded (${t.returns} return${t.returns === 1 ? "" : "s"})` : "Refunded", value: t ? formatPeso(t.refunded) : "…" },
          { label: "Cash on hand", value: t ? formatPeso(t.cash) : "…" },
          { label: "GCash", value: t ? formatPeso(t.gcash) : "…" },
        ].map((x) => (
          <div key={x.label} className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm">
            <p className="text-xs text-stone-500">{x.label}</p>
            <p className="num text-xl font-semibold">{x.value}</p>
          </div>
        ))}
      </div>
      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        {!receipt && (
          <header className="flex justify-end border-b border-stone-100 px-4 py-2">
            <ExportButton
              name={`Sales ${day}`}
              rows={async () => (await allSales(day, locationId)).flatMap((s) => s.items.map((i) => ({ s, i })))}
              columns={[
                ["Receipt", ({ s }) => s.ref_no],
                ["Date", ({ s }) => s.sold_on],
                ["Time", ({ s }) => clock(s.sold_at)],
                ["Location", ({ s }) => s.location_name],
                ["Branch", ({ s }) => s.branch_name],
                ["Product", ({ i }) => i.product_name],
                ["Quantity", ({ i }) => i.qty],
                ["Returned", ({ i }) => i.returned],
                ["Price", ({ i }) => Number(i.unit_price)],
                ["Amount", ({ i }) => Number(i.amount)],
                ["Sold by", ({ s }) => s.sold_by],
              ]}
            />
          </header>
        )}
        <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={receipt ? `No sale ${receipt.toUpperCase()} that you can see.` : "No sales on this day."}>
          {({ rows, total }) => (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2">Receipt</th>
                    <th className="px-3 py-2">At</th>
                    <th className="px-3 py-2">Items</th>
                    <th className="px-3 py-2">Paid</th>
                    <th className="px-3 py-2 text-right">Total</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2">
                        {r.ref_no}
                        <span className="block text-xs text-stone-500">
                          {r.sold_on !== todayIso() ? `${formatDate(r.sold_on)} ` : ""}
                          {clock(r.sold_at)}
                          {r.sold_by ? ` · ${r.sold_by}` : ""}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {r.location_name}
                        <span className="block text-xs text-stone-500">{r.branch_name}</span>
                      </td>
                      <td className="px-3 py-2">{r.items.map((i) => `${i.qty} ${i.product_name} @ ${formatPeso(Number(i.unit_price))}`).join(", ")}</td>
                      <td className="px-3 py-2 text-xs text-stone-600">
                        {[Number(r.cash) ? `${formatPeso(Number(r.cash))} cash` : null, Number(r.gcash) ? `${formatPeso(Number(r.gcash))} GCash` : null].filter(Boolean).join(" + ")}
                      </td>
                      <td className="num px-3 py-2 text-right font-medium">
                        {formatPeso(Number(r.total))}
                        {Number(r.returned) > 0 && <span className="block text-xs font-normal text-red-700">−{formatPeso(Number(r.returned))} returned</span>}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {canReturn(r) && (
                          <Button variant="ghost" className="text-xs" aria-label={`Return items from ${r.ref_no}`} onClick={() => setReturning(r)}>
                            <Undo2 className="size-3.5" /> Return
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pager page={page} total={total} size={SALES_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
            </div>
          )}
        </QueryState>
      </section>
    </>
  );
}

/** Take back items from one sale: what can be sold again, what is damaged, and the refund. */
function ReturnForm({ sale, onDone }: { sale: SaleRow; onDone: () => void }) {
  const record = useRecordReturn();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [gcash, setGcash] = useState("");
  const [reason, setReason] = useState("");
  const [clientId] = useState(newSaleId);
  const [done, setDone] = useState<{ ref_no: string; total: number; cash: number } | null>(null);

  const key = (id: string, c: ReturnCondition) => `${id}:${c}`;
  const num = (id: string, c: ReturnCondition) => money(qty[key(id, c)] ?? "");
  const items = sale.items.map((i) => ({ ...i, left: i.qty - i.returned, back: num(i.product_id, "resell") + num(i.product_id, "damaged") }));
  const total = Math.round(items.reduce((s, i) => s + i.back * Number(i.unit_price), 0) * 100) / 100;
  const g = money(gcash);
  const cash = Math.max(Math.round((total - g) * 100) / 100, 0);
  const over = items.filter((i) => i.back > i.left).map((i) => i.product_name);
  const problem = over.length ? `More than is left of the sale: ${over.join(", ")}.` : g > total + 0.005 ? "GCash is more than the refund." : null;
  const ready = total > 0 && !problem && reason.trim() !== "";

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    const lines = items.flatMap((i) =>
      (["resell", "damaged"] as const).filter((c) => num(i.product_id, c) > 0).map((c) => ({ product_id: i.product_id, qty: num(i.product_id, c), condition: c })),
    );
    const r = await record.mutateAsync({ clientId, saleId: sale.id, lines, cash, gcash: g, reason: reason.trim() });
    setDone({ ref_no: r?.ref_no ?? "Saved offline", total, cash });
  }

  if (done) {
    return (
      <section aria-label="Return saved" className="mx-auto max-w-md space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-semibold">Returned · {done.ref_no}</h2>
        <p className="text-sm">
          Refund {formatPeso(done.total)} for {sale.ref_no}
          {done.cash > 0 ? `: hand back ${formatPeso(done.cash)} cash` : ""}
          {done.total - done.cash > 0.005 ? `${done.cash > 0 ? " and" : ":"} send ${formatPeso(done.total - done.cash)} by GCash` : ""}.
        </p>
        <Button variant="primary" className="w-full" autoFocus onClick={onDone}>
          Back to sales
        </Button>
      </section>
    );
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={`Return items from ${sale.ref_no}`} className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <header className="flex items-start gap-3">
        <div className="flex-1">
          <h2 className="font-semibold">Return items from {sale.ref_no}</h2>
          <p className="text-xs text-stone-500">
            {sale.location_name} · {formatDate(sale.sold_on)} {clock(sale.sold_at)}
            {sale.sold_by ? ` · sold by ${sale.sold_by}` : ""} · paid {formatPeso(Number(sale.total))}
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
          <tr className="border-b border-stone-200">
            <th className="py-2">Product</th>
            <th className="px-3 py-2 text-right">Sold</th>
            <th className="px-3 py-2 text-right">Already back</th>
            <th className="px-3 py-2">Back, can sell again</th>
            <th className="px-3 py-2">Back, damaged</th>
            <th className="py-2 text-right">Refund</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {items.map((i) => (
            <tr key={i.product_id}>
              <td className="py-2">
                {i.product_name}
                <span className="block text-xs text-stone-500">@ {formatPeso(Number(i.unit_price))}</span>
              </td>
              <td className="num px-3 py-2 text-right">{i.qty}</td>
              <td className="num px-3 py-2 text-right">{i.returned}</td>
              {(["resell", "damaged"] as const).map((c) => (
                <td key={c} className="px-3 py-2">
                  <Input
                    aria-label={`${c === "resell" ? "Can sell again" : "Damaged"}, ${i.product_name}`}
                    type="number"
                    min={0}
                    max={i.left}
                    step={1}
                    className="w-24!"
                    disabled={i.left <= 0}
                    value={qty[key(i.product_id, c)] ?? ""}
                    onChange={(e) => setQty({ ...qty, [key(i.product_id, c)]: e.target.value })}
                  />
                </td>
              ))}
              <td className="num py-2 text-right">{i.back ? formatPeso(i.back * Number(i.unit_price)) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="grid grid-cols-3 gap-3">
        <label className="text-xs text-stone-500">
          Refund by GCash
          <Input type="number" min={0} step="0.01" value={gcash} onChange={(e) => setGcash(e.target.value)} />
        </label>
        <label className="col-span-2 text-xs text-stone-500">
          Reason
          <Input required placeholder="Why the items came back (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      <p className="text-sm">
        Refund <span className="num font-semibold">{formatPeso(total)}</span>
        {total > 0 && <span className="text-stone-500"> · hand back {formatPeso(cash)} cash{g > 0 ? ` and ${formatPeso(g)} by GCash` : ""}</span>}
      </p>
      {problem && <p className="text-sm text-red-700">{problem}</p>}
      {record.error && <ErrorNote error={record.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!ready} busy={record.isPending}>
          Save return
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Back
        </Button>
      </div>
    </form>
  );
}
