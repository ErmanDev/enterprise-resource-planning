import { Boxes, ClipboardCheck, Plus, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { CountForm, CountsList, DaySummary } from "../components/stock/Counts";
import { ExportButton } from "../components/ExportButton";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, Empty, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, formatInt, timeAgo, todayIso } from "../lib/format";
import { useProducts } from "../lib/products";
import { useLocations, type LocationRow } from "../lib/setup";
import { movementLabel, movesStock, allOnHand, useOnHandPage, useRecordStock, useStockHistory, type MovementKind } from "../lib/stock";
import { PAGE_SIZE } from "../lib/paging";

const kindTone = { opening: "blue", receipt: "green", transfer: "stone", return: "stone", damage: "red", adjustment: "amber", count: "amber", sale: "green", incubation: "stone", harvest: "green", cooking: "stone", dispatch: "stone", delivery: "green", wholesale: "green" } as const;

const kindHint: Partial<Record<MovementKind, string>> = {
  opening: "First count of a product at this location.",
  transfer: "Moves stock inside one branch, or between warehouse and production areas. For another branch or a vendor, use Logistics or an allocation.",
  return: "Sends stock back, e.g. unsold stock from a store to the main warehouse.",
  damage: "Broken or spoiled stock. It comes off this location.",
  adjustment: "Use a minus sign for stock taken away.",
};

const noteHint: Partial<Record<MovementKind, string>> = {
  return: "Why it came back, e.g. unsold at closing.",
  damage: "What happened, e.g. cracked while unloading.",
  adjustment: "Why the stock changed, e.g. miscounted delivery.",
};

export default function Stock() {
  const { canFor } = useAuth();
  const locations = useLocations();
  const [locationId, setLocationId] = useState("");
  const [recording, setRecording] = useState(false);
  const [counting, setCounting] = useState(false);
  const [tab, setTab] = useTab(stockTabs);

  const open = (locations.data ?? []).filter((l) => l.is_active);
  const viewable = open.filter((l) => canFor("stock.view", l.branch_id));
  const recordable = open.filter((l) => canFor("stock.record", l.branch_id) || canFor("stock.adjust", l.branch_id));
  const countable = open.filter((l) => canFor("stock.count", l.branch_id));
  const busy = recording || counting;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Boxes className="size-6 text-stone-500" /> Stock
          </h1>
          <p className="text-sm text-stone-500">What is on hand at each location, and every change that got it there.</p>
        </div>
        <Select aria-label="Location" className="w-auto!" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
          <option value="">All my locations</option>
          {viewable.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </Select>
        {tab === "on-hand" && !busy && (
          <ExportButton
            name={`Stock on hand ${todayIso()}`}
            rows={() => allOnHand(locationId)}
            columns={[
              ["Branch", (r) => r.branch_name],
              ["Location", (r) => r.location_name],
              ["Product", (r) => r.product_name],
              ["Unit", (r) => r.unit],
              ["On hand", (r) => r.qty],
            ]}
          />
        )}
        {countable.length > 0 && !busy && (
          <Button onClick={() => setCounting(true)}>
            <ClipboardCheck className="size-4" /> Count stock
          </Button>
        )}
        {recordable.length > 0 && !busy && (
          <Button variant="primary" onClick={() => setRecording(true)}>
            <Plus className="size-4" /> Record stock
          </Button>
        )}
      </header>

      {recording && <RecordForm locations={recordable} destinations={open} defaultLocation={locationId} onClose={() => setRecording(false)} />}
      {counting && <CountForm locations={countable} defaultLocation={locationId} onClose={() => setCounting(false)} />}

      <Tabs tabs={stockTabs} tab={tab} onTab={setTab} />
      {/* Keyed by location so a list goes back to page 1 when the location changes. */}
      {tab === "on-hand" && <OnHandList key={locationId} locationId={locationId} />}
      {tab === "day" &&
        (locationId ? (
          <DaySummary locationId={locationId} />
        ) : (
          <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
            <Empty>Pick a location above to see its day.</Empty>
          </section>
        ))}
      {tab === "counts" && <CountsList key={locationId} locationId={locationId} />}
      {tab === "history" && <HistoryList key={locationId} locationId={locationId} />}
    </div>
  );
}

const stockTabs = [
  { key: "on-hand", label: "On hand" },
  { key: "day", label: "Day summary" },
  { key: "counts", label: "Physical counts" },
  { key: "history", label: "History" },
];

