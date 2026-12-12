import { Egg, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { Tabs, useTab } from "../components/Tabs";
import { Batches } from "../components/production/Batches";
import { Cooking } from "../components/production/Cooking";
import { Recovery } from "../components/production/Recovery";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatInt, todayIso } from "../lib/format";
import { pct, useAddIncubator, useIncubators, useLoadBatch, useSetIncubatorActive, type IncubatorRow } from "../lib/production";
import { useProducts } from "../lib/products";
import { useLocations } from "../lib/setup";
import { useSuppliers } from "../lib/suppliers";

const tabs = [
  { key: "batches", label: "Batches" },
  { key: "cooking", label: "Cooking" },
  { key: "recovery", label: "Recovery" },
  { key: "incubators", label: "Incubators" },
];
const weekAgo = () => new Date(Date.parse(todayIso()) - 7 * 86_400_000).toISOString().slice(0, 10);

export default function Production() {
  const [tab, setTab] = useTab(tabs);
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Egg className="size-6 text-stone-500" /> Production
        </h1>
        <p className="text-sm text-stone-500">Load eggs, sort them at the first candling, sort the balut again at the final candling, then cook. Recovery = balut ÷ eggs loaded.</p>
      </header>
      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {tab === "batches" && <Batches loadForm={(onDone) => <LoadForm onDone={onDone} />} />}
      {tab === "cooking" && <Cooking />}
      {tab === "recovery" && <Recovery />}
      {tab === "incubators" && <Incubators />}
    </div>
  );
}

function LoadForm({ onDone }: { onDone: (msg: string | null) => void }) {
  const { canFor } = useAuth();
  const incubators = (useIncubators().data ?? []).filter((i) => i.is_active);
  const suppliers = (useSuppliers().data ?? []).filter((s) => s.is_active);
  const egg = (useProducts().data ?? []).find((p) => p.is_active && p.category === "fresh_egg");
  const from = (useLocations().data ?? []).filter((l) => l.is_active && (l.kind === "warehouse" || l.kind === "production") && canFor("production.record", l.branch_id));
  const load = useLoadBatch();
  const [incubatorId, setIncubatorId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [eggs, setEggs] = useState("");
  const [day, setDay] = useState(todayIso());
  const [note, setNote] = useState("");
  const inc = incubators.find((i) => i.id === incubatorId) ?? incubators[0];
  const over = inc && Number(eggs) > 0 && inc.eggs_in + Number(eggs) > inc.capacity;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!inc || !egg) return;
    const b = await load.mutateAsync({
      incubatorId: inc.id,
      supplierId: supplierId || suppliers[0]?.id,
      locationId: locationId || from[0]?.id,
      productId: egg.id,
      eggs: Number(eggs),
      day,
      note: blankToNull(note),
    });
    onDone(`${b.ref_no}: ${formatInt(Number(eggs))} eggs loaded into ${inc.name}.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Load eggs" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Load eggs into an incubator</h2>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Incubator" required>
          <Select required value={inc?.id ?? ""} onChange={(e) => setIncubatorId(e.target.value)}>
            {incubators.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} ({formatInt(i.eggs_in)} of {formatInt(i.capacity)} eggs)
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Supplier" required>
          <Select required value={supplierId || suppliers[0]?.id || ""} onChange={(e) => setSupplierId(e.target.value)}>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Eggs taken from" required>
          <Select required value={locationId || from[0]?.id || ""} onChange={(e) => setLocationId(e.target.value)}>
            {from.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Eggs loaded" required>
          <Input type="number" required min={1} step={1} value={eggs} onChange={(e) => setEggs(e.target.value)} />
        </Field>
        <Field label="Date loaded" required>
          <Input type="date" required max={todayIso()} min={weekAgo()} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label="Note">
          <Input placeholder="e.g. Morning load, top racks" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {over && (
        <p className="text-sm text-amber-700">
          That puts {formatInt(inc.eggs_in + Number(eggs))} eggs in {inc.name}, over its {formatInt(inc.capacity)}.
        </p>
      )}
      {incubators.length === 0 && <p className="text-sm text-red-700">No incubator in use. Add one under Incubators first.</p>}
      {load.error && <ErrorNote error={load.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!inc || !egg} busy={load.isPending}>
          Load eggs
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Incubators() {
  const { can } = useAuth();
  const canManage = can("production.manage");
  const q = useIncubators();
  const areas = (useLocations().data ?? []).filter((l) => l.is_active && l.kind === "production");
  const add = useAddIncubator();
  const setActive = useSetIncubatorActive();
  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState("");
  const [locationId, setLocationId] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await add.mutateAsync({ name: name.trim(), capacity: Number(capacity), locationId: locationId || areas[0]?.id });
    setName("");
    setCapacity("");
  }

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      {canManage && (
        <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Add incubator" className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 py-2">
          <Input aria-label="Name" required placeholder="Name, e.g. Incubator 3" className="w-56!" value={name} onChange={(e) => setName(e.target.value)} />
          <Input aria-label="Capacity" type="number" required min={1} step={1} placeholder="Capacity (eggs)" className="w-40!" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
          <Select aria-label="Production area" className="w-auto!" value={locationId || areas[0]?.id || ""} onChange={(e) => setLocationId(e.target.value)}>
            {areas.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="primary" busy={add.isPending}>
            <Plus className="size-4" /> Add incubator
          </Button>
        </form>
      )}
      {(add.error || setActive.error) && (
        <div className="px-4 pt-2">
          <ErrorNote error={add.error ?? setActive.error} />
        </div>
      )}
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No incubators yet.">
        {(rows) => (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="px-4 py-2">Incubator</th>
                <th className="px-3 py-2">Where</th>
                <th className="px-3 py-2 text-right">Eggs in it</th>
                <th className="px-3 py-2 text-right">Capacity</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((i: IncubatorRow) => (
                <tr key={i.id} className={i.is_active ? "" : "text-stone-400"}>
                  <td className="px-4 py-2">
                    {i.name} {!i.is_active && <Badge>Not in use</Badge>}
                  </td>
                  <td className="px-3 py-2">{i.location_name}</td>
                  <td className={`num px-3 py-2 text-right ${i.eggs_in > i.capacity ? "text-red-700" : ""}`}>
                    {formatInt(i.eggs_in)} <span className="text-xs text-stone-500">({pct(i.eggs_in, i.capacity)})</span>
                  </td>
                  <td className="num px-3 py-2 text-right">{formatInt(i.capacity)}</td>
                  <td className="px-4 py-2 text-right">
                    {canManage && (
                      <Button variant="ghost" onClick={() => setActive.mutate({ id: i.id, active: !i.is_active })}>
                        {i.is_active ? "Take out of use" : "Put back in use"}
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
