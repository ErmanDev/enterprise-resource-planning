import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import { formatDate, formatInt, todayIso } from "../../lib/format";
import {
  categoryLabel,
  dispatchLabel,
  dispatchTone,
  useAssignDelivery,
  useCancelDelivery,
  useDispatches,
  useDispatchOut,
  useDrivers,
  useReceiveDelivery,
  useRejectDelivery,
  useVehicles,
  type DispatchCategory,
  type DispatchRow,
} from "../../lib/logistics";
import { useProducts } from "../../lib/products";
import { useLocations } from "../../lib/setup";
import { useOnHand } from "../../lib/stock";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { Pager } from "../Pager";
import { Badge, ErrorNote, QueryState } from "../ui";
import { AllocateForm } from "./AllocateForm";
import { PAGE_SIZE } from "../../lib/paging";

const when = (iso: string) => new Date(iso).toLocaleString("en-PH", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" });
const as = (role: string | null) => (role ? ` (${role})` : "");

/**
 * Every dispatch, newest first, with releasing, receiving and cancelling.
 * With `allocateTo` it is the vendors' allocation history instead: only goods
 * for vendors and kiosks, and Allocate stock in place of New dispatch.
 */
export function Deliveries({ allocateTo }: { allocateTo?: string | null }) {
  const { can } = useAuth();
  const vendorsOnly = allocateTo !== undefined;
  const canCreate = can("logistics.dispatch") || (vendorsOnly && can("vendor.allocate"));
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<"list" | "assign" | { kind: "cancel" | "receive"; d: DispatchRow }>(allocateTo ? "assign" : "list");
  const [saved, setSaved] = useState<string | null>(null);
  const list = useDispatches(status, vendorsOnly ? "vendor" : category, page);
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
        vendorsOnly ? <AllocateForm toId={allocateTo} onDone={done} /> : <AssignForm onDone={done} />
      ) : mode !== "list" ? (
        mode.kind === "cancel" ? (
          <CancelForm delivery={mode.d} onDone={done} />
        ) : (
          <ReceiveForm delivery={mode.d} onDone={done} />
        )
      ) : (
        <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
          <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
            <p role="status" className="flex-1 text-sm text-emerald-700">
              {saved}
            </p>
            {!vendorsOnly && (
              <Select
                aria-label="Type"
                className="w-40!"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">All types</option>
                {Object.entries(categoryLabel)
                  .filter(([k]) => k !== "wholesale") // wholesale goes out through its orders
                  .map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
              </Select>
            )}
            <Select
              aria-label="Status"
              className="w-44!"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(0);
              }}
            >
              <option value="">Any status</option>
              {Object.entries(dispatchLabel).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </Select>
            {canCreate && (
              <Button variant="primary" onClick={() => setMode("assign")}>
                <Plus className="size-4" /> {vendorsOnly ? "Allocate stock" : "New dispatch"}
              </Button>
            )}
          </header>
          {out.error && (
            <div className="px-4 pt-2">
              <ErrorNote error={out.error} />
            </div>
          )}
          <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={vendorsOnly ? "Nothing allocated yet." : "No dispatches yet."}>
            {({ rows, total }) => (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="text-left text-xs text-stone-500">
                    <tr className="border-b border-stone-200">
                      <th className="px-4 py-2">{vendorsOnly ? "Allocation" : "Dispatch"}</th>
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
                          <span className="block text-xs text-stone-500">{d.dispatched_at ? when(d.dispatched_at) : `Planned ${formatDate(d.planned_on)}`}</span>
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
                            <span key={l.product_id} className="block whitespace-nowrap">
                              <span className="num">{formatInt(l.qty)}</span> {l.product_name.toLowerCase()}
                              {l.left_after !== null && <span className="text-xs text-stone-500"> ({formatInt(l.left_after)} left)</span>}
                            </span>
                          ))}
                        </td>
                        <td className="px-3 py-2">
                          <Badge tone={dispatchTone[d.status]}>{dispatchLabel[d.status]}</Badge>
                          {d.cancelled_by && (
                            <span className="block text-xs text-stone-500">
                              {d.cancelled_at && when(d.cancelled_at)} by {d.cancelled_by}
                              {as(d.cancelled_role)}: {d.cancel_reason}
                            </span>
                          )}
                          {d.status === "received" && (
                            <span className={`block text-xs ${d.short ? "text-red-700" : "text-stone-500"}`}>
                              {d.short ? `${formatInt(d.short)} short · ` : "All arrived · "}
                              {d.received_by ? `${d.received_by}${as(d.received_role)}` : d.recipient}
                              {d.received_at && d.to_location_id && `, ${when(d.received_at)}`}
                            </span>
                          )}
                          <span className="block text-xs text-stone-500">
                            {d.released_by ? `Released by ${d.released_by}${as(d.dispatched_role)}` : `Prepared by ${d.assigned_by}${as(d.created_role)}`}
                          </span>
                          {d.receive_note && <span className="block text-xs text-stone-500">{d.receive_note}</span>}
                        </td>
                        <td className="space-x-1 whitespace-nowrap px-4 py-2 text-right">
                          {d.can_send && d.status === "assigned" && d.planned_on <= today && (
                            <Button
                              variant="primary"
                              aria-label={`Release ${d.ref_no}`}
                              busy={out.isPending && out.variables === d.id}
                              onClick={() => out.mutate(d.id, { onSuccess: () => setSaved(d.to_location_id ? `${d.ref_no} released${d.driver_name ? ` with ${d.driver_name}` : ""}. ${d.to_name} confirms it.` : `${d.ref_no} handed to ${d.to_name}.`) })}
                            >
                              Release
                            </Button>
                          )}
                          {d.can_send && (d.status === "assigned" || d.status === "dispatched" || (d.status === "received" && !d.to_location_id)) && (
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
                <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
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
  const sources = locations.filter((l) => ["warehouse", "cooking", "production", "branch_store"].includes(l.kind) && canFor("logistics.dispatch", l.branch_id));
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
  const toKind = locations.find((l) => l.id === to)?.kind;
  // Only goods for someone outside, or a kiosk, leave a choice of type.
  const types: DispatchCategory[] = outside ? ["retail", "other"] : toKind === "kiosk" ? ["vendor", "retail"] : toKind === "vendor" ? ["vendor"] : toKind === "branch_store" ? ["branch"] : toKind === "wholesale" ? ["wholesale"] : ["other"];
  const [pickedType, setType] = useState<DispatchCategory | "">("");
  const type = pickedType && types.includes(pickedType) ? pickedType : outside ? "" : types[0];
  const driver = driverId ?? drivers[0]?.id ?? "";
  const onHand = new Map((useOnHand(from).data ?? []).map((r) => [r.product_id, r.qty]));
  const lines = products.map((p) => ({ product_id: p.id, qty: Number(qty[p.id] || 0) })).filter((l) => l.qty > 0);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!type) return;
    const d = await assign.mutateAsync({
      fromId: from,
      toId: outside ? null : to,
      driverId: driver || null,
      vehicleId: driver ? vehicleId || null : null,
      recipient: blankToNull(recipient),
      day,
      lines,
      note: blankToNull(note),
      category: type,
    });
    onDone(`${d.ref_no} prepared: ${formatInt(lines.reduce((s, l) => s + l.qty, 0))} items to ${outside ? recipient : locations.find((l) => l.id === to)?.name}. Press Release when it leaves.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="New dispatch" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">New dispatch</h2>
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
            <option value={OUTSIDE}>Someone outside the company…</option>
          </Select>
        </Field>
        <Field label="Type" required>
          <Select required value={type} disabled={types.length === 1} onChange={(e) => setType(e.target.value as DispatchCategory)}>
            {outside && <option value="">Choose one</option>}
            {types.map((t) => (
              <option key={t} value={t}>
                {categoryLabel[t]}
              </option>
            ))}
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
        <Field label={outside ? "Reason" : "Note"} required={outside}>
          <Input required={outside} placeholder={outside ? type === "retail" ? "e.g. Retail order, 3 sari-sari stores" : "e.g. Donation to the barangay fiesta" : "e.g. Afternoon run, pick up empty trays"} value={note} onChange={(e) => setNote(e.target.value)} />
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
      <p className="text-xs text-stone-500">Stock leaves the source when you press Release on the day, not now. Wholesale goes out through its order, under Wholesale orders to release.</p>
      {assign.error && <ErrorNote error={assign.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!lines.length || !from || !to} busy={assign.isPending}>
          Prepare dispatch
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
        <p className="text-sm text-stone-500">{d.status === "assigned" ? "Nothing has left yet, so no stock changes." : `The goods go back into the stock of ${d.from_name}.`} It stays in the history as cancelled.</p>
      </div>
      <Field label="Reason" required>
        <Input required placeholder="e.g. Truck broke down; moved to tomorrow" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {cancel.error && <ErrorNote error={cancel.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="danger" busy={cancel.isPending}>
          Cancel it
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
  const reject = useRejectDelivery();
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
      <Field label={short > 0 ? "What happened to the missing items" : "Note"} required={short > 0} hint="Needed if something is missing, or to reject everything.">
        <Input required={short > 0} placeholder={short > 0 ? "e.g. Two cracked on the rough road" : ""} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className={`text-sm ${bad ? "text-red-700" : short ? "text-amber-700" : "text-emerald-700"}`}>
        {bad ? "Arrived is between 0 and what was sent." : short ? `${formatInt(short)} short` : "Everything arrived."}
      </p>
      {(receive.error || reject.error) && <ErrorNote error={receive.error ?? reject.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={bad} busy={receive.isPending}>
          Confirm received
        </Button>
        <Button
          type="button"
          variant="danger"
          disabled={!note.trim()}
          title={note.trim() ? undefined : "Write the reason in the note first"}
          busy={reject.isPending}
          onClick={() => reject.mutate({ id: d.id, reason: note.trim() }, { onSuccess: () => onDone(`${d.ref_no} rejected. The goods go back to ${d.from_name}.`) })}
        >
          Reject everything
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}
