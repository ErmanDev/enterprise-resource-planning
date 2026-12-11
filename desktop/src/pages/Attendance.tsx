import { CalendarCheck, Pencil } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import ClockCard from "../components/attendance/ClockCard";
import RecordForm from "../components/attendance/RecordForm";
import { Button, Input, Select } from "../components/form";
import { Badge, Empty, ErrorNote, QueryState, Spinner } from "../components/ui";
import {
  attendanceLabel,
  attendanceTone,
  clockTime,
  useMyAttendance,
  useSummary,
  useToday,
  type BoardStatus,
  type TodayRow,
} from "../lib/attendance";
import { useAuth } from "../lib/auth";
import { formatDate, todayIso } from "../lib/format";

type Tab = "today" | "mine" | "summary";

export default function Attendance() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const isManager = can("attendance.manage");
  const tabs: { key: Tab; label: string; show: boolean }[] = [
    { key: "today", label: "Today", show: isManager },
    { key: "mine", label: "My attendance", show: true },
    { key: "summary", label: "Monthly summary", show: isManager },
  ];
  const visible = tabs.filter((t) => t.show);
  const tab = (visible.find((t) => t.key === params.get("tab"))?.key ?? visible[0].key) as Tab;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <CalendarCheck className="size-6 text-stone-500" /> Attendance
        </h1>
        <p className="text-sm text-stone-500">Clock-in times come from the server in Manila time, so they can't be changed on a device.</p>
      </header>

      <nav className="flex gap-1 border-b border-stone-200">
        {visible.map((t) => (
          <button
            key={t.key}
            aria-current={tab === t.key || undefined}
            onClick={() => setParams({ tab: t.key }, { replace: true })}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm ${
              tab === t.key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-stone-600 hover:text-stone-900"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === "today" && <TodayBoard />}
      {tab === "mine" && <Mine />}
      {tab === "summary" && <Summary />}
    </div>
  );
}

function TodayBoard() {
  const { canFor, profile } = useAuth();
  const q = useToday(true);
  const [branch, setBranch] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  const branches = useMemo(() => [...new Set((q.data ?? []).map((r) => r.branch_name))], [q.data]);
  const rows = (q.data ?? []).filter((r) => !branch || r.branch_name === branch);
  const counts = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});

  if (q.isPending) return <div className="flex justify-center py-10"><Spinner /></div>;
  if (q.error) return <ErrorNote error={q.error} />;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} className="w-auto!">
          <option value="">All branches</option>
          {branches.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </Select>
        {(["present", "late", "not_in", "absent", "on_leave", "day_off", "half_day"] as BoardStatus[])
          .filter((s) => counts[s])
          .map((s) => (
            <Badge key={s} tone={attendanceTone[s]}>
              {attendanceLabel[s]}: {counts[s]}
            </Badge>
          ))}
      </div>
      {rows.length === 0 ? (
        <Empty>No active staff to show.</Empty>
      ) : (
        <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white shadow-sm">
          {rows.map((r: TodayRow) => (
            <li key={r.employee_id} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{r.employee_name}</div>
                  <div className="text-xs text-stone-500">
                    {r.position_title} · {r.branch_name}
                  </div>
                </div>
                <span className="num text-sm text-stone-600">
                  {r.time_in ? `${clockTime(r.time_in)} – ${r.time_out ? clockTime(r.time_out) : "now"}` : ""}
                  {r.offline && <span title="Recorded on a device without internet, using its own clock" className="ml-1 text-amber-700">(offline)</span>}
                </span>
                <Badge tone={attendanceTone[r.status]}>{attendanceLabel[r.status]}</Badge>
                {canFor("attendance.manage", r.branch_id) && r.employee_id !== profile?.employee_id && editing !== r.employee_id && (
                  <Button variant="ghost" className="text-xs" onClick={() => setEditing(r.employee_id)}>
                    <Pencil className="size-3.5" /> Record
                  </Button>
                )}
              </div>
              {r.note && <p className="mt-1 text-xs text-stone-500">“{r.note}”</p>}
              {editing === r.employee_id && (
                <div className="mt-2">
                  <RecordForm
                    employeeId={r.employee_id}
                    employeeName={r.employee_name}
                    current={
                      r.status !== "not_in" ? { status: r.status, time_in: r.time_in, time_out: r.time_out } : undefined
                    }
                    onDone={() => setEditing(null)}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Mine() {
  const { profile } = useAuth();
  const q = useMyAttendance(profile?.employee_id);
  return (
    <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
      <ClockCard />
      <section className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-semibold">Last 31 days</h2>
        <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No attendance recorded yet.">
          {(rows) => (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="py-2">Date</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">In – out</th>
                  <th className="py-2 text-right">Hours</th>
                  <th className="py-2">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2">{formatDate(r.work_date)}</td>
                    <td className="py-2">
                      <Badge tone={attendanceTone[r.status]}>{attendanceLabel[r.status]}</Badge>
                    </td>
                    <td className="num py-2">{r.time_in ? `${clockTime(r.time_in)} – ${clockTime(r.time_out)}` : "—"}</td>
                    <td className="num py-2 text-right">{r.hours ?? "—"}</td>
                    <td className="py-2 text-xs text-stone-500">
                      {r.note}
                      {r.source === "manager" && ` (recorded by ${r.recorded_by_name ?? "a manager"})`}
                      {r.offline && <span className="text-amber-700"> (recorded offline, device time)</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </QueryState>
      </section>
    </div>
  );
}

function Summary() {
  const today = todayIso();
  const [month, setMonth] = useState(today.slice(0, 7));
  const from = `${month}-01`;
  const lastDay = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const to = `${month}-${String(lastDay).padStart(2, "0")}`;
  const q = useSummary(from, to < today ? to : today, true);

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        Month
        <Input type="month" value={month} max={today.slice(0, 7)} onChange={(e) => setMonth(e.target.value)} className="w-auto!" />
      </label>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No attendance recorded for this month.">
        {(rows) => (
          <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs text-stone-500">
                <tr>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-3 py-2.5 text-right">Present</th>
                  <th className="px-3 py-2.5 text-right">Late</th>
                  <th className="px-3 py-2.5 text-right">Half day</th>
                  <th className="px-3 py-2.5 text-right">Absent</th>
                  <th className="px-3 py-2.5 text-right">Leave</th>
                  <th className="px-3 py-2.5 text-right">Day off</th>
                  <th className="px-4 py-2.5 text-right">Hours</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <tr key={r.employee_id}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{r.employee_name}</div>
                      <div className="text-xs text-stone-500">{r.branch_name}</div>
                    </td>
                    <td className="num px-3 py-2.5 text-right">{r.present}</td>
                    <td className={`num px-3 py-2.5 text-right ${r.late ? "font-medium text-amber-700" : ""}`}>{r.late}</td>
                    <td className="num px-3 py-2.5 text-right">{r.half_day}</td>
                    <td className={`num px-3 py-2.5 text-right ${r.absent ? "font-medium text-red-700" : ""}`}>{r.absent}</td>
                    <td className="num px-3 py-2.5 text-right">{r.on_leave}</td>
                    <td className="num px-3 py-2.5 text-right">{r.day_off}</td>
                    <td className="num px-4 py-2.5 text-right">{Number(r.hours).toFixed(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
    </div>
  );
}
