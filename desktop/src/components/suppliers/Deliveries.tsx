import { PackagePlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ExportButton } from "../ExportButton";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { Pager } from "../Pager";
import { ErrorNote, QueryState } from "../ui";
import { useAuth } from "../../lib/auth";
import type { Column } from "../../lib/export";
import { formatDate, formatInt, formatPeso, todayIso } from "../../lib/format";
import { useProducts } from "../../lib/products";
import { useLocations } from "../../lib/setup";
import {
  allDeliveries,
  priceOn,
  useDeliveries,
  useRecordDelivery,
  useSetDeliveryCost,
  useSupplierPrices,
  type DeliveryLine,
  type DeliveryRow,
  type SupplierRow,
} from "../../lib/suppliers";
import { PAGE_SIZE } from "../../lib/paging";

/** Egg deliveries from suppliers: receive one, or look back through them. */
export function Deliveries({ suppliers }: { suppliers: SupplierRow[] }) {
  const { canFor, canGlobally } = useAuth();
  const seesCost = canGlobally("costing.view");
  const setsPrice = canGlobally("procurement.price");
  const locations = useLocations();
  const receiveAt = (locations.data ?? []).filter((l) => l.is_active && (l.kind === "warehouse" || l.kind === "production") && canFor("procurement.receive", l.branch_id));
  const [supplierId, setSupplierId] = useState("");
  const [noCost, setNoCost] = useState(false);
  const [page, setPage] = useState(0);
  const [receiving, setReceiving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const list = useDeliveries(supplierId, noCost, page);

  if (receiving) {
    return (
      <DeliveryForm
        suppliers={suppliers.filter((s) => s.is_active)}
        locations={receiveAt}
        setsPrice={setsPrice}
        onDone={(msg) => {
          setReceiving(false);
          setSaved(msg);
          setPage(0);
        }}
      />
    );
  }

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-emerald-700">{saved}</p>
        <Select
          aria-label="Supplier"
          className="w-64!"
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
        {seesCost && (
          <label className="flex items-center gap-2 text-sm text-stone-700">
            <input
              type="checkbox"
              checked={noCost}
              onChange={(e) => {
                setNoCost(e.target.checked);
                setPage(0);
              }}
            />
            Cost not filled in
          </label>
        )}
        <ExportButton
          name={`Egg deliveries ${todayIso()}`}
          rows={async () => (await allDeliveries(supplierId, noCost)).flatMap((d) => d.lines.map((l) => ({ d, l })))}
          columns={seesCost ? [...columns, ...costColumns] : columns}
        />
        {receiveAt.length > 0 && (
          <Button variant="primary" onClick={() => setReceiving(true)}>
            <PackagePlus className="size-4" /> Receive delivery
          </Button>
        )}
      </header>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={noCost ? "Every delivery has a cost." : "No deliveries yet."}>
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Delivery</th>
                  <th className="px-3 py-2">Supplier</th>
                  <th className="px-3 py-2">Eggs</th>
                  <th className="px-3 py-2 text-right">Broken</th>
                  {seesCost && <th className="px-4 py-2 text-right">Cost</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((d) => (
                  <tr key={d.id} className="align-top">
                    <td className="px-4 py-2">
                      {d.ref_no}
                      <span className="block text-xs text-stone-500">
                        {formatDate(d.received_on)} · {d.location_name}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {d.supplier_name}
                      {d.received_by && <span className="block text-xs text-stone-500">received by {d.received_by}</span>}
                    </td>
                    <td className="px-3 py-2">
                      {d.lines.map((l) => (
                        <span key={l.product_id} className="block">
                          <span className="num">{formatInt(l.accepted)}</span> good {l.product_name.toLowerCase()}
                          {l.unit_cost !== null && ` @ ${formatPeso(Number(l.unit_cost))}`}
                          {setsPrice && <CostEdit delivery={d} line={l} />}
                        </span>
                      ))}
                      {d.note && <span className="block text-xs text-stone-500">{d.note}</span>}
                    </td>
                    <td className={`num px-3 py-2 text-right ${d.broken ? "text-red-700" : ""}`}>
                      {formatInt(d.broken)} of {formatInt(d.delivered)}
                    </td>
                    {seesCost && (
                      <td className="num px-4 py-2 text-right font-medium">
                        {d.total_cost === null ? <span className="text-xs font-normal text-amber-700">Not filled in</span> : formatPeso(Number(d.total_cost))}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

type LineRow = { d: DeliveryRow; l: DeliveryLine };
const columns: Column<LineRow>[] = [
  ["Delivery", ({ d }) => d.ref_no],
  ["Date", ({ d }) => d.received_on],
  ["Supplier", ({ d }) => d.supplier_name],
  ["Received at", ({ d }) => d.location_name],
  ["Received by", ({ d }) => d.received_by],
  ["Product", ({ l }) => l.product_name],
  ["Delivered", ({ l }) => l.delivered],
  ["Broken", ({ l }) => l.broken],
  ["Good", ({ l }) => l.accepted],
  ["Note", ({ d }) => d.note],
];
const costColumns: Column<LineRow>[] = [
  ["Cost per egg", ({ l }) => (l.unit_cost === null ? null : Number(l.unit_cost))],
  ["Cost", ({ l }) => (l.cost === null ? null : Number(l.cost))],
];

/** The CEO's price for one delivery line: filled in later, or corrected. */
function CostEdit({ delivery, line }: { delivery: DeliveryRow; line: DeliveryLine }) {
  const set = useSetDeliveryCost();
  const [open, setOpen] = useState(false);
  const [cost, setCost] = useState("");
  if (!open)
    return (
      <button
        type="button"
        className="ml-2 text-xs font-medium text-brand-700 underline"
        aria-label={`${line.unit_cost === null ? "Fill in" : "Change"} cost, ${delivery.ref_no} ${line.product_name}`}
        onClick={() => {
          set.reset();
          setCost(line.unit_cost === null ? "" : String(line.unit_cost));
          setOpen(true);
        }}
      >
        {line.unit_cost === null ? "Fill in cost" : "Change"}
      </button>
    );
  return (
    <form
      className="mt-1 flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        set.mutate({ deliveryId: delivery.id, productId: line.product_id, cost: Number(cost) }, { onSuccess: () => setOpen(false) });
      }}
    >
      <Input aria-label="Cost per egg" type="number" required min={0} step="0.01" placeholder="₱ per egg" className="w-28!" value={cost} onChange={(e) => setCost(e.target.value)} />
      <Button type="submit" variant="primary" busy={set.isPending}>
        Save
      </Button>
      <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
      {set.error && <ErrorNote error={set.error} />}
    </form>
  );
}

function DeliveryForm({
  suppliers,
  locations,
  setsPrice,
  onDone,
}: {
  suppliers: SupplierRow[];
  locations: { id: string; name: string }[];
  setsPrice: boolean;
  onDone: (msg: string | null) => void;
}) {
  const products = useProducts();
  const eggs = (products.data ?? []).filter((p) => p.is_active && (p.category === "fresh_egg" || p.category === "raw_balut"));
  const record = useRecordDelivery();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [locationId, setLocationId] = useState(locations[0]?.id ?? "");
  const [day, setDay] = useState(todayIso());
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Record<string, { delivered: string; broken: string; cost: string }>>({});
  const prices = useSupplierPrices(setsPrice ? supplierId || null : null);

  const n = (s: string | undefined) => (s && s.trim() !== "" ? Number(s) : 0);
  const rows = eggs.map((p) => {
    const l = lines[p.id] ?? { delivered: "", broken: "", cost: "" };
    const agreed = priceOn(prices.data ?? [], p.id, day);
    const unit = l.cost.trim() !== "" ? Number(l.cost) : agreed;
    const good = n(l.delivered) - n(l.broken);
    return { p, l, agreed, unit, good, cost: unit === null ? null : good * Number(unit) };
  });
  const used = rows.filter((r) => n(r.l.delivered) > 0);
  const problem = rows.find((r) => n(r.l.broken) > n(r.l.delivered))
    ? "Broken can't be more than delivered."
    : null;
  const unpriced = setsPrice ? used.find((r) => r.unit === null) : undefined;
  const total = used.reduce((s, r) => s + (r.cost ?? 0), 0);
  const set = (id: string, k: "delivered" | "broken" | "cost", v: string) => setLines({ ...lines, [id]: { ...(lines[id] ?? { delivered: "", broken: "", cost: "" }), [k]: v } });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!used.length || problem) return;
    const d = await record.mutateAsync({
      supplierId,
      locationId,
      day,
      lines: used.map((r) => ({ product_id: r.p.id, delivered: n(r.l.delivered), broken: n(r.l.broken), unit_cost: r.l.cost.trim() !== "" ? Number(r.l.cost) : null })),
      note: blankToNull(note),
    });
    onDone(`${d.ref_no} received: ${formatInt(used.reduce((s, r) => s + r.good, 0))} good eggs${d.total_cost === null ? "" : `, ${formatPeso(Number(d.total_cost))}`}.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Receive delivery" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Receive a delivery</h2>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Supplier" required>
          <Select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Received at" required>
          <Select required value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date" required>
          <Input
            type="date"
            required
            max={todayIso()}
            min={new Date(Date.parse(todayIso()) - 7 * 86_400_000).toISOString().slice(0, 10)}
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </Field>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-stone-500">
          <tr className="border-b border-stone-200">
            <th className="py-2">Product</th>
            <th className="px-3 py-2">Delivered</th>
            <th className="px-3 py-2">Broken on arrival</th>
            {setsPrice && <th className="px-3 py-2">Price per egg</th>}
            <th className="px-3 py-2 text-right">Good eggs</th>
            {setsPrice && <th className="py-2 text-right">Cost</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {rows.map(({ p, l, agreed, good, cost }) => (
            <tr key={p.id}>
              <td className="py-2">{p.name}</td>
              <td className="px-3 py-2">
                <Input aria-label={`Delivered, ${p.name}`} type="number" min={0} step={1} className="w-28!" value={l.delivered} onChange={(e) => set(p.id, "delivered", e.target.value)} />
              </td>
              <td className="px-3 py-2">
                <Input aria-label={`Broken, ${p.name}`} type="number" min={0} step={1} className="w-28!" value={l.broken} onChange={(e) => set(p.id, "broken", e.target.value)} />
              </td>
              {setsPrice && <td className="px-3 py-2">
                <Input
                  aria-label={`Price per egg, ${p.name}`}
                  type="number"
                  min={0}
                  step="0.01"
                  className="w-32!"
                  placeholder={agreed === null ? "No agreed price" : `${formatPeso(Number(agreed))} agreed`}
                  value={l.cost}
                  onChange={(e) => set(p.id, "cost", e.target.value)}
                />
              </td>}
              <td className="num px-3 py-2 text-right">{n(l.delivered) ? formatInt(good) : ""}</td>
              {setsPrice && <td className="num py-2 text-right">{n(l.delivered) && cost !== null ? formatPeso(cost) : ""}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <Field label="Note">
        <Input placeholder="e.g. Two trays cracked in transit" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className="text-sm">
        {setsPrice && (
          <>
            Total <span className="num font-semibold">{formatPeso(total)}</span> ·{" "}
          </>
        )}
        <span className="text-stone-500">Only good eggs go into stock.</span>
        {unpriced && <span className="text-amber-700"> No agreed price for {unpriced.p.name.toLowerCase()}: you can save now and fill in the cost later.</span>}
      </p>
      {problem && <p className="text-sm text-red-700">{problem}</p>}
      {record.error && <ErrorNote error={record.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!used.length || !!problem} busy={record.isPending}>
          Save delivery
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
