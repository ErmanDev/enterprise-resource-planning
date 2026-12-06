import { Link } from "react-router";
import { Badge, QueryState } from "../ui";
import { attendanceLabel, attendanceTone } from "../../lib/attendance";
import { useBranchStaff, useBranchStock } from "../../lib/branch";
import { formatInt } from "../../lib/format";

const STAFF_SHOWN = 9;
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }) : "");

/** One branch right now: who is at work, and what stock each of its locations holds. */
export function BranchToday({ branchId }: { branchId: string }) {
  const staff = useBranchStaff(branchId);
  const stock = useBranchStock(branchId);

  return (
    <div className="grid grid-cols-5 gap-4">
      <section className="col-span-2 rounded-xl border border-stone-200 bg-white shadow-sm">
        <header className="border-b border-stone-100 px-4 py-2">
          <h2 className="text-sm font-semibold">Staff today</h2>
          {staff.data && (
            <p className="text-xs text-stone-500">
              {formatInt(staff.data.filter((s) => ["present", "late", "half_day"].includes(s.status)).length)} at work ·{" "}
              {formatInt(staff.data.filter((s) => s.status === "not_in").length)} not in yet · {formatInt(staff.data.length)} staff
            </p>
          )}
        </header>
        <QueryState query={staff} isEmpty={(d) => d.length === 0} empty="No staff assigned to this branch.">
          {(rows) => (
            <ul className="divide-y divide-stone-100 text-sm">
              {rows.slice(0, STAFF_SHOWN).map((s) => (
                <li key={s.employee_id} className="flex items-center gap-2 px-4 py-1.5">
                  <span className="min-w-0 flex-1 truncate">
                    {s.employee_name}
                    <span className="block truncate text-xs text-stone-500">{s.position_title}</span>
                  </span>
                  <span className="text-xs text-stone-500">{[time(s.time_in), time(s.time_out)].filter(Boolean).join(" – ")}</span>
                  <Badge tone={attendanceTone[s.status]}>{attendanceLabel[s.status]}</Badge>
                </li>
              ))}
              {rows.length > STAFF_SHOWN && (
                <li className="px-4 py-1.5 text-xs">
                  <Link to="/attendance" className="text-brand-700 hover:underline">
                    {formatInt(rows.length - STAFF_SHOWN)} more on the Attendance page
                  </Link>
                </li>
              )}
            </ul>
          )}
        </QueryState>
      </section>

      <section className="col-span-3 rounded-xl border border-stone-200 bg-white shadow-sm">
        <header className="border-b border-stone-100 px-4 py-2">
          <h2 className="text-sm font-semibold">Stock on hand</h2>
          <p className="text-xs text-stone-500">Every store, kiosk and vendor in the branch, right now.</p>
        </header>
        <QueryState query={stock} isEmpty={(d) => d.length === 0} empty="No stock at this branch.">
          {(rows) => {
            const products = [...new Set(rows.map((r) => r.product_name))].sort();
            const places = [...new Map(rows.map((r) => [r.location_id, r.location_name])).entries()];
            const qty = new Map(rows.map((r) => [`${r.location_id}|${r.product_name}`, r.qty]));
            return (
              <table className="w-full text-sm">
                <thead className="text-xs text-stone-500">
                  <tr className="border-b border-stone-200">
                    <th className="px-4 py-2 text-left">Location</th>
                    {products.map((p) => (
                      <th key={p} className="px-3 py-2 text-right">
                        {p}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {places.map(([id, name]) => (
                    <tr key={id}>
                      <td className="px-4 py-1.5">{name}</td>
                      {products.map((p) => (
                        <td key={p} className="num px-3 py-1.5 text-right">
                          {qty.has(`${id}|${p}`) ? formatInt(qty.get(`${id}|${p}`)!) : <span className="text-stone-300">—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="font-medium">
                    <td className="px-4 py-1.5">Branch total</td>
                    {products.map((p) => (
                      <td key={p} className="num px-3 py-1.5 text-right">
                        {formatInt(rows.filter((r) => r.product_name === p).reduce((s, r) => s + r.qty, 0))}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            );
          }}
        </QueryState>
      </section>
    </div>
  );
}
