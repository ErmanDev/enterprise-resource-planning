import { Plus, Route } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { Pager } from "../components/Pager";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, formatInt, todayIso } from "../lib/format";
import {
  dispatchLabel,
  dispatchTone,
  DISPATCHES_PAGE,
  useAssignDelivery,
  useCancelDelivery,
  useDispatches,
  useDispatchOut,
  useDrivers,
  type DispatchRow,
} from "../lib/logistics";
import { useProducts } from "../lib/products";
import { useLocations } from "../lib/setup";
import { useOnHand } from "../lib/stock";

export default function Logistics() {
  const { can } = useAuth();
  const canDispatch = can("logistics.dispatch");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<"list" | "assign" | DispatchRow>("list");
  const [saved, setSaved] = useState<string | null>(null);
  const list = useDispatches(status, page);
  const out = useDispatchOut();
  const today = todayIso();
  const done = (msg: string | null) => {
    setMode("list");
    setSaved(msg);
    if (msg) setPage(0);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Route className="size-6 text-stone-500" /> Logistics
        </h1>
        <p className="text-sm text-stone-500">Deliveries from the warehouse and cooking area to stores, kiosks and vendors. Goods on the road are held In transit until received.</p>
      </header>

      {mode === "assign" ? (
        <AssignForm onDone={done} />
      ) : mode !== "list" ? (
        <CancelForm delivery={mode} onDone={done} />
      ) : (
        <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
          <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
            <p className="flex-1 text-sm text-emerald-700">{saved}</p>
            <Select
              aria-label="Status"
              className="w-44!"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All deliveries</option>
              {Object.entries(dispatchLabel).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
            {canDispatch && (
              <Button variant="primary" onClick={() => setMode("assign")}>
                <Plus className="size-4" /> Assign delivery
              </Button>
            )}
          </header>
          {out.error && (
            <div className="px-4 pt-2">
              <ErrorNote error={out.error} />
            </div>
          )}
          <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No deliveries yet.">
            {({ rows, total }) => (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="text-left text-xs text-stone-500">
                    <tr className="border-b border-stone-200">
                      <th className="px-4 py-2">Delivery</th>
                      <th className="px-3 py-2">Route</th>
                      <th className="px-3 py-2">Driver</th>
                      <th className="px-3 py-2">Goods</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-4 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {rows.map((d) => (
                      <tr key={d.id} className="align-top">
                        <td className="px-4 py-2">
                          {d.ref_no}
                          <span className="block text-xs text-stone-500">{formatDate(d.planned_on)}</span>
                        </td>
                        <td className="px-3 py-2">
                          {d.from_name} → {d.to_name}
                          {d.note && <span className="block text-xs text-stone-500">{d.note}</span>}
                        </td>
                        <td className="px-3 py-2">{d.driver_name}</td>
                        <td className="px-3 py-2">
                          {d.lines.map((l) => (
                            <span key={l.product_id} className="block">
                              <span className="num">{formatInt(l.qty)}</span> {l.product_name.toLowerCase()}
                            </span>
                          ))}
                        </td>
                        <td className="px-3 py-2">
                          <Badge tone={dispatchTone[d.status]}>{dispatchLabel[d.status]}</Badge>
                          {d.cancel_reason && <span className="block text-xs text-stone-500">{d.cancel_reason}</span>}
                        </td>
                        <td className="space-x-1 whitespace-nowrap px-4 py-2 text-right">
                          {canDispatch && d.status === "assigned" && d.planned_on <= today && (
                            <Button
                              variant="primary"
                              aria-label={`Dispatch ${d.ref_no}`}
                              busy={out.isPending && out.variables === d.id}
                              onClick={() => out.mutate(d.id, { onSuccess: () => setSaved(`${d.ref_no} is on the road with ${d.driver_name}.`) })}
                            >
                              Dispatch
                            </Button>
                          )}
                          {canDispatch && d.status === "assigned" && (
                            <Button variant="ghost" aria-label={`Cancel ${d.ref_no}`} onClick={() => setMode(d)}>
                              Cancel
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pager page={page} total={total} size={DISPATCHES_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
              </div>
            )}
          </QueryState>
        </section>
      )}
    </div>
  );
}

function AssignForm({ onDone }: { onDone: (msg: string | null) => void }) {
  const { canFor } = useAuth();
  const locations = (useLocations().data ?? []).filter((l) => l.is_active && l.kind !== "transit");
  const sources = locations.filter((l) => ["warehouse", "cooking", "production"].includes(l.kind) && canFor("logistics.dispatch", l.branch_id));
  const drivers = useDrivers().data ?? [];
  const products = (useProducts().data ?? []).filter((p) => p.is_active);
  const assign = useAssignDelivery();
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [driverId, setDriverId] = useState("");
  const [day, setDay] = useState(todayIso());
  const [note, setNote] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const from = fromId || sources[0]?.id || "";
  const destinations = locations.filter((l) => l.id !== from);
  const to = toId && toId !== from ? toId : (destinations[0]?.id ?? "");
  const onHand = new Map((useOnHand(from).data ?? []).map((r) => [r.product_id, r.qty]));
  const lines = products.map((p) => ({ product_id: p.id, qty: Number(qty[p.id] || 0) })).filter((l) => l.qty > 0);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const d = await assign.mutateAsync({ fromId: from, toId: to, driverId: driverId || drivers[0]?.id, day, lines, note: blankToNull(note) });
    onDone(`${d.ref_no} assigned: ${formatInt(lines.reduce((s, l) => s + l.qty, 0))} items to ${locations.find((l) => l.id === to)?.name}.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Assign delivery" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Assign a delivery</h2>
      <div className="grid grid-cols-4 gap-3">
        <Field label="From" required>
          <Select required value={from} onChange={(e) => setFromId(e.target.value)}>
            {sources.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="To" required>
          <Select required value={to} onChange={(e) => setToId(e.target.value)}>
            {destinations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Driver" required>
          <Select required value={driverId || drivers[0]?.id || ""} onChange={(e) => setDriverId(e.target.value)}>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date" required>
          <Input type="date" required min={todayIso()} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-stone-500">
          <tr className="border-b border-stone-200">
            <th className="py-2">Product</th>
            <th className="px-3 py-2 text-right">On hand at source</th>
            <th className="py-2 pl-3">Quantity</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {products.map((p) => {
            const have = onHand.get(p.id) ?? 0;
            const want = Number(qty[p.id] || 0);
            return (
              <tr key={p.id}>
                <td className="py-1.5">{p.name}</td>
                <td className={`num px-3 py-1.5 text-right ${want > have ? "text-red-700" : ""}`}>{formatInt(have)}</td>
                <td className="py-1.5 pl-3">
                  <Input
                    aria-label={`Quantity, ${p.name}`}
                    type="number"
                    min={0}
                    step={1}
                    className="w-28!"
                    value={qty[p.id] ?? ""}
                    onChange={(e) => setQty({ ...qty, [p.id]: e.target.value })}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Field label="Note">
        <Input placeholder="e.g. Afternoon run, pick up empty trays" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className="text-xs text-stone-500">Stock leaves the source when you press Dispatch on the day, not now.</p>
      {assign.error && <ErrorNote error={assign.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!lines.length || !from || !to} busy={assign.isPending}>
          Assign delivery
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}

function CancelForm({ delivery: d, onDone }: { delivery: DispatchRow; onDone: (msg: string | null) => void }) {
  const cancel = useCancelDelivery();
  const [reason, setReason] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await cancel.mutateAsync({ id: d.id, reason });
    onDone(`${d.ref_no} cancelled.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={`Cancel ${d.ref_no}`} className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <div>
        <h2 className="font-semibold">Cancel {d.ref_no}</h2>
        <p className="text-sm text-stone-500">
          {d.from_name} → {d.to_name} · {d.driver_name} · {formatDate(d.planned_on)} · {formatInt(d.units)} items
        </p>
      </div>
      <Field label="Reason" required>
        <Input required placeholder="e.g. Truck broke down; moved to tomorrow" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {cancel.error && <ErrorNote error={cancel.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="danger" busy={cancel.isPending}>
          Cancel delivery
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}
