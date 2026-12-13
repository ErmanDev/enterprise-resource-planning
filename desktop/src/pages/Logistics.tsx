import { Plus, Route } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { DispatchReport } from "../components/logistics/DispatchReport";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, formatInt, todayIso } from "../lib/format";
import {
  categoryLabel,
  dispatchLabel,
  dispatchTone,
  DISPATCHES_PAGE,
  useAssignDelivery,
  useCancelDelivery,
  useDispatches,
  useDispatchOut,
  useDrivers,
  useAddVehicle,
  useReceiveDelivery,
  useSetVehicleActive,
  useVehicles,
  type DispatchRow,
} from "../lib/logistics";
import { useProducts } from "../lib/products";
import { useLocations } from "../lib/setup";
import { useOnHand } from "../lib/stock";

const tabs = [
  { key: "deliveries", label: "Deliveries" },
  { key: "report", label: "Dispatch report" },
  { key: "vehicles", label: "Vehicles" },
];

export default function Logistics() {
  const [tab, setTab] = useTab(tabs);
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Route className="size-6 text-stone-500" /> Logistics
        </h1>
        <p className="text-sm text-stone-500">
          Deliveries from the warehouse and cooking area to stores, kiosks and vendors. Goods on the road are held In transit until someone at the
          destination counts them in.
        </p>
      </header>
      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {tab === "deliveries" && <Deliveries />}
      {tab === "report" && <DispatchReport />}
      {tab === "vehicles" && <Vehicles />}
    </div>
  );
}

