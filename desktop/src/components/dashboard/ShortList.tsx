import { useState, type ReactNode } from "react";
import { Button } from "../form";

const SHOWN = 6;

/** A card's list: the first few rows, and the rest on request, so one long list doesn't stretch the cards beside it. */
export default function ShortList<T>({ rows, children }: { rows: T[]; children: (row: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="-my-2 divide-y divide-stone-100">{(all ? rows : rows.slice(0, SHOWN)).map(children)}</ul>
      {rows.length > SHOWN && (
        <Button variant="ghost" aria-expanded={all} className="mt-3 -mb-1 w-full py-1.5! text-xs text-brand-700!" onClick={() => setAll(!all)}>
          {all ? "Show less" : `Show ${rows.length - SHOWN} more`}
        </Button>
      )}
    </>
  );
}
