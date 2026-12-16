import { CalendarCheck, Pencil } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import ClockCard from "../components/attendance/ClockCard";
import RecordForm from "../components/attendance/RecordForm";
import { Button, Input, Select } from "../components/form";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, QueryState } from "../components/ui";
import {
  attendanceLabel,
  attendanceTone,
  clockTime,
  useMyAttendance,
  useSummary,
  useToday,
  useTodayCounts,
  type BoardStatus,
} from "../lib/attendance";
import { useAuth } from "../lib/auth";
import { formatDate, todayIso } from "../lib/format";
import { PAGE_SIZE } from "../lib/paging";

export default function Attendance() {
  const { can } = useAuth();
  const isManager = can("attendance.manage");
  const tabs = [
    ...(isManager ? [{ key: "today", label: "Today" }] : []),
    { key: "mine", label: "My attendance" },
    ...(isManager ? [{ key: "summary", label: "Monthly summary" }] : []),
  ];
  const [tab, setTab] = useTab(tabs);

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <CalendarCheck className="size-6 text-stone-500" /> Attendance
        </h1>
        <p className="text-sm text-stone-500">Clock-in times come from the server in Manila time, so they can't be changed on a device.</p>
      </header>

      <Tabs tabs={tabs} tab={tab} onTab={setTab} />

      {tab === "today" && <TodayBoard />}
      {tab === "mine" && <Mine />}
      {tab === "summary" && <Summary />}
    </div>
  );
}

const STATUS_ORDER: BoardStatus[] = ["present", "late", "half_day", "not_in", "absent", "on_leave", "day_off"];

