import { Fragment, useState, type FormEvent } from "react";
import type { Column } from "../../lib/export";
import { ExportButton } from "../ExportButton";
import { blankToNull, Button, Input } from "../form";
import { Pager } from "../Pager";
import { Badge, ErrorNote, QueryState } from "../ui";
import { formatPeso, monthRange, todayIso } from "../../lib/format";
import type { LocationRow } from "../../lib/setup";
import { allVendorReports, useReportedOutlets, useReviewReport, useVendorReports, type ReportLine, type VendorReport } from "../../lib/vendors";
import { PAGE_SIZE } from "../../lib/paging";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" });

/** The whole month, one row per product of each report. */
const columns: Column<{ r: VendorReport; l: ReportLine }>[] = [
  ["Date", ({ r }) => r.report_date],
  ["Report", ({ r }) => r.ref_no],
  ["Vendor or kiosk", ({ r }) => (r.location_kind === "vendor" ? r.reported_by : r.location_name)],
  ["Branch", ({ r }) => r.branch_name],
  ["Product", ({ l }) => l.product],
  ["Beginning", ({ l }) => l.opening],
  ["Additional received", ({ l }) => l.received],
  ["Other changes", ({ l }) => l.other_changes],
  ["Ending", ({ l }) => l.ending],
  ["Damaged", ({ l }) => l.damaged],
  ["Damaged accepted", ({ l }) => l.damaged_ok],
  ["Returned", ({ l }) => l.returned],
  ["Returns accepted", ({ l }) => l.returned_ok],
  ["Accounted quantity", ({ l }) => l.charged],
  ["Price", ({ l }) => (l.unit_price === null ? null : Number(l.unit_price))],
  ["Accounted sales", ({ l }) => (l.unit_price === null ? null : Number((l.charged * Number(l.unit_price)).toFixed(2)))],
  ["Concerns", ({ r }) => r.concerns],
];

/** What each vendor and kiosk reported from the phone for a day, and who hasn't yet. */
export function DailyReports({ outlets }: { outlets: LocationRow[] }) {
  const [day, setDayRaw] = useState(todayIso());
  const [page, setPage] = useState(0);
  const [checking, setChecking] = useState<string | null>(null);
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
        <ExportButton
          name={`Vendor and kiosk reports ${day.slice(0, 7)}`}
          rows={async () => {
            const { from, to } = monthRange(day.slice(0, 7));
            return (await allVendorReports(from, to)).flatMap((r) => (r.lines ?? []).map((l) => ({ r, l })));
          }}
          columns={columns}
        />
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
                  <th className="px-3 py-2 text-right">Before deductions</th>
                  <th className="px-4 py-2">Concerns</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => {
                  const diff = Number(r.difference);
                  return (
                    <Fragment key={r.id}>
                    <tr className="align-top">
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
                              ({l.ending} left{l.damaged ? `, ${l.damaged} damaged${refused(l.damaged, l.damaged_ok)}` : ""}
                              {l.returned ? `, ${l.returned} returned${refused(l.returned, l.returned_ok)}` : ""}
                              {l.unit_price === null && l.sold > 0 ? ", no price set" : ""})
                            </span>
                          </span>
                        ))}
                        {r.review_pending && checking !== r.id && (
                          <span className="mt-1 flex items-center gap-2">
                            <Badge tone="amber">Damage or returns to check</Badge>
                            {r.can_review && (
                              <Button variant="ghost" className="py-1! text-xs" aria-label={`Check damage and returns, ${r.ref_no}`} onClick={() => setChecking(r.id)}>
                                Check
                              </Button>
                            )}
                          </span>
                        )}
                        {r.reviewed_by && (
                          <span className="block text-xs text-stone-500">
                            Checked by {r.reviewed_by}
                            {r.review_note && `: ${r.review_note}`}
                          </span>
                        )}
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
                    {checking === r.id && (
                      <tr className="border-t-0!">
                        <td colSpan={6} className="px-4 pb-3">
                          <ReviewForm report={r} onDone={() => setChecking(null)} />
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

const refused = (reported: number, ok: number | null) => (ok !== null && ok < reported ? ` (${ok} accepted)` : "");

/** Management accepts the damage and returns, or fewer of them. Refused pieces are charged like sold ones. */
function ReviewForm({ report, onDone }: { report: VendorReport; onDone: () => void }) {
  const review = useReviewReport();
  const lines = (report.lines ?? []).filter((l) => l.damaged + l.returned > 0);
  const [ok, setOk] = useState<Record<string, { damaged: string; returned: string }>>(
    Object.fromEntries(lines.map((l) => [l.product_id, { damaged: String(l.damaged), returned: String(l.returned) }])),
  );
  const [note, setNote] = useState("");
  const rows = lines.map((l) => ({ ...l, dOk: Number(ok[l.product_id].damaged || 0), rOk: Number(ok[l.product_id].returned || 0) }));
  const charge = rows.reduce((s, l) => s + (l.damaged - l.dOk + l.returned - l.rOk) * Number(l.unit_price ?? 0), 0);
  const notAll = rows.some((l) => l.dOk < l.damaged || l.rOk < l.returned);
  const set = (id: string, k: "damaged" | "returned", v: string) => setOk({ ...ok, [id]: { ...ok[id], [k]: v } });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await review.mutateAsync({ id: report.id, lines: rows.map((l) => ({ product_id: l.product_id, damaged_ok: l.dOk, returned_ok: l.rOk })), note: blankToNull(note) });
    onDone();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={`Check damage and returns, ${report.ref_no}`} className="space-y-2 rounded-lg bg-stone-50 p-3">
      {rows.map((l) => (
        <div key={l.product_id} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-40">{l.product}</span>
          {l.damaged > 0 && (
            <label className="flex items-center gap-2">
              Damaged accepted
              <Input type="number" min={0} max={l.damaged} step={1} required className="w-20!" value={ok[l.product_id].damaged} onChange={(e) => set(l.product_id, "damaged", e.target.value)} />
              of {l.damaged}
            </label>
          )}
          {l.returned > 0 && (
            <label className="ml-4 flex items-center gap-2">
              Returns received
              <Input type="number" min={0} max={l.returned} step={1} required className="w-20!" value={ok[l.product_id].returned} onChange={(e) => set(l.product_id, "returned", e.target.value)} />
              of {l.returned}
            </label>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Reason" required={notAll} placeholder={notAll ? "Why some are not accepted (required)" : "Note (optional)"} className="w-80!" value={note} onChange={(e) => setNote(e.target.value)} />
        <Button type="submit" variant="primary" busy={review.isPending}>
          {notAll ? "Save" : "Accept all"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        {charge > 0 && <span className="text-sm text-amber-700">Adds {formatPeso(charge)} to what they must remit.</span>}
      </div>
      {review.error && <ErrorNote error={review.error} />}
    </form>
  );
}
