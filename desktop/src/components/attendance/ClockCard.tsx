import { Clock, LogIn, LogOut } from "lucide-react";
import { useAuth } from "../../lib/auth";
import { attendanceLabel, attendanceTone, clockTime, useClockIn, useClockOut, useMyAttendance } from "../../lib/attendance";
import { todayIso } from "../../lib/format";
import { Button } from "../form";
import { Badge, Card, ErrorNote, Spinner } from "../ui";

/** Clock in / out for the signed-in person. Times come from the server, in Manila time. */
export default function ClockCard() {
  const { profile } = useAuth();
  const mine = useMyAttendance(profile?.employee_id);
  const clockIn = useClockIn();
  const clockOut = useClockOut();

  const rows = mine.data ?? [];
  // An open shift may have started yesterday evening (night shifts run past midnight).
  const open = rows.find((r) => r.time_in && !r.time_out);
  const today = rows.find((r) => r.work_date === todayIso());
  const error = clockIn.error ?? clockOut.error;

  return (
    <Card title="My shift" icon={<Clock className="size-4" />}>
      {mine.isPending ? (
        <Spinner />
      ) : open ? (
        <div className="space-y-3">
          <p className="text-sm">
            Clocked in at <strong className="num">{clockTime(open.time_in)}</strong>{" "}
            <Badge tone={attendanceTone[open.status]}>{attendanceLabel[open.status]}</Badge>
          </p>
          <Button variant="primary" busy={clockOut.isPending} onClick={() => clockOut.mutate(null)} className="w-full">
            <LogOut className="size-4" /> Clock out
          </Button>
        </div>
      ) : today ? (
        <p className="text-sm">
          Today: <Badge tone={attendanceTone[today.status]}>{attendanceLabel[today.status]}</Badge>
          {today.time_in && (
            <span className="num text-stone-600">
              {" "}
              {clockTime(today.time_in)} – {clockTime(today.time_out)}
            </span>
          )}
          {today.source === "manager" && <span className="block text-xs text-stone-500">Recorded by {today.recorded_by_name}</span>}
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-stone-600">You haven't clocked in today.</p>
          <Button variant="primary" busy={clockIn.isPending} onClick={() => clockIn.mutate(null)} className="w-full">
            <LogIn className="size-4" /> Clock in
          </Button>
        </div>
      )}
      {error && (
        <div className="mt-2">
          <ErrorNote error={error} />
        </div>
      )}
    </Card>
  );
}