/** A status count that filters the board; pressed again, it shows everyone. */
function StatusChip({ label, count, pressed, onClick }: { label: string; count: number; pressed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
        pressed ? "border-stone-800 bg-stone-800 text-white" : "border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50"
      }`}
    >
      {label}
      <span className={`num ${pressed ? "text-stone-300" : "text-stone-500"}`}>{count}</span>
    </button>
  );
}

function TodayBoard() {
  const { canFor, profile } = useAuth();
  const [branch, setBranch] = useState("");
  const [status, setStatus] = useState<BoardStatus | "">("");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const q = useToday({ branch, status }, page);
  const all = useTodayCounts();

  const branches = useMemo(() => [...new Set((all.data ?? []).map((r) => r.branch_name))].sort(), [all.data]);
  const inBranch = (all.data ?? []).filter((r) => !branch || r.branch_name === branch);
  const counts = inBranch.reduce<Partial<Record<BoardStatus, number>>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});
  const filter = (next: { branch?: string; status?: BoardStatus | "" }) => {
    if (next.branch !== undefined) setBranch(next.branch);
    if (next.status !== undefined) setStatus(next.status);
    setPage(0);
    setEditing(null);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Branch" value={branch} onChange={(e) => filter({ branch: e.target.value })} className="mr-1 w-auto!">
          <option value="">All branches</option>
          {branches.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </Select>
        <div role="group" aria-label="Show by status" className="flex flex-wrap items-center gap-1.5">
          <StatusChip label="Everyone" count={inBranch.length} pressed={status === ""} onClick={() => filter({ status: "" })} />
          {STATUS_ORDER.filter((s) => counts[s] || status === s).map((s) => (
            <StatusChip key={s} label={attendanceLabel[s]} count={counts[s] ?? 0} pressed={status === s} onClick={() => filter({ status: status === s ? "" : s })} />
          ))}
        </div>
      </div>

      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <QueryState
          query={q}
          isEmpty={(d) => d.rows.length === 0}
          empty={status || branch ? "No one matches this filter today." : "No active staff to show."}
        >
          {({ rows, total }) => (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="text-left text-xs text-stone-500">
                    <tr className="border-b border-stone-200">
                      <th className="px-4 py-2">Employee</th>
                      <th className="px-3 py-2">Branch</th>
                      <th className="px-3 py-2">In – out</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Note</th>
                      <th className="px-4 py-2">
                        <span className="sr-only">Action</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {rows.map((r) => (
                      <Fragment key={r.employee_id}>
                        <tr>
                          <td className="px-4 py-2.5">
                            <div className="font-medium">{r.employee_name}</div>
                            <div className="text-xs text-stone-500">{r.position_title}</div>
                          </td>
                          <td className="px-3 py-2.5">{r.branch_name}</td>
                          <td className="num px-3 py-2.5 whitespace-nowrap text-stone-600">
                            {r.time_in ? `${clockTime(r.time_in)} – ${r.time_out ? clockTime(r.time_out) : "now"}` : "—"}
                            {r.offline && (
                              <span title="Recorded on a device without internet, using its own clock" className="ml-1 text-amber-700">
                                (offline)
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <Badge tone={attendanceTone[r.status]}>{attendanceLabel[r.status]}</Badge>
                          </td>
                          <td className="max-w-56 px-3 py-2.5 text-xs text-stone-500">{r.note ? `“${r.note}”` : ""}</td>
                          <td className="px-4 py-2.5 text-right">
                            {canFor("attendance.manage", r.branch_id) && r.employee_id !== profile?.employee_id && editing !== r.employee_id && (
                              <Button variant="ghost" className="cursor-pointer text-xs" onClick={() => setEditing(r.employee_id)}>
                                <Pencil className="size-3.5" /> Record
                              </Button>
                            )}
                          </td>
                        </tr>
                        {editing === r.employee_id && (
                          <tr>
                            <td colSpan={6} className="px-4 pb-3">
                              <RecordForm
                                employeeId={r.employee_id}
                                employeeName={r.employee_name}
                                current={r.status !== "not_in" ? { status: r.status, time_in: r.time_in, time_out: r.time_out } : undefined}
                                onDone={() => setEditing(null)}
                              />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
            </>
          )}
        </QueryState>
      </section>
    </div>
  );
}

function Mine() {
  const { profile } = useAuth();
  const [page, setPage] = useState(0);
  const q = useMyAttendance(profile?.employee_id, page);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[320px_1fr]">
      <ClockCard />
      <section className="min-w-0 rounded-xl border border-stone-200 bg-white shadow-sm">
        <h2 className="border-b border-stone-100 px-4 py-3 text-sm font-semibold text-stone-800">My records</h2>
        <QueryState query={q} isEmpty={(d) => d.rows.length === 0} empty="No attendance recorded yet.">
          {({ rows, total }) => (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="text-left text-xs text-stone-500">
                    <tr className="border-b border-stone-200">
                      <th className="px-4 py-2">Date</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">In – out</th>
                      <th className="px-3 py-2 text-right">Hours</th>
                      <th className="px-4 py-2">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2 whitespace-nowrap">{formatDate(r.work_date)}</td>
                        <td className="px-3 py-2">
                          <Badge tone={attendanceTone[r.status]}>{attendanceLabel[r.status]}</Badge>
                        </td>
                        <td className="num px-3 py-2 whitespace-nowrap">{r.time_in ? `${clockTime(r.time_in)} – ${clockTime(r.time_out)}` : "—"}</td>
                        <td className="num px-3 py-2 text-right">{r.hours ?? "—"}</td>
                        <td className="px-4 py-2 text-xs text-stone-500">
                          {r.note}
                          {r.source === "manager" && ` (recorded by ${r.recorded_by_name ?? "a manager"})`}
                          {r.offline && <span className="text-amber-700"> (recorded offline, device time)</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
            </>
          )}
        </QueryState>
      </section>
    </div>
  );
}

function Summary() {
  const today = todayIso();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [page, setPage] = useState(0);
  const from = `${month}-01`;
  const lastDay = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const to = `${month}-${String(lastDay).padStart(2, "0")}`;
  const q = useSummary(from, to < today ? to : today, page);

  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm">
        Month
        <Input
          type="month"
          value={month}
          max={today.slice(0, 7)}
          onChange={(e) => {
            if (!e.target.value) return;
            setMonth(e.target.value);
            setPage(0);
          }}
          className="w-auto!"
        />
      </label>
      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <QueryState query={q} isEmpty={(d) => d.rows.length === 0} empty="No attendance recorded for this month.">
          {({ rows, total }) => (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="text-left text-xs text-stone-500">
                    <tr className="border-b border-stone-200">
                      <th className="px-4 py-2">Employee</th>
                      <th className="px-3 py-2 text-right">Present</th>
                      <th className="px-3 py-2 text-right">Late</th>
                      <th className="px-3 py-2 text-right">Half day</th>
                      <th className="px-3 py-2 text-right">Absent</th>
                      <th className="px-3 py-2 text-right">Leave</th>
                      <th className="px-3 py-2 text-right">Day off</th>
                      <th className="px-4 py-2 text-right">Hours</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {rows.map((r) => (
                      <tr key={r.employee_id}>
                        <td className="px-4 py-2">
                          <div className="font-medium">{r.employee_name}</div>
                          <div className="text-xs text-stone-500">{r.branch_name}</div>
                        </td>
                        <td className="num px-3 py-2 text-right">{r.present}</td>
                        <td className={`num px-3 py-2 text-right ${r.late ? "font-medium text-amber-700" : ""}`}>{r.late}</td>
                        <td className="num px-3 py-2 text-right">{r.half_day}</td>
                        <td className={`num px-3 py-2 text-right ${r.absent ? "font-medium text-red-700" : ""}`}>{r.absent}</td>
                        <td className="num px-3 py-2 text-right">{r.on_leave}</td>
                        <td className="num px-3 py-2 text-right">{r.day_off}</td>
                        <td className="num px-4 py-2 text-right">{Number(r.hours).toFixed(1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
            </>
          )}
        </QueryState>
      </section>
    </div>
  );
}
