import { ArrowLeft, Package } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { Badge, ErrorNote, QueryState, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, formatPeso, todayIso } from "../lib/format";
import { categoryLabel, channelLabel, usePriceHistory, useProduct, useSetPrice, useSetProductActive, type PriceChannel } from "../lib/products";
import { useBranches } from "../lib/setup";

const stateTone = { current: "green", scheduled: "amber", replaced: "stone" } as const;
const stateLabel = { current: "In force", scheduled: "Scheduled", replaced: "Replaced" } as const;

export default function ProductDetail() {
  const { id } = useParams();
  const { can, canGlobally } = useAuth();
  const q = useProduct(id);
  const history = usePriceHistory(id);
  const setActive = useSetProductActive();

  if (q.isPending) return <div className="flex justify-center p-10"><Spinner /></div>;
  if (q.error) return <div className="p-6"><ErrorNote error={q.error} /></div>;
  const p = q.data;
  // shortcut: only company-wide price managers (the CEO) get the form; add a branch-limited picker if a branch role ever gets this permission.
  const canPrice = p.is_active && canGlobally("product.price.manage");

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6">
      <Link to="/products" className="inline-flex items-center gap-1 text-sm text-stone-600 hover:text-stone-900">
        <ArrowLeft className="size-4" /> Products
      </Link>
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Package className="size-6 text-stone-500" /> {p.name}
            {!p.is_active && <Badge>Inactive</Badge>}
          </h1>
          <p className="text-sm text-stone-500">
            <span className="num">{p.ref_no}</span> · {categoryLabel[p.category]} · sold per {p.unit}
          </p>
        </div>
        {can("product.manage") && (
          <Button busy={setActive.isPending} onClick={() => setActive.mutate({ id: p.id, is_active: !p.is_active })}>
            {p.is_active ? "Deactivate" : "Activate"}
          </Button>
        )}
      </header>
      {setActive.error && <ErrorNote error={setActive.error} />}

      {canPrice && <PriceForm productId={p.id} />}

      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <h2 className="border-b border-stone-100 px-4 py-3 text-sm font-semibold">Price history</h2>
        <QueryState query={history} isEmpty={(d) => d.length === 0} empty="No prices set yet.">
          {(rows) => (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="text-left text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2">From</th>
                    <th className="px-3 py-2">Channel</th>
                    <th className="px-3 py-2">Branch</th>
                    <th className="px-3 py-2 text-right">Price</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-4 py-2">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {rows.map((r) => (
                    <tr key={r.id} className={r.state === "replaced" ? "text-stone-500" : ""}>
                      <td className="px-4 py-2">{formatDate(r.effective_from)}</td>
                      <td className="px-3 py-2">{channelLabel[r.channel]}</td>
                      <td className="px-3 py-2">{r.branch_name}</td>
                      <td className="num px-3 py-2 text-right font-medium">{formatPeso(r.price)}</td>
                      <td className="px-3 py-2">
                        <Badge tone={stateTone[r.state]}>{stateLabel[r.state]}</Badge>
                      </td>
                      <td className="px-4 py-2 text-xs text-stone-500">
                        {r.note}
                        {r.set_by_name && <span className="block">Set by {r.set_by_name}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </section>
    </div>
  );
}

/** A new price from a date on. Past prices are never edited; a correction is a new price. */
function PriceForm({ productId }: { productId: string }) {
  const save = useSetPrice();
  const branches = useBranches();
  const empty = { channel: "retail" as PriceChannel, branchId: "", price: "", from: todayIso(), note: "" };
  const [f, setF] = useState(empty);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await save.mutateAsync({
      productId,
      channel: f.channel,
      price: Number(f.price),
      effectiveFrom: f.from,
      branchId: blankToNull(f.branchId),
      note: blankToNull(f.note),
    });
    setF(empty);
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e).catch(() => undefined)}
      className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-sm"
    >
      <h2 className="text-sm font-semibold">Set a price</h2>
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Channel">
          <Select value={f.channel} onChange={set("channel")}>
            {(Object.keys(channelLabel) as PriceChannel[]).map((c) => (
              <option key={c} value={c}>
                {channelLabel[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Branch">
          <Select value={f.branchId} onChange={set("branchId")}>
            <option value="">All branches</option>
            {branches.data
              ?.filter((b) => b.is_active)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} only
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Price (₱)" required>
          <Input required type="number" inputMode="decimal" min="0" step="0.01" value={f.price} onChange={set("price")} />
        </Field>
        <Field label="Starts on" required>
          <Input required type="date" min={todayIso()} value={f.from} onChange={set("from")} />
        </Field>
      </div>
      <Field label="Note" hint="Why it changed, e.g. feed cost increase. Kept with the price.">
        <Input value={f.note} onChange={set("note")} />
      </Field>
      {save.error && <ErrorNote error={save.error} />}
      <div className="flex items-center justify-end gap-3">
        <p className="mr-auto text-xs text-stone-500">Sales already made keep the price they were sold at.</p>
        <Button type="submit" variant="primary" busy={save.isPending}>
          Save price
        </Button>
      </div>
    </form>
  );
}
