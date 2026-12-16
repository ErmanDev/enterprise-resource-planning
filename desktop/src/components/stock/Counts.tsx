import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { Pager } from "../Pager";
import { ErrorNote, QueryState } from "../ui";
import { formatDate, formatInt, todayIso } from "../../lib/format";
import { useProducts } from "../../lib/products";
import type { LocationRow } from "../../lib/setup";
import { useCounts, useDaySummary, useOnHand, useRecordCount, type DayRow } from "../../lib/stock";
import { PAGE_SIZE } from "../../lib/paging";

const signed = (n: number) => (n > 0 ? `+${formatInt(n)}` : n < 0 ? `−${formatInt(-n)}` : "—");
const plain = (n: number) => (n === 0 ? "—" : formatInt(n));

/**
 * Physical count at one location. The expected numbers stay hidden so the
 * count is what's on the shelf, not what the system says.
 */
export function CountForm({ locations, defaultLocation, onClose }: { locations: LocationRow[]; defaultLocation: string; onClose: () => void }) {
  const [locationId, setLocationIdRaw] = useState(locations.some((l) => l.id === defaultLocation) ? defaultLocation : "");
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const onHand = useOnHand(locationId);
  const products = useProducts();
  const record = useRecordCount();

  const setLocationId = (id: string) => {
    setLocationIdRaw(id);
    setCounted({});
    setExtra([]);
  };

  const names = new Map((products.data ?? []).map((p) => [p.id, `${p.name} (per ${p.unit})`]));
  const onShelf = locationId ? (onHand.data ?? []).filter((r) => r.qty > 0).map((r) => r.product_id) : [];
  const listed = [...onShelf, ...extra.filter((id) => !onShelf.includes(id))];
  const addable = (products.data ?? []).filter((p) => p.is_active && !listed.includes(p.id));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await record.mutateAsync({
      locationId,
      lines: listed.map((id) => ({ product_id: id, counted: Number(counted[id]) })),
      note: blankToNull(note),
    });
    onClose();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold">Count stock</h2>
      <p className="text-sm text-stone-500">Count what is actually there. Any difference corrects the stock on hand and stays on record.</p>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Location" required>
          <Select required value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">Choose a location</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.branch_name})
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {locationId && (
        <fieldset className="max-w-xl space-y-2">
          <legend className="mb-1 text-sm font-medium text-stone-700">Counted</legend>
          {onHand.isLoading && <p className="text-sm text-stone-500">Loading products…</p>}
          {listed.map((id) => (
            <div key={id} className="flex items-center gap-3">
              <span className="flex-1 text-sm">{names.get(id) ?? "…"}</span>
              <Input
                aria-label={`Counted ${names.get(id) ?? ""}`}
                required
                type="number"
                min={0}
                step="1"
                className="w-32!"
                value={counted[id] ?? ""}
                onChange={(e) => setCounted((c) => ({ ...c, [id]: e.target.value }))}
              />
            </div>
          ))}
          {!onHand.isLoading && listed.length === 0 && <p className="text-sm text-stone-500">Nothing on record here. Add what you found.</p>}
          <Select aria-label="Add a product found here" className="w-auto!" value="" onChange={(e) => e.target.value && setExtra((x) => [...x, e.target.value])}>
            <option value="">Add a product found here…</option>
            {addable.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} (per {p.unit})
              </option>
            ))}
          </Select>
        </fieldset>
      )}

      <Field label="Note">
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {record.error && <ErrorNote error={record.error} />}
      <div className="flex items-center justify-end gap-3">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={record.isPending} disabled={listed.length === 0}>
          Save count
        </Button>
      </div>
    </form>
  );
}

export function CountsList({ locationId }: { locationId: string }) {
  const [page, setPage] = useState(0);
  const counts = useCounts(locationId, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <QueryState query={counts} isEmpty={(d) => d.rows.length === 0} empty="No counts yet.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Date</th>
                  <th className="px-3 py-2">Location</th>
                  <th className="px-3 py-2">Differences</th>
                  <th className="px-4 py-2">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((c) => (
                  <tr key={c.id} className="align-top">
                    <td className="px-4 py-2">
                      {formatDate(c.counted_on)}
                      <span className="num block text-xs text-stone-500">{c.ref_no}</span>
                    </td>
                    <td className="px-3 py-2">
                      {c.location_name}
                      <span className="block text-xs text-stone-500">{c.branch_name}</span>
                    </td>
                    <td className="px-3 py-2">
                      {c.discrepancies.length === 0 ? (
                        <span className="text-emerald-700">All {c.products} products matched</span>
                      ) : (
                        <ul>
                          {c.discrepancies.map((d) => (
                            <li key={d.product}>
                              {d.product}{" "}
                              <span className={`num font-medium ${d.difference < 0 ? "text-red-700" : "text-emerald-700"}`}>{signed(d.difference)}</span>{" "}
                              <span className="text-xs text-stone-500">
                                (expected {formatInt(d.expected)}, counted {formatInt(d.counted)})
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="px-4 py-2 text-xs text-stone-500">
                      {c.note}
                      {c.counted_by && <span className="block">By {c.counted_by}</span>}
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

const dayCols: { key: keyof DayRow; label: string; fmt: (n: number) => string }[] = [
  { key: "start_qty", label: "Start", fmt: formatInt },
  { key: "received", label: "Received", fmt: plain },
  { key: "moved_in", label: "Moved in", fmt: plain },
  { key: "moved_out", label: "Moved out", fmt: plain },
  { key: "damaged", label: "Damaged", fmt: plain },
  { key: "adjusted", label: "Adjusted", fmt: signed },
  { key: "count_fix", label: "Count", fmt: signed },
  { key: "sold", label: "Sold", fmt: plain },
  { key: "end_qty", label: "End", fmt: formatInt },
];

/** One location's day: start, every kind of change, end. */
export function DaySummary({ locationId }: { locationId: string }) {
  const [day, setDay] = useState(todayIso());
  const summary = useDaySummary(locationId, day);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <h2 className="flex-1 text-sm font-semibold">Day summary</h2>
        <Input aria-label="Day" type="date" max={todayIso()} className="w-auto!" value={day} onChange={(e) => setDay(e.target.value)} />
      </header>
      <QueryState query={summary} isEmpty={(d) => d.length === 0} empty="No stock here on that day.">
        {(rows) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2 text-left">Product</th>
                  {dayCols.map((c) => (
                    <th key={c.key} className="px-3 py-2 text-right">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <tr key={r.product_id}>
                    <td className="px-4 py-2">{r.product_name}</td>
                    {dayCols.map((c) => (
                      <td key={c.key} className={`num px-3 py-2 text-right ${c.key === "end_qty" ? "font-medium" : "text-stone-600"}`}>
                        {c.fmt(r[c.key] as number)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </section>
  );
}
