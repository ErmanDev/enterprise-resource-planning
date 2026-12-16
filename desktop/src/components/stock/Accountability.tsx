import { useState } from "react";
import type { Column } from "../../lib/export";
import { formatInt } from "../../lib/format";
import type { LocationRow } from "../../lib/setup";
import { allAccountability, useAccountability, type AccountabilityRow } from "../../lib/stock";
import { ExportButton } from "../ExportButton";
import { Select } from "../form";
import { Pager } from "../Pager";
import { usePeriod } from "../Period";
import { Badge, QueryState } from "../ui";
import { PAGE_SIZE } from "../../lib/paging";

const status = (r: AccountabilityRow) =>
  [
    r.count_difference < 0 && `Short ${formatInt(-r.count_difference)}`,
    r.count_difference > 0 && `Extra ${formatInt(r.count_difference)}`,
    r.unconfirmed > 0 && `${formatInt(r.unconfirmed)} not confirmed`,
  ].filter(Boolean) as string[];

const columns: Column<AccountabilityRow>[] = [
  ["Branch", (r) => r.branch_name],
  ["Name", (r) => r.location_name],
  ["Product", (r) => r.product_name],
  ["Beginning", (r) => r.beginning],
  ["Received", (r) => r.received],
  ["Returned to them", (r) => r.returned_in],
  ["Sold", (r) => r.sold],
  ["Damaged", (r) => r.damaged],
  ["Returned", (r) => r.returned_out],
  ["Sent out", (r) => r.sent_out],
  ["Count difference", (r) => r.count_difference],
  ["Ending", (r) => r.ending],
  ["Not confirmed yet", (r) => r.unconfirmed],
  ["Check", (r) => status(r).join(", ")],
];

/** Where every piece went, per vendor, kiosk or store and per product, with shortages, extras and unconfirmed goods marked. */
export function Accountability({ kinds, places }: { kinds: string[]; places: LocationRow[] }) {
  const [page, setPage] = useState(0);
  const [locationId, setLocationId] = useState("");
  const [onlyIssues, setOnlyIssues] = useState(false);
  const { period, picker } = usePeriod("day", () => setPage(0));
  const stores = kinds.includes("branch_store");
  const filter = { from: period.from, to: period.to, kinds, locationId, onlyIssues };
  const q = useAccountability(filter, page);
  const num = (n: number, className = "") => <td className={`num px-2 py-2 text-right ${n === 0 ? "text-stone-400" : className}`}>{formatInt(n)}</td>;

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <label className="flex flex-1 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-brand-600"
            checked={onlyIssues}
            onChange={(e) => {
              setOnlyIssues(e.target.checked);
              setPage(0);
            }}
          />
          Only what needs checking
        </label>
        <Select
          aria-label={stores ? "Store" : "Vendor or kiosk"}
          className="w-52!"
          value={locationId}
          onChange={(e) => {
            setLocationId(e.target.value);
            setPage(0);
          }}
        >
          <option value="">{stores ? "All stores" : "All vendors and kiosks"}</option>
          {places.map((l) => (
            <option key={l.id} value={l.id}>
              {l.kind === "vendor" ? (l.vendor_name ?? l.name) : l.name}
            </option>
          ))}
        </Select>
        {picker}
        <ExportButton name={`Stock accountability ${period.stamp}`} rows={() => allAccountability(filter)} columns={columns} />
      </header>
      <QueryState query={q} isEmpty={(d) => d.rows.length === 0} empty={onlyIssues ? "Nothing needs checking." : "No stock in this period."}>
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2 text-left">{stores ? "Store" : "Vendor or kiosk"}</th>
                  <th className="px-2 py-2 text-left">Product</th>
                  <th className="px-2 py-2 text-right">Beginning</th>
                  <th className="px-2 py-2 text-right">+ {stores ? "Received" : "Allocated"}</th>
                  {stores && <th className="px-2 py-2 text-right">+ Returned in</th>}
                  <th className="px-2 py-2 text-right">− Sold</th>
                  <th className="px-2 py-2 text-right">− Damaged</th>
                  <th className="px-2 py-2 text-right">− Returned</th>
                  {stores && <th className="px-2 py-2 text-right">− Sent out</th>}
                  <th className="px-2 py-2 text-right">± Count</th>
                  <th className="px-2 py-2 text-right">= Ending</th>
                  <th className="px-4 py-2 text-left">Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r, i) => {
                  const first = i === 0 || rows[i - 1].location_id !== r.location_id;
                  const checks = status(r);
                  return (
                    <tr key={`${r.location_id}${r.product_id}`} className={checks.length ? "bg-amber-50/60" : ""}>
                      <td className="px-4 py-2">
                        {first && (
                          <>
                            {r.location_name}
                            {!stores && <span className="block text-xs text-stone-500">{r.branch_name}</span>}
                          </>
                        )}
                      </td>
                      <td className="px-2 py-2">{r.product_name}</td>
                      {num(r.beginning)}
                      {num(stores ? r.received : r.received + r.returned_in)}
                      {stores && num(r.returned_in)}
                      {num(r.sold)}
                      {num(r.damaged)}
                      {num(stores ? r.returned_out : r.returned_out + r.sent_out)}
                      {stores && num(r.sent_out)}
                      {num(r.count_difference, r.count_difference < 0 ? "text-red-700" : "text-amber-700")}
                      <td className="num px-2 py-2 text-right font-medium">{formatInt(r.ending)}</td>
                      <td className="space-x-1 px-4 py-2">
                        {checks.map((c) => (
                          <Badge key={c} tone={c.startsWith("Short") ? "red" : "amber"}>
                            {c}
                          </Badge>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
      <p className="border-t border-stone-100 px-4 py-2 text-xs text-stone-500">
        {stores
          ? "± Count is what a physical count or adjustment changed: below zero is missing stock. Not confirmed = sent to the store but not received yet."
          : "A vendor's missing pieces count as sold in the daily report, so they show as money owed under Performance. Not confirmed = allocated but not accepted yet."}
      </p>
    </section>
  );
}
