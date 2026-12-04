import { Package, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button, Field, Input, Select } from "../components/form";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, formatPeso } from "../lib/format";
import { categoryLabel, useAddProduct, useProducts, type ProductCategory } from "../lib/products";

const price = (n: number | null) => (n === null ? <span className="text-stone-500">—</span> : formatPeso(n));

export default function Products() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = useProducts();
  const adding = params.get("new") === "1" && can("product.manage");

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Package className="size-6 text-stone-500" /> Products & prices
          </h1>
          <p className="text-sm text-stone-500">Prices shown are today's company-wide prices. A branch can have its own.</p>
        </div>
        {can("product.manage") && !adding && (
          <Button variant="primary" onClick={() => setParams({ new: "1" })}>
            <Plus className="size-4" /> Add product
          </Button>
        )}
      </header>

      {adding && (
        <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold">Add a product</h2>
          <ProductForm onSaved={(id) => navigate(`/products/${id}`)} onCancel={() => setParams({})} />
        </section>
      )}

      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No products yet.">
        {(rows) => (
          <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs text-stone-500">
                <tr>
                  <th className="px-4 py-2.5">Product</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5 text-right">Retail</th>
                  <th className="px-3 py-2.5 text-right">Wholesale</th>
                  <th className="px-4 py-2.5">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((p) => (
                  <tr key={p.id} className="relative hover:bg-brand-50/40">
                    <td className="px-4 py-2.5">
                      <Link to={`/products/${p.id}`} className="font-medium after:absolute after:inset-0">
                        {p.name}
                      </Link>
                      <div className="num text-xs text-stone-500">
                        {p.ref_no} · per {p.unit}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">{categoryLabel[p.category]}</td>
                    <td className="num px-3 py-2.5 text-right">{price(p.retail_price)}</td>
                    <td className="num px-3 py-2.5 text-right">{price(p.wholesale_price)}</td>
                    <td className="space-x-1.5 px-4 py-2.5 text-xs text-stone-500">
                      {!p.is_active && <Badge>Inactive</Badge>}
                      {p.branch_prices > 0 && <Badge tone="blue">{p.branch_prices} branch price{p.branch_prices > 1 ? "s" : ""}</Badge>}
                      {p.next_change_on && <Badge tone="amber">Changes {formatDate(p.next_change_on)}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </div>
  );
}

function ProductForm({ onSaved, onCancel }: { onSaved: (id: string) => void; onCancel: () => void }) {
  const add = useAddProduct();
  const [f, setF] = useState({ name: "", category: "cooked_balut" as ProductCategory, unit: "piece" });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const res = await add.mutateAsync({ name: f.name.trim(), category: f.category, unit: f.unit.trim() || "piece" });
    onSaved(res.id);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Name" required>
          <Input required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Cooked balut" />
        </Field>
        <Field label="Category" required hint="Decides how it is handled and reported; can't be changed later.">
          <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as ProductCategory })}>
            {(Object.keys(categoryLabel) as ProductCategory[]).map((c) => (
              <option key={c} value={c}>
                {categoryLabel[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Sold per" required hint="e.g. piece, tray of 30">
          <Input required value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
        </Field>
      </div>
      {add.error && (
        <ErrorNote error={add.error.message.includes("products_name_key") ? new Error("A product with this name already exists.") : add.error} />
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={add.isPending}>
          Add product
        </Button>
      </div>
    </form>
  );
}
