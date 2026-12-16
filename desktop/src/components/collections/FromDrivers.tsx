import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import { useDriverCollections, useTurnOver, type DriverCollectionRow } from "../../lib/collections";
import { formatDate, formatPeso } from "../../lib/format";
import { blankToNull, Button, Input } from "../form";
import { Pager } from "../Pager";
import { Badge, ErrorNote, QueryState } from "../ui";
import { PAGE_SIZE } from "../../lib/paging";

/** Money drivers picked up on their rounds. It only counts as collected once finance has it in hand. */
export function FromDrivers() {
  const [page, setPage] = useState(0);
  const list = useDriverCollections(page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No money picked up by drivers yet.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Picked up from</th>
                  <th className="px-3 py-2">Driver</th>
                  <th className="px-3 py-2 text-right">Picked up</th>
                  <th className="px-3 py-2">Handed over</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <DriverLine key={r.id} row={r} />
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

function DriverLine({ row: r }: { row: DriverCollectionRow }) {
  const { canFor } = useAuth();
  const turn = useTurnOver();
  const [open, setOpen] = useState(false);
  const [cash, setCash] = useState("");
  const [gcash, setGcash] = useState("");
  const [note, setNote] = useState("");
  const less = Number(cash || 0) + Number(gcash || 0) < Number(r.collected) - 0.005;

  function start() {
    turn.reset();
    setCash(String(Number(r.cash)));
    setGcash(String(Number(r.gcash)));
    setNote("");
    setOpen(true);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await turn.mutateAsync({ id: r.id, cash: Number(cash || 0), gcash: Number(gcash || 0), note: blankToNull(note) });
    setOpen(false);
  }

  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        {r.location_name}
        <span className="block text-xs text-stone-500">
          {formatDate(r.collected_on)} · {r.ref_no}
          {r.report_ref && ` · for ${r.report_ref}`}
        </span>
      </td>
      <td className="px-3 py-2">
        {r.driver_name}
        {r.note && <span className="block text-xs text-stone-500">{r.note}</span>}
      </td>
      <td className="num px-3 py-2 text-right font-medium">
        {formatPeso(Number(r.collected))}
        <span className="block text-xs font-normal text-stone-500">
          cash {formatPeso(Number(r.cash))} · GCash {formatPeso(Number(r.gcash))}
        </span>
      </td>
      <td className="px-3 py-2">
        {open ? (
          <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label={`Turn over ${r.ref_no}`} className="flex flex-wrap items-center gap-2">
            <Input aria-label="Cash handed over" type="number" min={0} step="0.01" placeholder="Cash" className="w-28!" value={cash} onChange={(e) => setCash(e.target.value)} />
            <Input aria-label="GCash handed over" type="number" min={0} step="0.01" placeholder="GCash" className="w-28!" value={gcash} onChange={(e) => setGcash(e.target.value)} />
            <Input
              aria-label="Note"
              required={less}
              placeholder={less ? "Why less (required)" : "Note (optional)"}
              className="w-48!"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button type="submit" variant="primary" busy={turn.isPending}>
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            {turn.error && <ErrorNote error={turn.error} />}
          </form>
        ) : r.turned_over_at ? (
          <>
            <span className="num">{formatPeso(Number(r.turned_cash) + Number(r.turned_gcash))}</span>{" "}
            {r.voided_at && <Badge tone="red">Payment voided</Badge>} {Number(r.driver_short) > 0.005 ? <Badge tone="red">{formatPeso(Number(r.driver_short))} short</Badge> : <Badge tone="green">All in</Badge>}
            <span className="block text-xs text-stone-500">
              {formatDate(r.turned_over_at.slice(0, 10))} · {r.turned_over_by}
              {r.turnover_note && ` · ${r.turnover_note}`}
              {r.void_reason && ` · voided: ${r.void_reason}`}
            </span>
          </>
        ) : (
          <Badge tone="amber">With the driver</Badge>
        )}
      </td>
      <td className="px-4 py-2 text-right">
        {!open && !r.turned_over_at && canFor("remittance.record", r.branch_id) && (
          <Button variant="ghost" aria-label={`Turn over ${r.ref_no}`} onClick={start}>
            Turn over
          </Button>
        )}
      </td>
    </tr>
  );
}