function Deliveries() {
  const { can } = useAuth();
  const canDispatch = can("logistics.dispatch");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<"list" | "assign" | { kind: "cancel" | "receive"; d: DispatchRow }>("list");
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
    <>
      {mode === "assign" ? (
        <AssignForm onDone={done} />
      ) : mode !== "list" ? (
        mode.kind === "cancel" ? (
          <CancelForm delivery={mode.d} onDone={done} />
        ) : (
          <ReceiveForm delivery={mode.d} onDone={done} />
        )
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
                          <span className="block text-xs text-stone-500">
                            {categoryLabel[d.category]}
                            {d.to_location_id && d.recipient && ` · for ${d.recipient}`}
                          </span>
                          {d.note && <span className="block text-xs text-stone-500">{d.note}</span>}
                        </td>
                        <td className="px-3 py-2">
                          {d.driver_name ?? <span className="text-stone-500">Picked up</span>}
                          {d.plate_no && <span className="block text-xs text-stone-500">{d.plate_no}</span>}
                          {d.driver_done_at && <span className="block text-xs text-stone-500">Handed over {formatDate(d.driver_done_at)} at {new Date(d.driver_done_at).toLocaleTimeString("en-PH", { timeStyle: "short", timeZone: "Asia/Manila" })}</span>}
                          {d.driver_note && <span className="block text-xs text-red-700">Driver: {d.driver_note}</span>}
                        </td>
                        <td className="px-3 py-2">
                          {d.lines.map((l) => (
                            <span key={l.product_id} className="block">
                              <span className="num">{formatInt(l.qty)}</span> {l.product_name.toLowerCase()}
                              {l.left_after !== null && <span className="text-xs text-stone-500"> ({formatInt(l.left_after)} left)</span>}
                            </span>
                          ))}
                        </td>
                        <td className="px-3 py-2">
                          <Badge tone={dispatchTone[d.status]}>{dispatchLabel[d.status]}</Badge>
                          {d.cancel_reason && <span className="block text-xs text-stone-500">{d.cancel_reason}</span>}
                          {d.status === "received" && (
                            <span className={`block text-xs ${d.short ? "text-red-700" : "text-stone-500"}`}>
                              {d.short ? `${formatInt(d.short)} short · ` : "All arrived · "}
                              {d.received_by ?? d.recipient}
                            </span>
                          )}
                          {d.released_by && <span className="block text-xs text-stone-500">Released by {d.released_by}</span>}
                          {d.receive_note && <span className="block text-xs text-stone-500">{d.receive_note}</span>}
                        </td>
                        <td className="space-x-1 whitespace-nowrap px-4 py-2 text-right">
                          {canDispatch && d.status === "assigned" && d.planned_on <= today && (
                            <Button
                              variant="primary"
                              aria-label={`Dispatch ${d.ref_no}`}
                              busy={out.isPending && out.variables === d.id}
                              onClick={() => out.mutate(d.id, { onSuccess: () => setSaved(d.to_location_id ? `${d.ref_no} is on the road${d.driver_name ? ` with ${d.driver_name}` : ""}.` : `${d.ref_no} handed to ${d.to_name}.`) })}
                            >
                              Dispatch
                            </Button>
                          )}
                          {canDispatch && d.status === "assigned" && (
                            <Button variant="ghost" aria-label={`Cancel ${d.ref_no}`} onClick={() => setMode({ kind: "cancel", d })}>
                              Cancel
                            </Button>
                          )}
                          {d.status === "dispatched" && d.can_receive && (
                            <Button variant="primary" aria-label={`Receive ${d.ref_no}`} onClick={() => setMode({ kind: "receive", d })}>
                              Receive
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
    </>
  );
}

const OUTSIDE = "outside";

function AssignForm({ onDone }: { onDone: (msg: string | null) => void }) {
  const { canFor } = useAuth();
  const locations = (useLocations().data ?? []).filter((l) => l.is_active && l.kind !== "transit");
  const sources = locations.filter((l) => ["warehouse", "cooking", "production"].includes(l.kind) && canFor("logistics.dispatch", l.branch_id));
  const drivers = useDrivers().data ?? [];
  const vehicles = (useVehicles().data ?? []).filter((v) => v.is_active);
  const [vehicleId, setVehicleId] = useState("");
  const products = (useProducts().data ?? []).filter((p) => p.is_active);
  const assign = useAssignDelivery();
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [driverId, setDriverId] = useState<string | null>(null);
  const [recipient, setRecipient] = useState("");
  const [day, setDay] = useState(todayIso());
  const [note, setNote] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const from = fromId || sources[0]?.id || "";
  const destinations = locations.filter((l) => l.id !== from);
  const to = toId && toId !== from ? toId : (destinations[0]?.id ?? "");
  const outside = to === OUTSIDE;
  const driver = driverId ?? drivers[0]?.id ?? "";
  const onHand = new Map((useOnHand(from).data ?? []).map((r) => [r.product_id, r.qty]));
  const lines = products.map((p) => ({ product_id: p.id, qty: Number(qty[p.id] || 0) })).filter((l) => l.qty > 0);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const d = await assign.mutateAsync({
      fromId: from,
      toId: outside ? null : to,
      driverId: driver || null,
      vehicleId: driver ? vehicleId || null : null,
      recipient: blankToNull(recipient),
      day,
      lines,
      note: blankToNull(note),
    });
    onDone(`${d.ref_no} assigned: ${formatInt(lines.reduce((s, l) => s + l.qty, 0))} items to ${outside ? recipient : locations.find((l) => l.id === to)?.name}.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Assign delivery" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Assign a delivery</h2>
      <div className="grid grid-cols-3 gap-3">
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
            <option value={OUTSIDE}>Someone outside the company…</option>
          </Select>
        </Field>
        <Field label={outside ? "Who receives it" : "Receiving person"} required={outside}>
          <Input required={outside} placeholder={outside ? "Name" : "Name (optional)"} value={recipient} onChange={(e) => setRecipient(e.target.value)} />
        </Field>
        <Field label="Driver">
          <Select value={driver} onChange={(e) => setDriverId(e.target.value)}>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name}
              </option>
            ))}
            <option value="">No driver, picked up by the receiver</option>
          </Select>
        </Field>
        <Field label="Vehicle">
          <Select disabled={!driver} value={driver ? vehicleId : ""} onChange={(e) => setVehicleId(e.target.value)}>
            <option value="">Not set</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.plate_no}
                {v.description ? ` · ${v.description}` : ""}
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
      <Field label={outside ? "Reason" : "Note"} required={outside}>
        <Input required={outside} placeholder={outside ? "e.g. Donation to the barangay fiesta" : "e.g. Afternoon run, pick up empty trays"} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className="text-xs text-stone-500">Stock leaves the source when you press Dispatch on the day, not now. Wholesale customers are served under Wholesale.</p>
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
          {d.from_name} → {d.to_name} · {d.driver_name ?? "picked up"} · {formatDate(d.planned_on)} · {formatInt(d.units)} items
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

function ReceiveForm({ delivery: d, onDone }: { delivery: DispatchRow; onDone: (msg: string | null) => void }) {
  const receive = useReceiveDelivery();
  const [got, setGot] = useState<Record<string, string>>(Object.fromEntries(d.lines.map((l) => [l.product_id, String(l.qty)])));
  const [note, setNote] = useState("");
  const counts = d.lines.map((l) => ({ ...l, got: got[l.product_id] === "" ? NaN : Number(got[l.product_id]) }));
  const bad = counts.some((l) => !Number.isInteger(l.got) || l.got < 0 || l.got > l.qty);
  const short = counts.reduce((s, l) => s + (Number.isInteger(l.got) ? l.qty - l.got : 0), 0);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (bad) return;
    await receive.mutateAsync({ id: d.id, lines: counts.map((l) => ({ product_id: l.product_id, received: l.got })), note: blankToNull(note) });
    onDone(`${d.ref_no} received at ${d.to_name}${short ? `: ${formatInt(short)} short` : ", all arrived"}.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={`Receive ${d.ref_no}`} className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <div>
        <h2 className="font-semibold">Receive {d.ref_no}</h2>
        <p className="text-sm text-stone-500">
          {d.from_name} → {d.to_name}
          {d.driver_name && ` · ${d.driver_name}`}
          {d.plate_no && ` · ${d.plate_no}`} · count what actually arrived
        </p>
      </div>
      <table className="w-full max-w-xl text-sm">
        <thead className="text-left text-xs text-stone-500">
          <tr className="border-b border-stone-200">
            <th className="py-2">Product</th>
            <th className="px-3 py-2 text-right">Sent</th>
            <th className="py-2 pl-3">Arrived</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-stone-100">
          {counts.map((l) => (
            <tr key={l.product_id}>
              <td className="py-1.5">{l.product_name}</td>
              <td className="num px-3 py-1.5 text-right">{formatInt(l.qty)}</td>
              <td className="py-1.5 pl-3">
                <Input
                  aria-label={`Arrived, ${l.product_name}`}
                  type="number"
                  min={0}
                  max={l.qty}
                  step={1}
                  className="w-28!"
                  value={got[l.product_id] ?? ""}
                  onChange={(e) => setGot({ ...got, [l.product_id]: e.target.value })}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Field label={short > 0 ? "What happened to the missing items" : "Note"} required={short > 0}>
        <Input required={short > 0} placeholder={short > 0 ? "e.g. Two cracked on the rough road" : ""} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className={`text-sm ${bad ? "text-red-700" : short ? "text-amber-700" : "text-emerald-700"}`}>
        {bad ? "Arrived is between 0 and what was sent." : short ? `${formatInt(short)} short` : "Everything arrived."}
      </p>
      {receive.error && <ErrorNote error={receive.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={bad} busy={receive.isPending}>
          Confirm received
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}

function Vehicles() {
  const { can } = useAuth();
  const canManage = can("logistics.dispatch");
  const q = useVehicles();
  const add = useAddVehicle();
  const setActive = useSetVehicleActive();
  const [plate, setPlate] = useState("");
  const [description, setDescription] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await add.mutateAsync({ plate: plate.trim().toUpperCase(), description: blankToNull(description) });
    setPlate("");
    setDescription("");
  }

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      {canManage && (
        <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Add vehicle" className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 py-2">
          <Input aria-label="Plate number" required placeholder="Plate number, e.g. MAB 1234" className="w-56!" value={plate} onChange={(e) => setPlate(e.target.value)} />
          <Input aria-label="Description" placeholder="e.g. Multicab, motorcycle with box" className="w-72!" value={description} onChange={(e) => setDescription(e.target.value)} />
          <Button type="submit" variant="primary" busy={add.isPending}>
            <Plus className="size-4" /> Add vehicle
          </Button>
        </form>
      )}
      {(add.error || setActive.error) && (
        <div className="px-4 pt-2">
          <ErrorNote error={add.error ?? setActive.error} />
        </div>
      )}
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No vehicles yet.">
        {(rows) => (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="px-4 py-2">Plate number</th>
                <th className="px-3 py-2">Description</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((v) => (
                <tr key={v.id} className={v.is_active ? "" : "text-stone-400"}>
                  <td className="px-4 py-2 font-medium">
                    {v.plate_no} {!v.is_active && <Badge>Not in use</Badge>}
                  </td>
                  <td className="px-3 py-2">{v.description}</td>
                  <td className="px-4 py-2 text-right">
                    {canManage && (
                      <Button variant="ghost" onClick={() => setActive.mutate({ id: v.id, active: !v.is_active })}>
                        {v.is_active ? "Take out of use" : "Put back in use"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
    </section>
  );
}