function OnHandList({ locationId }: { locationId: string }) {
  const [page, setPage] = useState(0);
  const onHand = useOnHandPage(locationId, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <QueryState query={onHand} isEmpty={(d) => d.rows.length === 0} empty="No stock recorded here yet.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Location</th>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2 text-right">On hand</th>
                  <th className="px-4 py-2">Last change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <tr key={`${r.location_id}-${r.product_id}`} className={r.qty === 0 ? "text-stone-500" : ""}>
                    <td className="px-4 py-2">
                      {r.location_name}
                      <span className="block text-xs text-stone-500">{r.branch_name}</span>
                    </td>
                    <td className="px-3 py-2">{r.product_name}</td>
                    <td className="num px-3 py-2 text-right font-medium">
                      {formatInt(r.qty)} <span className="text-xs font-normal text-stone-500">{r.unit}</span>
                    </td>
                    <td className="px-4 py-2 text-xs text-stone-500">{timeAgo(r.last_movement_at)}</td>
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

function HistoryList({ locationId }: { locationId: string }) {
  const [page, setPage] = useState(0);
  const history = useStockHistory(locationId, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <QueryState query={history} isEmpty={(d) => d.rows.length === 0} empty="No stock changes yet.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Date</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Location</th>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2 text-right">Change</th>
                  <th className="px-4 py-2">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2">
                      {formatDate(r.occurred_on)}
                      <span className="num block text-xs text-stone-500">{r.ref_no}</span>
                    </td>
                    <td className="px-3 py-2">
                      <Badge tone={kindTone[r.kind]}>{movementLabel[r.kind]}</Badge>
                    </td>
                    <td className="px-3 py-2">
                      {r.location_name}
                      {r.other_location_name && (
                        <span className="block text-xs text-stone-500">
                          {r.qty < 0 ? "to" : "from"} {r.other_location_name}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">{r.product_name}</td>
                    <td className={`num px-3 py-2 text-right font-medium ${r.qty < 0 ? "text-red-700" : "text-emerald-700"}`}>
                      {r.qty > 0 ? "+" : "−"}
                      {formatInt(Math.abs(r.qty))}
                    </td>
                    <td className="px-4 py-2 text-xs text-stone-500">
                      {r.note}
                      {r.recorded_by && <span className="block">By {r.recorded_by}</span>}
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

type Line = { productId: string; qty: string };

function RecordForm({
  locations,
  destinations,
  defaultLocation,
  onClose,
}: {
  locations: LocationRow[];
  destinations: LocationRow[];
  defaultLocation: string;
  onClose: () => void;
}) {
  const { canFor } = useAuth();
  const products = useProducts();
  const record = useRecordStock();
  const [locationId, setLocationId] = useState(locations.some((l) => l.id === defaultLocation) ? defaultLocation : "");
  const [picked, setKind] = useState<MovementKind>("receipt");
  const [toId, setToId] = useState("");
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>([{ productId: "", qty: "" }]);

  const branchId = locations.find((l) => l.id === locationId)?.branch_id ?? null;
  const kinds = (Object.keys(movementLabel) as MovementKind[]).filter((k) =>
    ["count", "sale", "incubation", "harvest", "cooking", "dispatch", "delivery", "wholesale"].includes(k) ? false : !locationId ? true : canFor(k === "adjustment" ? "stock.adjust" : "stock.record", branchId),
  );
  const kind = kinds.includes(picked) ? picked : kinds[0];
  const moves = movesStock(kind);
  const noteRequired = kind in noteHint;
  const activeProducts = (products.data ?? []).filter((p) => p.is_active);
  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await record.mutateAsync({
      kind,
      locationId,
      occurredOn: date,
      lines: lines.map((l) => ({ product_id: l.productId, qty: Number(l.qty) })),
      note: blankToNull(note),
      toLocationId: moves ? toId : null,
    });
    onClose();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold">Record stock</h2>
      <div className={`grid gap-3 ${moves ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
        <Field label="Type" required hint={kindHint[kind]}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as MovementKind)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {movementLabel[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={moves ? "From" : "Location"} required>
          <Select required value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">Choose a location</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.branch_name})
              </option>
            ))}
          </Select>
        </Field>
        {moves && (
          <Field label="To" required>
            <Select required value={toId} onChange={(e) => setToId(e.target.value)}>
              <option value="">Choose a location</option>
              {destinations
                .filter((l) => l.id !== locationId && l.kind !== "transit" && l.kind !== "vendor" && l.kind !== "kiosk")
                // Another branch confirms what it gets, so that goes through Logistics.
                .filter((l) => l.branch_id === branchId || (kind === "return" && l.kind !== "branch_store"))
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.branch_name})
                  </option>
                ))}
            </Select>
          </Field>
        )}
        <Field label="Date" required>
          <Input required type="date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium text-stone-700">Products</legend>
        {lines.map((l, i) => (
          <div key={i} className="flex items-center gap-2">
            <Select aria-label={`Product ${i + 1}`} required value={l.productId} onChange={(e) => setLine(i, { productId: e.target.value })}>
              <option value="">Choose a product</option>
              {activeProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (per {p.unit})
                </option>
              ))}
            </Select>
            <Input
              aria-label={`Quantity ${i + 1}`}
              required
              type="number"
              step="1"
              min={kind === "adjustment" ? undefined : 1}
              className="w-32!"
              value={l.qty}
              onChange={(e) => setLine(i, { qty: e.target.value })}
            />
            {lines.length > 1 && (
              <Button type="button" variant="ghost" className="p-1.5!" aria-label={`Remove product ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                <X className="size-4" />
              </Button>
            )}
          </div>
        ))}
        <Button type="button" variant="ghost" className="text-xs" onClick={() => setLines((ls) => [...ls, { productId: "", qty: "" }])}>
          <Plus className="size-3.5" /> Add another product
        </Button>
      </fieldset>

      <Field label="Note" required={noteRequired} hint={noteHint[kind]}>
        <Input required={noteRequired} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {record.error && <ErrorNote error={record.error} />}
      <div className="flex items-center justify-end gap-3">
        <p className="mr-auto text-xs text-stone-500">Saved changes can't be edited. Fix a mistake with an adjustment.</p>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={record.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}
