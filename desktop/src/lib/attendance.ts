import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { hr } from "./supabase";
import { save } from "./outbox";
import { PAGE_SIZE } from "./paging";

export type AttendanceStatus = "present" | "late" | "half_day" | "absent" | "on_leave" | "day_off";
export type BoardStatus = AttendanceStatus | "not_in";

export const attendanceLabel: Record<BoardStatus, string> = {
  present: "Present",
  late: "Late",
  half_day: "Half day",
  absent: "Absent",
  on_leave: "On leave",
  day_off: "Day off",
  not_in: "Not in yet",
};
export const attendanceTone = {
  present: "green",
  late: "amber",
  half_day: "blue",
  absent: "red",
  on_leave: "stone",
  day_off: "stone",
  not_in: "stone",
} as const;

export interface TodayRow {
  employee_id: string;
  employee_name: string;
  position_title: string;
  branch_id: string | null;
  branch_name: string;
  attendance_id: string | null;
  status: BoardStatus;
  time_in: string | null;
  time_out: string | null;
  source: "self" | "manager" | null;
  note: string | null;
  /** Time in or out came from a device that was offline (its own clock). */
  offline: boolean;
}

export interface AttendanceRow {
  id: string;
  employee_id: string;
  employee_name: string | null;
  position_title: string | null;
  work_date: string;
  branch_name: string;
  status: AttendanceStatus;
  time_in: string | null;
  time_out: string | null;
  hours: number | null;
  source: "self" | "manager";
  note: string | null;
  recorded_by_name: string | null;
  /** Time in or out came from a device that was offline (its own clock). */
  offline: boolean;
}

export interface SummaryRow {
  employee_id: string;
  employee_name: string;
  branch_name: string;
  present: number;
  late: number;
  half_day: number;
  absent: number;
  on_leave: number;
  day_off: number;
  hours: number;
}

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

const TZ = "Asia/Manila";
/** "8:05 PM" in Manila time. */
export const clockTime = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-PH", { hour: "numeric", minute: "2-digit", timeZone: TZ }).format(new Date(iso)) : "—";
/** "HH:MM" (24h, Manila) for <input type="time">. */
export const inputTime = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ }).format(new Date(iso)) : "";
/** A Manila date + "HH:MM" as an instant. */
export const manilaInstant = (date: string, time: string) => (time ? `${date}T${time}:00+08:00` : null);

const range = (page: number) => [page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1] as const;

/** Today's board, one page: filtered by branch and status on the server. */
export const useToday = (f: { branch: string; status: BoardStatus | "" }, page: number) =>
  useQuery({
    queryKey: ["attendance", "today", f.branch, f.status, page],
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    queryFn: async () => {
      let q = hr().from("v_attendance_today").select("*", { count: "exact" });
      if (f.branch) q = q.eq("branch_name", f.branch);
      if (f.status) q = q.eq("status", f.status);
      const res = await q.order("branch_name").order("employee_name").order("employee_id").range(...range(page));
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as TodayRow[], total: res.count ?? 0 };
    },
  });

/**
 * Branch and status of every active employee today, for the branch list and the status counts.
 * One short row per active staff member (tens, not thousands), so no paging.
 */
export const useTodayCounts = () =>
  useQuery({
    queryKey: ["attendance", "today", "counts"],
    refetchInterval: 60_000,
    queryFn: async () =>
      unwrap<{ branch_name: string; status: BoardStatus }[]>(await hr().from("v_attendance_today").select("branch_name, status").order("branch_name")),
  });

/** My records, newest first, one page at a time. */
export const useMyAttendance = (me: string | undefined, page: number) =>
  useQuery({
    queryKey: ["attendance", "mine", me, page],
    enabled: Boolean(me),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await hr()
        .from("v_attendance")
        .select("*", { count: "exact" })
        .eq("employee_id", me!)
        .order("work_date", { ascending: false })
        .order("id")
        .range(...range(page));
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as AttendanceRow[], total: res.count ?? 0 };
    },
  });

/** My two latest records: enough to find today's and an open night shift that began yesterday. */
export const useMyShift = (me: string | undefined) =>
  useQuery({
    queryKey: ["attendance", "shift", me],
    enabled: Boolean(me),
    queryFn: async () =>
      unwrap<AttendanceRow[]>(
        await hr().from("v_attendance").select("*").eq("employee_id", me!).order("work_date", { ascending: false }).order("id").limit(2),
      ),
  });

/** Per-person totals for a date range, one page at a time. */
export const useSummary = (from: string, to: string, page: number) =>
  useQuery({
    queryKey: ["attendance", "summary", from, to, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await hr()
        .rpc("attendance_summary", { p_from: from, p_to: to }, { count: "exact" })
        .order("employee_name")
        .order("employee_id")
        .range(...range(page));
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as SummaryRow[], total: res.count ?? 0 };
    },
  });

function useAttendanceMutation<A>(fn: (a: A) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["attendance"] }) });
}

export const useClockIn = () =>
  useAttendanceMutation(async (note: string | null) =>
    // p_at: the moment of the click; the server only uses it if this waited offline (then flagged).
    unwrap(await save("hr.clock_in", { p_note: note, p_at: new Date().toISOString() }, "Clock in")),
  );

export const useClockOut = () =>
  useAttendanceMutation(async (note: string | null) =>
    unwrap(await save("hr.clock_out", { p_note: note, p_at: new Date().toISOString() }, "Clock out")),
  );

export const useRecordAttendance = () =>
  useAttendanceMutation(
    async (a: {
      employeeId: string;
      date: string;
      status: AttendanceStatus;
      timeIn: string | null;
      timeOut: string | null;
      note: string;
    }) =>
      unwrap(
        await save(
          "hr.record_attendance",
          {
            p_employee_id: a.employeeId,
            p_work_date: a.date,
            p_status: a.status,
            p_time_in: a.timeIn,
            p_time_out: a.timeOut,
            p_note: a.note,
          },
          `Attendance ${a.date}`,
        ),
      ),
  );
