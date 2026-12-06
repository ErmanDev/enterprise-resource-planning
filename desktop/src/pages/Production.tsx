import { Egg, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Cooking } from "../components/production/Cooking";
import { Recovery } from "../components/production/Recovery";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, formatInt, todayIso } from "../lib/format";
import {
  BATCHES_PAGE,
  useAddIncubator,
  useBatches,
  useHarvest,
  useIncubators,
  useLoadBatch,
  useRecordCandling,
  pct,
  useSetIncubatorActive,
  type BatchRow,
  type IncubatorRow,
} from "../lib/production";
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
        <p className="text-sm text-stone-500">Eggs into incubators, candling on day 7 and 14, harvest from day 17, then cooking. Recovery = (balut + penoy) ÷ eggs loaded.</p>
      </header>
      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {tab === "batches" && <Batches />}
      {tab === "cooking" && <Cooking />}
      {tab === "recovery" && <Recovery />}
      {tab === "incubators" && <Incubators />}
    </div>
  );
}

function Batches() {
  const { can } = useAuth();
  const canRecord = can("production.record");
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<"list" | "load" | { kind: "candle" | "harvest"; batch: BatchRow }>("list");
  const [saved, setSaved] = useState<string | null>(null);
  const list = useBatches(page);
  const done = (msg: string | null) => {
    setMode("list");
    setSaved(msg);
  };

  if (mode === "load") return <LoadForm onDone={(msg) => (setPage(0), done(msg))} />;
  if (mode !== "list") return mode.kind === "candle" ? <CandlingForm batch={mode.batch} onDone={done} /> : <HarvestForm batch={mode.batch} onDone={done} />;

  const today = todayIso();
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-emerald-700">{saved}</p>
        {canRecord && (
          <Button variant="primary" onClick={() => setMode("load")}>
            <Plus className="size-4" /> Load eggs
          </Button>
        )}
      </header>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No batches yet.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Batch</th>
                  <th className="px-3 py-2">Supplier</th>
                  <th className="px-3 py-2 text-right">Loaded</th>
                  <th className="px-3 py-2">Candling</th>
                  <th className="px-3 py-2 text-right">In incubator / output</th>
                  <th className="px-3 py-2">Next</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((b) => (
                  <tr key={b.id} className="align-top">
                    <td className="px-4 py-2">
                      {b.ref_no}
                      <span className="block text-xs text-stone-500">
                        {formatDate(b.loaded_on)} · {b.incubator_name}
                      </span>
                    </td>
                    <td className="px-3 py-2">{b.supplier_name}</td>
                    <td className="num px-3 py-2 text-right">{formatInt(b.eggs)}</td>
                    <td className="px-3 py-2">
                      {b.results.length === 0 && <span className="text-stone-400">Not yet</span>}
                      {b.results.map((r) => (
                        <span key={`${r.candled_on}-${r.day}-${r.infertile}-${r.dead}`} className="block">
                          Day {r.day}: <span className="num">{formatInt(r.infertile)}</span> infertile, <span className="num">{formatInt(r.dead)}</span> dead
                        </span>
                      ))}
                      {b.candlings > 0 && <span className="block text-xs text-stone-500">Fertile {pct(b.eggs - b.infertile, b.eggs)}</span>}
                    </td>
                    <td className="num px-3 py-2 text-right font-medium">
                      {b.harvested_on ? (
                        <>
                          {formatInt(b.balut ?? 0)} balut
                          <span className="block text-xs font-normal text-stone-500">
                            {formatInt(b.penoy ?? 0)} penoy · {formatInt(b.rejects ?? 0)} rejects
                          </span>
                        </>
                      ) : (
                        formatInt(b.in_incubator)
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {b.harvested_on ? `Harvested ${formatDate(b.harvested_on)}` : `Day ${b.day}`}
                      <span className="block text-xs">
                        {b.harvested_on ? (
                          <Badge tone={Number(b.recovery) >= 85 ? "green" : "amber"}>Recovery {Number(b.recovery).toFixed(1)}%</Badge>
                        ) : b.next_candling_on ? (
                          b.next_candling_on <= today ? (
                            <Badge tone="amber">Candle now</Badge>
                          ) : (
                            <span className="text-stone-500">Candle {formatDate(b.next_candling_on)}</span>
                          )
                        ) : b.ready_on <= today ? (
                          <Badge tone="green">Ready</Badge>
                        ) : (
                          <span className="text-stone-500">Ready {formatDate(b.ready_on)}</span>
                        )}
                      </span>
                    </td>
                    <td className="space-x-1 whitespace-nowrap px-4 py-2 text-right">
                      {canRecord && !b.harvested_on && b.in_incubator > 0 && b.next_candling_on && (
                        <Button aria-label={`Candle ${b.ref_no}`} onClick={() => setMode({ kind: "candle", batch: b })}>
                          Candle
                        </Button>
                      )}
                      {canRecord && !b.harvested_on && (
                        <Button aria-label={`Harvest ${b.ref_no}`} onClick={() => setMode({ kind: "harvest", batch: b })}>
                          Harvest
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={BATCHES_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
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

function CandlingForm({ batch, onDone }: { batch: BatchRow; onDone: (msg: string | null) => void }) {
  const record = useRecordCandling();
  const [day, setDay] = useState(todayIso());
  const [infertile, setInfertile] = useState("");
  const [dead, setDead] = useState("");
  const [note, setNote] = useState("");
  const out = Number(infertile || 0) + Number(dead || 0);
  const tooMany = out > batch.in_incubator;
  const min = batch.loaded_on > weekAgo() ? batch.loaded_on : weekAgo();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (tooMany) return;
    await record.mutateAsync({ batchId: batch.id, day, infertile: Number(infertile || 0), dead: Number(dead || 0), note: blankToNull(note) });
    onDone(`${batch.ref_no} candled: ${formatInt(batch.in_incubator - out)} eggs stay in ${batch.incubator_name}.`);
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e).catch(() => undefined)}
      aria-label={`Candle ${batch.ref_no}`}
      className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm"
    >
      <div>
        <h2 className="font-semibold">Candle {batch.ref_no}</h2>
        <p className="text-sm text-stone-500">
          {batch.supplier_name} · {batch.incubator_name} · loaded {formatDate(batch.loaded_on)} · {formatInt(batch.in_incubator)} eggs in the incubator
        </p>
      </div>
      <div className="grid grid-cols-4 gap-3">
        <Field label="Date candled" required>
          <Input type="date" required min={min} max={todayIso()} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label="Infertile (for penoy)">
          <Input type="number" min={0} step={1} placeholder="0" value={infertile} onChange={(e) => setInfertile(e.target.value)} />
        </Field>
        <Field label="Dead (reject)">
          <Input type="number" min={0} step={1} placeholder="0" value={dead} onChange={(e) => setDead(e.target.value)} />
        </Field>
        <Field label="Note">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <p className="text-sm">
        {tooMany ? (
          <span className="text-red-700">Only {formatInt(batch.in_incubator)} eggs are in the incubator.</span>
        ) : (
          <>
            <span className="num font-semibold">{formatInt(batch.in_incubator - out)}</span>
            <span className="text-stone-500"> eggs stay in for balut</span>
          </>
        )}
      </p>
      {record.error && <ErrorNote error={record.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={tooMany} busy={record.isPending}>
          Save candling
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function HarvestForm({ batch, onDone }: { batch: BatchRow; onDone: (msg: string | null) => void }) {
  const { canFor } = useAuth();
  // Production area first: that's where harvested balut usually goes.
  const order = ["production", "cooking", "warehouse"];
  const to = (useLocations().data ?? [])
    .filter((l) => l.is_active && order.includes(l.kind) && canFor("production.record", l.branch_id))
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const harvest = useHarvest();
  const [day, setDay] = useState(todayIso());
  const [balut, setBalut] = useState("");
  const [penoy, setPenoy] = useState("");
  const [locationId, setLocationId] = useState("");
  const [note, setNote] = useState("");
  const nb = Number(balut || 0);
  const np = Number(penoy || 0);
  const problem =
    nb > batch.in_incubator
      ? `Only ${formatInt(batch.in_incubator)} eggs are in the incubator.`
      : np > batch.infertile
        ? `Penoy comes from the ${formatInt(batch.infertile)} infertile eggs candling took out.`
        : null;
  const min = batch.loaded_on > weekAgo() ? batch.loaded_on : weekAgo();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (problem) return;
    await harvest.mutateAsync({ batchId: batch.id, day, balut: nb, penoy: np, locationId: locationId || to[0]?.id, note: blankToNull(note) });
    onDone(`${batch.ref_no} harvested: ${formatInt(nb)} balut, ${formatInt(np)} penoy, recovery ${pct(nb + np, batch.eggs)}.`);
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e).catch(() => undefined)}
      aria-label={`Harvest ${batch.ref_no}`}
      className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm"
    >
      <div>
        <h2 className="font-semibold">Harvest {batch.ref_no}</h2>
        <p className="text-sm text-stone-500">
          {batch.supplier_name} · day {batch.day} · {formatInt(batch.eggs)} loaded · {formatInt(batch.in_incubator)} in the incubator ·{" "}
          {formatInt(batch.infertile)} infertile and {formatInt(batch.dead)} dead taken out at candling
        </p>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Good balut" required>
          <Input type="number" required min={0} step={1} value={balut} onChange={(e) => setBalut(e.target.value)} />
        </Field>
        <Field label="Usable penoy">
          <Input type="number" min={0} step={1} placeholder="0" value={penoy} onChange={(e) => setPenoy(e.target.value)} />
        </Field>
        <Field label="Goes to" required>
          <Select required value={locationId || to[0]?.id || ""} onChange={(e) => setLocationId(e.target.value)}>
            {to.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date harvested" required>
          <Input type="date" required min={min} max={todayIso()} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label="Note">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <p className="text-sm">
        {problem ? (
          <span className="text-red-700">{problem}</span>
        ) : (
          <>
            Rejects <span className="num font-semibold">{formatInt(batch.eggs - nb - np)}</span> · recovery{" "}
            <span className="num font-semibold">{pct(nb + np, batch.eggs)}</span>
            <span className="text-stone-500"> · balut and penoy go into stock as raw balut and penoy</span>
          </>
        )}
      </p>
      {harvest.error && <ErrorNote error={harvest.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!!problem || balut === ""} busy={harvest.isPending}>
          Save harvest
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
