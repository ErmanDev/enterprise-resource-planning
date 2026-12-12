import { useState, type FormEvent } from "react";
import { blankToNull, Button, Input, Select } from "../form";
import { Badge, ErrorNote, QueryState } from "../ui";
import { useAuth } from "../../lib/auth";
import { formatDate, formatPeso, todayIso } from "../../lib/format";
import { useProducts } from "../../lib/products";
import { useSetSupplierPrice, useSupplierPrices, type SupplierRow } from "../../lib/suppliers";

/** A supplier's agreed price per egg, with its history. Past deliveries keep the price they were costed at. */
export function Prices({ suppliers }: { suppliers: SupplierRow[] }) {
  const { canGlobally } = useAuth();
  const [picked, setPicked] = useState("");
  const supplier = suppliers.find((s) => s.id === picked) ?? suppliers[0];
  const prices = useSupplierPrices(supplier?.id ?? null);
  const products = useProducts();
  const eggs = (products.data ?? []).filter((p) => p.is_active && (p.category === "fresh_egg" || p.category === "raw_balut"));
  const setPrice = useSetSupplierPrice();
  const [productId, setProductId] = useState("");
  const [price, setPriceValue] = useState("");
  const [from, setFrom] = useState(todayIso());
  const [note, setNote] = useState("");
  const today = todayIso();

  // Newest first: the first row per product at or before today is the current price.
  const seen = new Set<string>();
  const current = new Set<string>();
  for (const r of prices.data ?? []) {
    if (r.effective_from <= today && !seen.has(r.product_id)) {
      seen.add(r.product_id);
      current.add(r.id);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!supplier) return;
    await setPrice.mutateAsync({ supplierId: supplier.id, productId: productId || eggs[0]?.id, price: Number(price), from, note: blankToNull(note) });
    setPriceValue("");
    setNote("");
  }

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 py-2">
        <Select aria-label="Supplier" className="w-64!" value={supplier?.id ?? ""} onChange={(e) => setPicked(e.target.value)}>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        {canGlobally("procurement.price") && supplier?.is_active && (
          <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Set price" className="ml-auto flex flex-wrap items-center gap-2">
            <Select aria-label="Product" className="w-auto!" value={productId || eggs[0]?.id || ""} onChange={(e) => setProductId(e.target.value)}>
              {eggs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Input aria-label="Price per egg" type="number" required min={0} step="0.01" placeholder="₱ per egg" className="w-28!" value={price} onChange={(e) => setPriceValue(e.target.value)} />
            <Input aria-label="Starts" type="date" required min={today} className="w-auto!" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input aria-label="Reason" placeholder="Reason (optional)" className="w-44!" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button type="submit" variant="primary" busy={setPrice.isPending}>
              Set price
            </Button>
          </form>
        )}
      </header>
      {setPrice.error && (
        <div className="px-4 pt-2">
          <ErrorNote error={setPrice.error} />
        </div>
      )}
      <QueryState query={prices} isEmpty={(d) => d.length === 0} empty="No agreed prices yet. Until there is one, you fill in the cost of each delivery yourself.">
        {(rows) => (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="px-4 py-2">Product</th>
                <th className="px-3 py-2 text-right">Price per egg</th>
                <th className="px-3 py-2">From</th>
                <th className="px-3 py-2">Reason</th>
                <th className="px-4 py-2">Set by</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2">{r.product_name}</td>
                  <td className="num px-3 py-2 text-right font-medium">{formatPeso(Number(r.price))}</td>
                  <td className="px-3 py-2">
                    {formatDate(r.effective_from)}{" "}
                    {r.effective_from > today ? <Badge tone="blue">Scheduled</Badge> : current.has(r.id) ? <Badge tone="green">Current</Badge> : null}
                  </td>
                  <td className="px-3 py-2 text-stone-600">{r.note}</td>
                  <td className="px-4 py-2 text-stone-600">{r.set_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
    </section>
  );
}
