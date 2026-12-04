import { PackagePlus, Pencil, Store } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, Input, Select } from "../components/form";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { ErrorNote, QueryState } from "../components/ui";
import { DailyReports } from "../components/vendors/DailyReports";
import { Performance } from "../components/vendors/Performance";
import { useAuth } from "../lib/auth";
import { formatInt } from "../lib/format";
import { useLocations, useVendorsWithoutLocation, type LocationRow } from "../lib/setup";
import { useOnHand, type OnHandRow } from "../lib/stock";
import { OUTLETS_PAGE, useKioskAttendants, useUpdateOutlet } from "../lib/vendors";
import { RecordForm } from "./Stock";

export default function Vendors() {
  const { canFor } = useAuth();
  const locations = useLocations();
  const onHand = useOnHand("");
  const noLocation = useVendorsWithoutLocation();
  const [issueTo, setIssueTo] = useState<LocationRow | null>(null);

  const open = (locations.data ?? []).filter((l) => l.is_active);
  const outlets = open.filter((l) => (l.kind === "vendor" || l.kind === "kiosk") && canFor("vendor.manage", l.branch_id));
  const recordable = open.filter((l) => canFor("stock.record", l.branch_id));
  const stockAt = new Map<string, OnHandRow[]>();
  for (const r of onHand.data ?? []) if (r.qty > 0) stockAt.set(r.location_id, [...(stockAt.get(r.location_id) ?? []), r]);
  const waiting = (noLocation.data ?? []).filter((v) => canFor("vendor.manage", v.branch_id));

  // Issue from a store in the outlet's own branch when the user may record there.
  const issueFrom = (o: LocationRow) =>
    recordable.find((l) => l.branch_id === o.branch_id && l.kind === "branch_store")?.id ?? "";

  const [tab, setTab] = useTab(vendorTabs);
  const list = (kind: "vendor" | "kiosk") => (
    <OutletTable kind={kind} rows={outlets.filter((o) => o.kind === kind)} stockAt={stockAt} canIssue={recordable.length > 0} onIssue={setIssueTo} />
  );

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Store className="size-6 text-stone-500" /> Vendors & kiosks
        </h1>
        <p className="text-sm text-stone-500">Daily reports from the phone, where each vendor and kiosk sells, who staffs each kiosk, and the stock each one carries.</p>
      </header>

      {issueTo && (
        <RecordForm
          key={issueTo.id}
          title={`Issue stock to ${issueTo.kind === "vendor" ? (issueTo.vendor_name ?? issueTo.name) : issueTo.name}`}
          locations={recordable.filter((l) => l.id !== issueTo.id)}
          destinations={open}
          defaultLocation={issueFrom(issueTo)}
          initialKind="transfer"
          initialTo={issueTo.id}
          onClose={() => setIssueTo(null)}
        />
      )}

      {waiting.length > 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          No stock location yet for {waiting.map((v) => v.full_name).join(", ")}. Stock can't be issued to them until a branch manager adds one
          under Branches & setup → Stock locations.
        </p>
      )}

      <Tabs tabs={vendorTabs} tab={tab} onTab={setTab} />
      <QueryState query={locations} isEmpty={() => false} empty={null}>
        {() => (
          <>
            {tab === "reports" && <DailyReports outlets={outlets} />}
            {tab === "performance" && <Performance outlets={outlets} />}
            {tab === "vendors" && list("vendor")}
            {tab === "kiosks" && list("kiosk")}
          </>
        )}
      </QueryState>
    </div>
  );
}

const vendorTabs = [
  { key: "reports", label: "Daily reports" },
  { key: "performance", label: "Performance" },
  { key: "vendors", label: "Vendors" },
  { key: "kiosks", label: "Kiosks" },
];

