// Daily report logic with no React Native imports, so node --test can run it.

/** One product of the vendor's day, as core.vendor_day returns it. */
export interface DayRow {
  product_id: string;
  product_name: string;
  unit: string;
  opening: number;
  received: number;
  other_changes: number;
  expected_end: number;
  unit_price: number | null;
}

/** What the vendor types for one product (text, as typed). */
export interface LineInput {
  ending: string;
  damaged: string;
  returned: string;
}

export interface Draft {
  lines: Record<string, LineInput>;
  cash: string;
  gcash: string;
  concerns: string;
}

/** A report waiting on the phone until it reaches the server. */
export interface Outgoing {
  client_id: string;
  location_id: string;
  report_date: string;
  lines: { product_id: string; ending: number; damaged: number; returned: number }[];
  cash: number;
  gcash: number;
  concerns: string | null;
  /** The role it was made in, for people with several. */
  role_id?: string | null;
}

export const emptyDraft = (): Draft => ({ lines: {}, cash: "", gcash: "", concerns: "" });

const n = (s: string | undefined) => (s && s.trim() !== "" ? Number(s) : 0);

/** Sold = what they had − left − damaged − returned. Null until "left" is filled in. */
export function soldOf(row: DayRow, input: LineInput | undefined): number | null {
  if (!input || input.ending.trim() === "") return null;
  return row.expected_end - n(input.ending) - n(input.damaged) - n(input.returned);
}

/** Totals for the form; `ready` once every product has "left" filled in and nothing is over. */
export function totals(rows: DayRow[], draft: Draft) {
  let accounted = 0;
  let ready = true;
  const over: string[] = [];
  for (const r of rows) {
    const sold = soldOf(r, draft.lines[r.product_id]);
    if (sold === null) ready = false;
    else if (sold < 0) over.push(r.product_name);
    else accounted += sold * (r.unit_price ?? 0);
  }
  const declared = n(draft.cash) + n(draft.gcash);
  return { accounted, declared, difference: declared - accounted, over, ready: ready && over.length === 0 };
}

export function toOutgoing(clientId: string, locationId: string, day: string, rows: DayRow[], draft: Draft): Outgoing {
  return {
    client_id: clientId,
    location_id: locationId,
    report_date: day,
    lines: rows.map((r) => {
      const i = draft.lines[r.product_id];
      return { product_id: r.product_id, ending: n(i?.ending), damaged: n(i?.damaged), returned: n(i?.returned) };
    }),
    cash: n(draft.cash),
    gcash: n(draft.gcash),
    concerns: draft.concerns.trim() || null,
  };
}

/**
 * Worth trying again later: no connection (no error code), or the login
 * token couldn't be refreshed offline (PostgREST PGRST3xx). Anything else
 * is the server saying no, and the vendor needs to fix the report.
 */
export const shouldRetry = (err: { code?: string | null }) => !err.code || err.code.startsWith("PGRST3");

/** "₱1,060.00" */
export const peso = (v: number) =>
  `₱${v.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Random id for a report, so a resend is recognised by the server. */
export function newId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}
