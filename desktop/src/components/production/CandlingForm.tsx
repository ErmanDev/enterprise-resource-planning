import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import { formatDate, formatInt, todayIso } from "../../lib/format";
import { pct, useCandle, type BatchRow } from "../../lib/production";
import { useLocations } from "../../lib/setup";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { ErrorNote } from "../ui";

const weekAgo = () => new Date(Date.parse(todayIso()) - 7 * 86_400_000).toISOString().slice(0, 10);

/**
 * First candling sorts every egg loaded. Final candling sorts only the balut the
 * first one left, so an egg taken out then is never taken out again.
 */
export function CandlingForm({ batch, onDone }: { batch: BatchRow; onDone: (msg: string | null) => void }) {
  const { canFor } = useAuth();
  const stage = batch.first_on ? "final" : "first";
  const candle = useCandle();
  // Production area first: that's where raw balut and penoy usually go.
  const order = ["production", "cooking", "warehouse"];
  const to = (useLocations().data ?? [])
    .filter((l) => l.is_active && order.includes(l.kind) && canFor("production.record", l.branch_id))
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const [day, setDay] = useState(todayIso());
  const [balut, setBalut] = useState("");
  const [penoy, setPenoy] = useState("");
  const [rejected, setRejected] = useState("");
  const [locationId, setLocationId] = useState("");
  const [note, setNote] = useState("");
  const toSort = batch.in_incubator;
  const nb = Number(balut || 0);
  const np = Number(penoy || 0);
  const nr = Number(rejected || 0);
  const left = toSort - nb - np - nr;
  const started = balut !== "" || penoy !== "" || rejected !== "";
  const min = [batch.loaded_on, batch.first_on ?? "", weekAgo()].sort()[2];
  const goesToStock = stage === "final" || np > 0;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (left !== 0) return;
    await candle.mutateAsync({
      batchId: batch.id,
      stage,
      day,
      balut: nb,
      penoy: np,
      rejected: nr,
      locationId: goesToStock ? locationId || to[0]?.id : null,
      note: blankToNull(note),
    });
    onDone(
      stage === "first"
        ? `${batch.ref_no}, first candling: ${formatInt(nb)} balut stay in ${batch.incubator_name}, recovery ${pct(nb, batch.eggs)}.`
        : `${batch.ref_no}, final candling: ${formatInt(nb)} balut. Final recovery ${pct(nb, batch.eggs)}.`,
    );
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e).catch(() => undefined)}
      aria-label={`${stage === "first" ? "First" : "Final"} candling, ${batch.ref_no}`}
      className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm"
    >
      <div>
        <h2 className="font-semibold">
          {stage === "first" ? "First" : "Final"} candling, {batch.ref_no}
        </h2>
        <p className="text-sm text-stone-500">
          {batch.supplier_name} · loaded {formatDate(batch.loaded_on)} (day {batch.day}) · {formatInt(batch.eggs)} eggs loaded
        </p>
        {batch.first_on && (
          <p className="text-sm text-stone-500">
            First candling on {formatDate(batch.first_on)}: {formatInt(batch.first_balut ?? 0)} balut, {formatInt(batch.first_penoy ?? 0)} penoy and{" "}
            {formatInt(batch.first_rejected ?? 0)} damaged. Enter only what you find now; the penoy and damaged from the first candling are already counted.
          </p>
        )}
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label={stage === "first" ? "Balut" : "Final good balut"} required>
          <Input type="number" required min={0} max={toSort} step={1} value={balut} onChange={(e) => setBalut(e.target.value)} />
        </Field>
        <Field label={stage === "first" ? "Penoy" : "More penoy found"} required>
          <Input type="number" required min={0} max={toSort} step={1} value={penoy} onChange={(e) => setPenoy(e.target.value)} />
        </Field>
        <Field label={stage === "first" ? "Damaged or rejected" : "More damaged or rejected"} required>
          <Input type="number" required min={0} max={toSort} step={1} value={rejected} onChange={(e) => setRejected(e.target.value)} />
        </Field>
        <Field label="Date candled" required>
          <Input type="date" required min={min} max={todayIso()} value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label={stage === "first" ? "Penoy goes to" : "Balut and penoy go to"} required={goesToStock}>
          <Select required={goesToStock} disabled={!goesToStock} value={locationId || to[0]?.id || ""} onChange={(e) => setLocationId(e.target.value)}>
            {to.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note">
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <p className="text-sm">
        {!started ? (
          <span className="text-stone-500">{formatInt(toSort)} eggs to sort.</span>
        ) : left > 0 ? (
          <span className="text-red-700">
            {formatInt(left)} of the {formatInt(toSort)} eggs are not sorted yet.
          </span>
        ) : left < 0 ? (
          <span className="text-red-700">
            That is {formatInt(-left)} more than the {formatInt(toSort)} eggs to sort.
          </span>
        ) : (
          <>
            All {formatInt(toSort)} eggs sorted. Recovery <span className="num font-semibold">{pct(nb, batch.eggs)}</span>
            {stage === "final" && batch.first_balut !== null && (
              <span className="text-stone-500"> (first candling {pct(batch.first_balut, batch.eggs)})</span>
            )}
          </>
        )}
      </p>
      {candle.error && <ErrorNote error={candle.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={left !== 0 || (goesToStock && to.length === 0)} busy={candle.isPending}>
          Save {stage} candling
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
