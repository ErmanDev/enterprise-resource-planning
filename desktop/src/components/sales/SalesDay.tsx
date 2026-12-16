import { Search, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "../../lib/auth";
import type { Column } from "../../lib/export";
import { formatDate, formatInt, formatPeso, formatTime, todayIso } from "../../lib/format";
import { PAGE_SIZE } from "../../lib/paging";
import { allSales, paidBy, receiptNo, useSales, useSalesTotals, type SaleItem, type SaleRow } from "../../lib/sales";
import type { LocationRow } from "../../lib/setup";
import { ExportButton } from "../ExportButton";
import { Button, Input, Select } from "../form";
import { Pager } from "../Pager";
import { ErrorNote, QueryState } from "../ui";
import { ReturnForm } from "./ReturnForm";

/** The whole day, one row per product of each sale. */
const columns: Column<{ s: SaleRow; i: SaleItem }>[] = [
  ["Receipt", ({ s }) => s.ref_no],
  ["Date", ({ s }) => s.sold_on],
  ["Time", ({ s }) => formatTime(s.sold_at)],
  ["Location", ({ s }) => s.location_name],
  ["Branch", ({ s }) => s.branch_name],
  ["Product", ({ i }) => i.product_name],
  ["Quantity", ({ i }) => i.qty],
  ["Returned", ({ i }) => i.returned],
  ["Price", ({ i }) => Number(i.unit_price)],
  ["Amount", ({ i }) => Number(i.amount)],
  ["Sold by", ({ s }) => s.sold_by],
];

/** A day's sales and what should be on hand from them, or one receipt from any day. */
export function SalesDay({ locations }: { locations: LocationRow[] }) {
  const { canFor } = useAuth();
  const [day, setDay] = useState(todayIso());
  const [locationId, setLocationId] = useState("");
  const [page, setPage] = useState(0);
  const [typed, setTyped] = useState("");
  const [receipt, setReceipt] = useState("");
  const [returning, setReturning] = useState<SaleRow | null>(null);
  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    const t = setTimeout(() => setReceipt(receiptNo(typed)), typed ? 300 : 0);
    return () => clearTimeout(t);
  }, [typed]);

  const list = useSales(day, locationId, page, receipt);
  const today = todayIso();
  const weekAgo = new Date(Date.parse(today) - 7 * 86_400_000).toISOString().slice(0, 10);
  const canReturn = (r: SaleRow) => canFor("sales.record", r.branch_id) && r.sold_on >= weekAgo && r.items.some((i) => i.qty > i.returned);
  const showPlace = locations.length > 1 && (!locationId || !!receipt);

  if (returning) return <ReturnForm sale={returning} onDone={() => setReturning(null)} />;

  return (
    <section aria-label="Sales of the day" className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 py-2">
        <label className="relative w-60">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-stone-500" />
          <Input
            type="search"
            aria-label="Find receipt"
            placeholder="Find receipt, e.g. 14"
            className="pl-9!"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setPage(0);
            }}
          />
        </label>
        {locations.length > 1 && (
          <Select
            aria-label="Location"
            className="w-60!"
            disabled={!!typed.trim()}
            value={locationId}
            onChange={(e) => {
              setLocationId(e.target.value);
              setPage(0);
            }}
          >
            <option value="">All locations</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.branch_name})
              </option>
            ))}
          </Select>
        )}
        <Input
          aria-label="Day"
          type="date"
          max={today}
          className="w-auto!"
          disabled={!!typed.trim()}
          value={day}
          onChange={(e) => {
            if (!e.target.value) return;
            setDay(e.target.value);
            setPage(0);
          }}
        />
        {!receipt && (
          <div className="ml-auto">
            <ExportButton name={`Sales ${day}`} rows={async () => (await allSales(day, locationId)).flatMap((s) => s.items.map((i) => ({ s, i })))} columns={columns} />
          </div>
        )}
      </header>

      {!receipt && <DayTotals day={day} locationId={locationId} />}

      <QueryState
        query={list}
        isEmpty={(d) => d.rows.length === 0}
        empty={receipt ? `No sale ${receipt} that you can see.` : day === today ? "No sales yet today." : `No sales on ${formatDate(day)}.`}
      >
        {({ rows, total }) => (
          <div aria-busy={list.isPlaceholderData} className={`overflow-x-auto transition-opacity duration-200 ${list.isPlaceholderData ? "opacity-60" : ""}`}>
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Receipt</th>
                  {showPlace && <th className="px-3 py-2">Location</th>}
                  <th className="px-3 py-2">Items</th>
                  <th className="px-3 py-2">Paid</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="w-28 px-4 py-2">
                    <span className="sr-only">Return</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <tr key={r.id} className="align-top hover:bg-stone-50">
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="num font-medium">{r.ref_no}</span>
                      <span className="block text-xs text-stone-500">
                        {r.sold_on !== today ? `${formatDate(r.sold_on)} ` : ""}
                        {formatTime(r.sold_at)}
                        {r.sold_by ? ` · ${r.sold_by}` : ""}
                      </span>
                    </td>
                    {showPlace && (
                      <td className="px-3 py-2.5">
                        {r.location_name}
                        <span className="block text-xs text-stone-500">{r.branch_name}</span>
                      </td>
                    )}
                    <td className="px-3 py-2.5">
                      {r.items.map((i) => (
                        <span key={i.product_id} className="num block">
                          {formatInt(i.qty)} × {i.product_name} <span className="text-xs text-stone-500">@ {formatPeso(Number(i.unit_price))}</span>
                          {i.returned > 0 && <span className="text-xs text-red-700"> · {formatInt(i.returned)} returned</span>}
                        </span>
                      ))}
                    </td>
                    <td className="num px-3 py-2.5">{paidBy(r)}</td>
                    <td className="num px-3 py-2.5 text-right font-medium whitespace-nowrap">
                      {formatPeso(Number(r.total))}
                      {Number(r.returned) > 0 && <span className="block text-xs font-normal text-red-700">−{formatPeso(Number(r.returned))} returned</span>}
                    </td>
                    <td className="px-4 py-1.5 text-right">
                      {canReturn(r) && (
                        <Button variant="ghost" className="text-xs" aria-label={`Return items from ${r.ref_no}`} onClick={() => setReturning(r)}>
                          <Undo2 className="size-3.5" /> Return
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!receipt && <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />}
          </div>
        )}
      </QueryState>
    </section>
  );
}

