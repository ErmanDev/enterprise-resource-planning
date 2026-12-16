import { CalendarCheck } from "lucide-react";
import { Link } from "react-router";
import { attendanceLabel, attendanceTone, useTodayCounts, type BoardStatus } from "../../lib/attendance";
import { Badge, Card, QueryState } from "../ui";

const ORDER: BoardStatus[] = ["present", "late", "not_in", "absent", "on_leave", "day_off", "half_day"];

/** Managers: today's attendance at a glance, per branch. */
export default function AttendanceToday() {
  const q = useTodayCounts();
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
                      <Badge key={s} tone={attendanceTone[s]}>
                        {attendanceLabel[s]} {c[s]}
                      </Badge>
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
