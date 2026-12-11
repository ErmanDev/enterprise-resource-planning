import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { hr } from "./supabase";
import { save } from "./outbox";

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

export const useToday = (enabled: boolean) =>
  useQuery({
    queryKey: ["attendance", "today"],
    enabled,
    refetchInterval: 60_000,
    queryFn: async () =>
      unwrap<TodayRow[]>(await hr().from("v_attendance_today").select("*").order("branch_name").order("employee_name")),
  });

export const useMyAttendance = (me: string | undefined) =>
  useQuery({
    queryKey: ["attendance", "mine", me],
    enabled: Boolean(me),
    queryFn: async () =>
      unwrap<AttendanceRow[]>(
        await hr().from("v_attendance").select("*").eq("employee_id", me!).order("work_date", { ascending: false }).limit(31),
      ),
  });

export const useSummary = (from: string, to: string, enabled: boolean) =>
  useQuery({
    queryKey: ["attendance", "summary", from, to],
    enabled,
    queryFn: async () => unwrap<SummaryRow[]>(await hr().rpc("attendance_summary", { p_from: from, p_to: to })),
  });

export const useHistory = (from: string, to: string, employeeId: string, enabled: boolean) =>
  useQuery({
    queryKey: ["attendance", "history", from, to, employeeId],
    enabled: enabled && Boolean(employeeId),
    queryFn: async () =>
      unwrap<AttendanceRow[]>(
        await hr()
          .from("v_attendance")
          .select("*")
          .eq("employee_id", employeeId)
          .gte("work_date", from)
          .lte("work_date", to)
          .order("work_date", { ascending: false }),
      ),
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
