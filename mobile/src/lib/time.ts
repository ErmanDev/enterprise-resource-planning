// Manila is UTC+8 all year (no daylight saving), so a fixed offset is exact
// and avoids relying on the phone's Intl time-zone support.
const MANILA_MS = 8 * 3_600_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const inManila = (d: Date) => new Date(d.getTime() + MANILA_MS);

/** Today's date in Manila as YYYY-MM-DD. */
export const todayManila = (now = new Date()) => inManila(now).toISOString().slice(0, 10);

/** The last `n` days in Manila, today first, as YYYY-MM-DD. */
export const lastDays = (n: number, now = new Date()) => Array.from({ length: n }, (_, i) => todayManila(new Date(now.getTime() - i * 86_400_000)));

/** "8:05 PM" in Manila time. */
export function clockTime(iso: string | null): string {
  if (!iso) return "—";
  const d = inManila(new Date(iso));
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** "Dec 4" for a YYYY-MM-DD date. */
export const shortDate = (ymd: string) => `${MONTHS[Number(ymd.slice(5, 7)) - 1]} ${Number(ymd.slice(8, 10))}`;
