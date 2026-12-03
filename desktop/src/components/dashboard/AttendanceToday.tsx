import { CalendarCheck } from "lucide-react";
import { Link } from "react-router";
import { attendanceLabel, attendanceTone, useToday, type BoardStatus } from "../../lib/attendance";
import { Card, QueryState } from "../ui";

const ORDER: BoardStatus[] = ["present", "late", "not_in", "absent", "on_leave", "day_off", "half_day"];

/** Managers: today's attendance at a glance, per branch. */
export default function AttendanceToday() {
  const q = useToday(true);
  return (
    <Card
      title="Today's attendance"
      icon={<CalendarCheck className="size-4" />}
      action={
        <Link to="/attendance" className="text-xs font-medium text-brand-700 hover:underline">
          Open board →
        </Link>
      }
    >
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No active staff.">
        {(rows) => {
          const byBranch = new Map<string, Record<string, number>>();
          for (const r of rows) {
            const c = byBranch.get(r.branch_name) ?? {};
            c[r.status] = (c[r.status] ?? 0) + 1;
            byBranch.set(r.branch_name, c);
          }
          return (
            <ul className="space-y-3">
              {[...byBranch.entries()].map(([name, c]) => (
                <li key={name}>
                  <div className="mb-1 text-sm font-medium">{name}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {ORDER.filter((s) => c[s]).map((s) => (
                      <span
                        key={s}
                        className={`num rounded-full px-2 py-0.5 text-xs font-medium ${
                          {
                            green: "bg-emerald-100 text-emerald-700",
                            amber: "bg-amber-100 text-amber-800",
                            red: "bg-red-100 text-red-700",
                            blue: "bg-sky-100 text-sky-700",
                            stone: "bg-stone-100 text-stone-700",
                          }[attendanceTone[s]]
                        }`}
                      >
                        {attendanceLabel[s]} {c[s]}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          );
        }}
      </QueryState>
    </Card>
  );
}
