import { useState } from "react";
import { Input } from "../form";
import { Pager } from "../Pager";
import { QueryState } from "../ui";
import { formatPeso, todayIso } from "../../lib/format";
import type { LocationRow } from "../../lib/setup";
import { REPORTS_PAGE, useReportedOutlets, useVendorReports } from "../../lib/vendors";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" });

/** What each vendor and kiosk reported from the phone for a day, and who hasn't yet. */
export function DailyReports({ outlets }: { outlets: LocationRow[] }) {
  const [day, setDayRaw] = useState(todayIso());
  const [page, setPage] = useState(0);
  const reports = useVendorReports(day, page);
  const reportedIds = useReportedOutlets(day);
  const reported = new Set((reportedIds.data ?? []).map((r) => r.location_id));
  const missing = reportedIds.data ? outlets.filter((o) => !reported.has(o.id)) : [];
  const setDay = (d: string) => {
    setDayRaw(d);
    setPage(0);
  };
  const nameOf = (o: LocationRow) => (o.kind === "vendor" ? (o.vendor_name ?? o.name) : o.name);

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-3 border-b border-stone-100 px-4 py-2">
        <h2 className="flex-1 text-sm font-semibold">Daily reports</h2>
        <Input aria-label="Report day" type="date" max={todayIso()} className="w-auto!" value={day} onChange={(e) => setDay(e.target.value)} />
      </header>
      {missing.length > 0 && (
        <p className="border-b border-stone-100 px-4 py-2 text-sm text-stone-600">
          Not reported yet: <span className="font-medium text-stone-800">{missing.map(nameOf).join(", ")}</span>
        </p>
      )}
      <QueryState query={reports} isEmpty={(d) => d.rows.length === 0} empty="No reports for this day.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">From</th>
                  <th className="px-3 py-2">Sold</th>
                  <th className="px-3 py-2 text-right">Accounted sales</th>
                  <th className="px-3 py-2 text-right">Cash + GCash</th>
                  <th className="px-3 py-2 text-right">Difference</th>
                  <th className="px-4 py-2">Concerns</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => {
                  const diff = Number(r.difference);
                  return (
                    <tr key={r.id} className="align-top">
                      <td className="px-4 py-2">
                        {r.location_kind === "vendor" ? r.reported_by : r.location_name}
                        <span className="block text-xs text-stone-500">
                          {r.branch_name} · {r.ref_no} · {time(r.created_at)}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {(r.lines ?? []).map((l) => (
                          <span key={l.product} className="block">
                            {l.product} <span className="num font-medium">{l.sold}</span>
                            <span className="text-xs text-stone-500">
                              {" "}
                              ({l.ending} left{l.damaged ? `, ${l.damaged} damaged` : ""}
                              {l.returned ? `, ${l.returned} returned` : ""}
                              {l.unit_price === null && l.sold > 0 ? ", no price set" : ""})
                            </span>
                          </span>
                        ))}
                      </td>
                      <td className="num px-3 py-2 text-right font-medium">{formatPeso(Number(r.accounted_value))}</td>
                      <td className="num px-3 py-2 text-right">
                        {formatPeso(Number(r.cash_sales) + Number(r.gcash_sales))}
                        <span className="block text-xs text-stone-500">
                          {formatPeso(Number(r.cash_sales))} cash · {formatPeso(Number(r.gcash_sales))} GCash
                        </span>
                      </td>
                      <td className={`num px-3 py-2 text-right font-medium ${diff < -0.005 ? "text-red-700" : diff > 0.005 ? "text-stone-800" : "text-emerald-700"}`}>
                        {Math.abs(diff) < 0.005 ? "Matches" : diff < 0 ? `${formatPeso(-diff)} short` : `${formatPeso(diff)} over`}
                      </td>
                      <td className="px-4 py-2 text-xs text-stone-600">{r.concerns}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager page={page} total={total} size={REPORTS_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}
