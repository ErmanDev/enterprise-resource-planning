import { useState, type FormEvent } from "react";
import { attendanceLabel, inputTime, manilaInstant, useRecordAttendance, type AttendanceStatus } from "../../lib/attendance";
import { todayIso } from "../../lib/format";
import { Button, Input, Select } from "../form";
import { ErrorNote } from "../ui";

const WORKED: AttendanceStatus[] = ["present", "late", "half_day"];

/** Manager: record or correct one person's day. A note is required. */
export default function RecordForm({
  employeeId,
  employeeName,
  date: initialDate,
  current,
  onDone,
}: {
  employeeId: string;
  employeeName: string;
  date?: string;
  current?: { status: AttendanceStatus; time_in: string | null; time_out: string | null };
  onDone: () => void;
}) {
  const record = useRecordAttendance();
  const [date, setDate] = useState(initialDate ?? todayIso());
  const [status, setStatus] = useState<AttendanceStatus>(current?.status ?? "absent");
  const [tin, setTin] = useState(inputTime(current?.time_in ?? null));
  const [tout, setTout] = useState(inputTime(current?.time_out ?? null));
  const [note, setNote] = useState("");
  const worked = WORKED.includes(status);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await record.mutateAsync({
      employeeId,
      date,
      status,
      timeIn: worked ? manilaInstant(date, tin) : null,
      timeOut: worked ? manilaInstant(date, tout) : null,
      note,
    });
    onDone();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3">
      <p className="text-sm font-medium">Record attendance for {employeeName}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" aria-label="Date" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className="w-auto!" />
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as AttendanceStatus)} className="w-auto!">
          {(Object.keys(attendanceLabel) as (AttendanceStatus | "not_in")[])
            .filter((k): k is AttendanceStatus => k !== "not_in")
            .map((k) => (
              <option key={k} value={k}>
                {attendanceLabel[k]}
              </option>
            ))}
        </Select>
        {worked && (
          <>
            <Input type="time" aria-label="Time in" value={tin} onChange={(e) => setTin(e.target.value)} className="w-auto!" />
            <span className="text-xs text-stone-500">to</span>
            <Input type="time" aria-label="Time out" value={tout} onChange={(e) => setTout(e.target.value)} className="w-auto!" />
          </>
        )}
      </div>
      <Input required aria-label="Reason" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (required), e.g. sick leave, called at 7 AM" />
      {record.error && <ErrorNote error={record.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" className="py-1.5 text-xs" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" className="py-1.5 text-xs" busy={record.isPending}>
          Save
        </Button>
      </div>
    </form>
  );
}
