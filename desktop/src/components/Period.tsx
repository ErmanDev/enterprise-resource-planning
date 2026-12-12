import { useState, type ReactNode } from "react";
import { formatDate, monthRange, todayIso } from "../lib/format";
import { Input, Select } from "./form";

export interface Period {
  mode: "day" | "month";
  from: string;
  to: string;
  /** "Dec 12, 2026" or "December 2026". */
  label: string;
  /** For export file names: "2026-12-12" or "2026-12". */
  stamp: string;
}

export const monthName = (month: string) => new Intl.DateTimeFormat("en-PH", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

/** The month before a "YYYY-MM" month. */
export function monthBefore(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

/** A day or a whole month, with its picker. `onChange` runs when it changes (e.g. back to page 1). */
export function usePeriod(start: "day" | "month", onChange?: () => void): { period: Period; picker: ReactNode } {
  const [mode, setMode] = useState(start);
  const [day, setDay] = useState(todayIso());
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const period: Period = mode === "day" ? { mode, from: day, to: day, label: formatDate(day), stamp: day } : { mode, ...monthRange(month), label: monthName(month), stamp: month };
  const picker = (
    <span className="flex items-center gap-2">
      <Select
        aria-label="Period"
        className="w-auto!"
        value={mode}
        onChange={(e) => {
          setMode(e.target.value as "day" | "month");
          onChange?.();
        }}
      >
        <option value="day">Day</option>
        <option value="month">Month</option>
      </Select>
      <Input
        key={mode}
        aria-label={mode === "day" ? "Day" : "Month"}
        type={mode === "day" ? "date" : "month"}
        max={mode === "day" ? todayIso() : todayIso().slice(0, 7)}
        className="w-auto!"
        value={mode === "day" ? day : month}
        onChange={(e) => {
          if (!e.target.value) return;
          (mode === "day" ? setDay : setMonth)(e.target.value);
          onChange?.();
        }}
      />
    </span>
  );
  return { period, picker };
}