function OutletTable({
  kind,
  rows,
  stockAt,
  canIssue,
  onIssue,
}: {
  kind: "vendor" | "kiosk";
  rows: LocationRow[];
  stockAt: Map<string, OnHandRow[]>;
  canIssue: boolean;
  onIssue: (o: LocationRow) => void;
}) {
  const [page, setPage] = useState(0);
  const shown = rows.slice(page * OUTLETS_PAGE, page * OUTLETS_PAGE + OUTLETS_PAGE);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-stone-500">{kind === "vendor" ? "No vendors with a stock location yet." : "No kiosks in your branches."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="px-4 py-2">{kind === "vendor" ? "Vendor" : "Kiosk"}</th>
                <th className="px-3 py-2">Selling area</th>
                {kind === "kiosk" && <th className="px-3 py-2">Attendant</th>}
                <th className="px-3 py-2">Stock on hand</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {shown.map((o) => (
                <OutletRow key={o.id} outlet={o} stock={stockAt.get(o.id) ?? []} canIssue={canIssue} onIssue={() => onIssue(o)} />
              ))}
            </tbody>
          </table>
          <Pager page={page} total={rows.length} size={OUTLETS_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
        </div>
      )}
    </section>
  );
}

function OutletRow({ outlet: o, stock, canIssue, onIssue }: { outlet: LocationRow; stock: OnHandRow[]; canIssue: boolean; onIssue: () => void }) {
  const [editing, setEditing] = useState(false);
  const [area, setArea] = useState(o.area ?? "");
  const [attendant, setAttendant] = useState(o.attendant_id ?? "");
  const attendants = useKioskAttendants();
  const update = useUpdateOutlet();
  const name = o.kind === "vendor" ? (o.vendor_name ?? o.name) : o.name;

  function start() {
    update.reset();
    setArea(o.area ?? "");
    setAttendant(o.attendant_id ?? "");
    setEditing(true);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await update.mutateAsync({ locationId: o.id, area, attendantId: o.kind === "kiosk" ? attendant || null : null });
    setEditing(false);
  }

  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        {name}
        <span className="block text-xs text-stone-500">{o.branch_name}</span>
      </td>
      {editing ? (
        <td colSpan={o.kind === "kiosk" ? 4 : 3} className="px-3 py-2">
          <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="flex flex-wrap items-center gap-2">
            <Input aria-label={`Selling area for ${name}`} className="w-64!" placeholder="Route, market or stall" value={area} onChange={(e) => setArea(e.target.value)} />
            {o.kind === "kiosk" && (
              <Select aria-label={`Attendant for ${name}`} className="w-auto!" value={attendant} onChange={(e) => setAttendant(e.target.value)}>
                <option value="">No attendant</option>
                {(attendants.data ?? [])
                  .filter((a) => a.branch_id === o.branch_id)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.full_name}
                    </option>
                  ))}
              </Select>
            )}
            <Button type="submit" variant="primary" busy={update.isPending}>
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            {update.error && <ErrorNote error={update.error} />}
          </form>
        </td>
      ) : (
        <>
          <td className="px-3 py-2">{o.area ?? <span className="text-stone-500">Not set</span>}</td>
          {o.kind === "kiosk" && <td className="px-3 py-2">{o.attendant_name ?? <span className="text-stone-500">None</span>}</td>}
          <td className="px-3 py-2">
            {stock.length === 0 ? (
              <span className="text-stone-500">None</span>
            ) : (
              stock.map((s) => (
                <span key={s.product_id} className="block">
                  {s.product_name} <span className="num font-medium">{formatInt(s.qty)}</span>
                </span>
              ))
            )}
          </td>
          <td className="px-4 py-2">
            <div className="flex justify-end gap-1">
              <Button variant="ghost" className="text-xs" aria-label={`Edit ${name}`} onClick={start}>
                <Pencil className="size-3.5" /> Edit
              </Button>
              {canIssue && (
                <Button variant="ghost" className="text-xs" aria-label={`Issue stock to ${name}`} onClick={onIssue}>
                  <PackagePlus className="size-3.5" /> Issue stock
                </Button>
              )}
            </div>
          </td>
        </>
      )}
    </tr>
  );
}
