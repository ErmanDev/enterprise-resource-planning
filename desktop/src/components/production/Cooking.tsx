import { CookingPot } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { Pager } from "../Pager";
import { ErrorNote, QueryState } from "../ui";
import { useAuth } from "../../lib/auth";
import { formatDate, formatInt, todayIso } from "../../lib/format";
import { pct, useCookings, useRecordCooking, useUncookedBatches } from "../../lib/production";
import { useLocations } from "../../lib/setup";
import { PAGE_SIZE } from "../../lib/paging";

/** Raw balut into the pot, cooked balut out; the difference is the cooking loss. */
export function Cooking() {
  const { can } = useAuth();
  const [page, setPage] = useState(0);
  const [cooking, setCooking] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const list = useCookings(page);

  if (cooking)
    return (
      <CookingForm
        onDone={(msg) => {
          setCooking(false);
          setSaved(msg);
          setPage(0);
        }}
      />
    );

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-emerald-700">{saved}</p>
        {can("production.cook") && (
          <Button variant="primary" onClick={() => setCooking(true)}>
            <CookingPot className="size-4" /> Record cooking
          </Button>
        )}
      </header>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No cooking recorded yet.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Cooking</th>
                  <th className="px-3 py-2">From</th>
                  <th className="px-3 py-2 text-right">Raw in</th>
                  <th className="px-3 py-2 text-right">Cooked out</th>
                  <th className="px-3 py-2 text-right">Lost</th>
                  <th className="px-4 py-2">Cooked by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((k) => (
                  <tr key={k.id}>
                    <td className="px-4 py-2">
                      {k.ref_no}
                      <span className="block text-xs text-stone-500">
                        {formatDate(k.cooked_on)} · {k.location_name}
                        {k.batch_ref && ` · ${k.batch_ref}`}
                      </span>
                    </td>
                    <td className="px-3 py-2">{k.from_name}</td>
                    <td className="num px-3 py-2 text-right">{formatInt(k.raw_in)}</td>
                    <td className="num px-3 py-2 text-right">{formatInt(k.cooked_out)}</td>
                    <td className={`num px-3 py-2 text-right ${k.losses / k.raw_in > 0.03 ? "text-red-700" : ""}`}>
                      {formatInt(k.losses)} <span className="text-xs">({pct(k.losses, k.raw_in)})</span>
                    </td>
                    <td className="px-4 py-2 text-stone-600">
                      {k.cooked_by}
                      {k.note && <span className="block text-xs text-stone-500">{k.note}</span>}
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
  );
}

function CookingForm({ onDone }: { onDone: (msg: string | null) => void }) {
  const { canFor } = useAuth();
  const locations = (useLocations().data ?? []).filter((l) => l.is_active && canFor("production.cook", l.branch_id));
  const from = locations.filter((l) => ["production", "cooking", "warehouse"].includes(l.kind));
  const areas = locations.filter((l) => l.kind === "cooking");
  const batches = useUncookedBatches().data ?? [];
  const record = useRecordCooking();
  const [fromId, setFromId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [day, setDay] = useState(todayIso());
  const [rawIn, setRawIn] = useState("");
  const [cookedOut, setCookedOut] = useState("");
  const [note, setNote] = useState("");
  const raw = Number(rawIn || 0);
  const out = Number(cookedOut || 0);
  const batch = batches.find((b) => b.id === batchId);
  const problem =
    out > raw
      ? "Cooked out can't be more than raw in."
      : batch && raw > batch.uncooked
        ? `${batch.ref_no} has only ${formatInt(batch.uncooked)} balut left to cook.`
        : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (problem) return;
    const k = await record.mutateAsync({
      fromId: fromId || from[0]?.id,
      locationId: locationId || areas[0]?.id,
      day,
      rawIn: raw,
      cookedOut: out,
      batchId: batchId || null,
      note: blankToNull(note),
    });
    onDone(`${k.ref_no}: ${formatInt(out)} cooked balut, ${formatInt(k.losses)} lost.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Record cooking" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Record cooking</h2>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Raw balut from" required>
          <Select required value={fromId || from[0]?.id || ""} onChange={(e) => setFromId(e.target.value)}>
            {from.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Cooked at" required>
          <Select required value={locationId || areas[0]?.id || ""} onChange={(e) => setLocationId(e.target.value)}>
            {areas.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From batch">
          <Select value={batchId} onChange={(e) => setBatchId(e.target.value)}>
            <option value="">Not recorded</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.ref_no} ({formatInt(b.uncooked)} left to cook)
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Raw balut in" required>
          <Input type="number" required min={1} step={1} value={rawIn} onChange={(e) => setRawIn(e.target.value)} />
        </Field>
        <Field label="Cooked balut out" required>
          <Input type="number" required min={0} step={1} value={cookedOut} onChange={(e) => setCookedOut(e.target.value)} />
        </Field>
        <Field label="Date cooked" required>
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
      <Field label="Note">
        <Input placeholder="e.g. Afternoon pot, firewood ran low" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className="text-sm">
        {problem ? (
          <span className="text-red-700">{problem}</span>
        ) : (
          <>
            Lost in cooking <span className="num font-semibold">{formatInt(raw - out)}</span>
            {raw > 0 && <span className="text-stone-500"> ({pct(raw - out, raw)})</span>}
          </>
        )}
      </p>
      {record.error && <ErrorNote error={record.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!!problem || !from.length || !areas.length} busy={record.isPending}>
          Save cooking
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
