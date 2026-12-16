import { Printer } from "lucide-react";
import { useState } from "react";
import type { Column } from "../../lib/export";
import { ExportButton } from "../ExportButton";
import { Button, Input, Select } from "../form";
import { Pager } from "../Pager";
import { QueryState } from "../ui";
import { useAuth } from "../../lib/auth";
import { settlementLabel, useStatement, type StatementRow } from "../../lib/collections";
import { formatDate, formatPeso, monthRange, todayIso } from "../../lib/format";
import { useLocations, type LocationRow } from "../../lib/setup";
import { PAGE_SIZE } from "../../lib/paging";

function entryLabel(r: StatementRow) {
  if (r.entry_kind === "opening") return "Balance brought forward";
  if (r.entry_kind === "report") return "Daily report";
  if (r.entry_kind === "payment") return "Money received";
  if (r.entry_kind === "salary_deduction") return "Salary deduction";
  if (r.entry_kind === "other_deduction") return "Other deduction";
  return settlementLabel[r.entry_kind];
}
const isDeduction = (r: StatementRow) => r.entry_kind === "salary_deduction" || r.entry_kind === "other_deduction";

const columns: Column<StatementRow>[] = [
  ["Date", (r) => r.entry_date],
  ["Entry", entryLabel],
  ["Reference", (r) => r.ref_no],
  ["Details", details],
  ["Charge", (r) => (r.charge === null ? null : Number(r.charge))],
  ["Paid, deducted or settled", (r) => (r.credit === null ? null : Number(r.credit))],
  ["Balance", (r) => Number(r.balance)],
];

function details(r: StatementRow) {
  const money =
    r.entry_kind === "payment"
      ? [Number(r.cash) ? `${formatPeso(Number(r.cash))} cash` : null, Number(r.gcash) ? `${formatPeso(Number(r.gcash))} GCash` : null].filter(Boolean).join(" + ")
      : null;
  const by = r.by_name ? (r.entry_kind === "report" ? `sent by ${r.by_name}` : `by ${r.by_name}`) : null;
  return [money, r.note, by].filter(Boolean).join(" · ");
}

const amount = (n: number | null) => (n && Number(n) > 0.005 ? formatPeso(Number(n)) : "");
const nameOf = (o: LocationRow) => (o.kind === "vendor" ? (o.vendor_name ?? o.name) : o.name);

/** A month's statement of account for one vendor or kiosk, to print and hand over. */
export function Statement() {
  const { canFor } = useAuth();
  const locations = useLocations();
  const outlets = (locations.data ?? [])
    .filter((l) => (l.kind === "vendor" || l.kind === "kiosk") && canFor("remittance.view", l.branch_id))
    .sort((a, b) => a.branch_name.localeCompare(b.branch_name) || a.name.localeCompare(b.name));
  const [picked, setPicked] = useState("");
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [page, setPage] = useState(0);
  const outlet = outlets.find((o) => o.id === picked) ?? outlets[0];
  const { from, to } = monthRange(month);
  const statement = useStatement(outlet?.id ?? null, from, to);

  const rows = statement.data ?? [];
  const closing = rows.length ? Number(rows[rows.length - 1].balance) : 0;
  const sum = (k: "charge" | "credit") => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const deducted = rows.filter(isDeduction).reduce((s, r) => s + Number(r.credit ?? 0), 0);

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm print:border-0 print:shadow-none">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="hidden text-xs font-semibold tracking-wide text-stone-500 uppercase print:block">Panoy Balutan · Statement of account</p>
          <h2 className="font-semibold">{outlet ? nameOf(outlet) : "No vendors or kiosks"}</h2>
          {outlet && (
            <p className="text-xs text-stone-500">
              {outlet.branch_name} · {formatDate(from)} to {formatDate(to)} · printed {formatDate(todayIso())}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 print:hidden">
          <Select
            aria-label="Vendor or kiosk"
            className="w-72!"
            value={outlet?.id ?? ""}
            onChange={(e) => {
              setPicked(e.target.value);
              setPage(0);
            }}
          >
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {nameOf(o)} ({o.branch_name})
              </option>
            ))}
          </Select>
          <Input
            aria-label="Month"
            type="month"
            max={todayIso().slice(0, 7)}
            className="w-auto!"
            value={month}
            onChange={(e) => {
              if (!e.target.value) return;
              setMonth(e.target.value);
              setPage(0);
            }}
          />
          <ExportButton name={`Statement ${outlet ? nameOf(outlet) : ""} ${month}`} rows={rows} columns={columns} />
          <Button onClick={() => window.print()} disabled={!rows.length}>
            <Printer className="size-4" /> Print
          </Button>
        </div>
      </header>

      {outlet && (
        <QueryState query={statement} isEmpty={() => false} empty="">
          {() => (
            <>
              <dl className="grid grid-cols-5 divide-x divide-stone-100 border-b border-stone-100 text-sm">
                {[
                  { label: "Opening balance", value: Number(rows[0]?.balance ?? 0), tone: "" },
                  { label: "Sales to account for", value: sum("charge"), tone: "" },
                  { label: "Approved deductions", value: deducted, tone: "" },
                  { label: "Paid and settled", value: sum("credit") - deducted, tone: "" },
                  { label: closing < -0.005 ? "We owe them" : "Still owed", value: Math.abs(closing), tone: closing > 0.005 ? "text-red-700" : "" },
                ].map((x) => (
                  <div key={x.label} className="px-4 py-2">
                    <dt className="text-xs text-stone-500">{x.label}</dt>
                    <dd className={`num font-semibold ${x.tone}`}>{formatPeso(x.value)}</dd>
                  </div>
                ))}
              </dl>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="text-left text-xs text-stone-500">
                    <tr className="border-b border-stone-200">
                      <th className="px-4 py-2">Date</th>
                      <th className="px-3 py-2">Entry</th>
                      <th className="px-3 py-2">Details</th>
                      <th className="px-3 py-2 text-right">Charge</th>
                      <th className="px-3 py-2 text-right">Paid / deducted</th>
                      <th className="px-4 py-2 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {rows.map((r, i) => (
                      // Every row prints; the screen shows one page.
                      <tr key={`${r.entry_kind}-${r.ref_no ?? "opening"}`} className={Math.floor(i / PAGE_SIZE) === page ? "" : "hidden print:table-row"}>
                        <td className="px-4 py-2 whitespace-nowrap">{formatDate(r.entry_date)}</td>
                        <td className="px-3 py-2">
                          {entryLabel(r)}
                          {r.ref_no && <span className="block text-xs text-stone-500">{r.ref_no}</span>}
                        </td>
                        <td className="px-3 py-2 text-xs text-stone-600">{details(r)}</td>
                        <td className="num px-3 py-2 text-right">{amount(r.charge)}</td>
                        <td className="num px-3 py-2 text-right">{amount(r.credit)}</td>
                        <td className={`num px-4 py-2 text-right font-medium ${Number(r.balance) > 0.005 ? "text-red-700" : ""}`}>{formatPeso(Number(r.balance))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Pager page={page} total={rows.length} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2 print:hidden" />
              </div>
              <p className="hidden px-4 py-3 text-xs text-stone-500 print:block">
                Balance is what is still owed to Panoy Balutan; a negative balance is owed back to the vendor. Received by: ____________________ Date: __________
              </p>
            </>
          )}
        </QueryState>
      )}
    </section>
  );
}