/** Sold less refunded = the cash and GCash that should be on hand. */
function DayTotals({ day, locationId }: { day: string; locationId: string }) {
  const totals = useSalesTotals(day, locationId);
  const t = totals.data;
  if (totals.fetchStatus === "paused" && totals.isPlaceholderData) return null; // another day's totals; the list below says it needs internet
  if (totals.error && !t)
    return (
      <div className="border-b border-stone-200 p-4">
        <ErrorNote error={totals.error} />
      </div>
    );
  const count = (n: number, one: string) => `${formatInt(n)} ${one}${n === 1 ? "" : "s"}`;
  const cells = [
    { label: "Sold", value: t?.total, note: t && count(t.count, "sale") },
    { label: "Refunded", value: t?.refunded, note: t && count(t.returns, "return") },
    { label: "Cash on hand", value: t?.cash, note: "after refunds" },
    { label: "GCash", value: t?.gcash, note: "after refunds" },
  ];
  return (
    <dl className={`grid grid-cols-4 divide-x divide-stone-100 border-b border-stone-200 transition-opacity duration-200 ${totals.isPlaceholderData ? "opacity-60" : ""}`}>
      {cells.map((x) => (
        <div key={x.label} className="px-4 py-3">
          <dt className="text-xs text-stone-600">{x.label}</dt>
          <dd>
            <span className="num block text-xl font-semibold">{x.value === undefined ? "…" : formatPeso(x.value)}</span>
            <span className="num block text-xs text-stone-500">{x.note ?? "…"}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
