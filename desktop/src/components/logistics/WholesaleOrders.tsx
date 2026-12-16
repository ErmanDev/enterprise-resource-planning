import { useState, type FormEvent } from "react";
import { formatDate, formatInt } from "../../lib/format";
import { useOrdersToDispatch, useReleaseOrder, type WaitingOrder } from "../../lib/logistics";
import { blankToNull, Button, Input } from "../form";
import { Pager } from "../Pager";
import { ErrorNote, QueryState } from "../ui";
import { PAGE_SIZE } from "../../lib/paging";

/** Wholesale orders waiting to go out. Releasing one takes the stock off and marks the order delivered. */
export function WholesaleOrders() {
  const [page, setPage] = useState(0);
  const [saved, setSaved] = useState<string | null>(null);
  const q = useOrdersToDispatch(page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <p role="status" className="border-b border-stone-100 px-4 py-2 text-sm text-stone-500">
        {saved ? <span className="text-emerald-700">{saved}</span> : "Orders are taken under Wholesale. Release one when the goods leave."}
      </p>
      <QueryState query={q} isEmpty={(d) => d.rows.length === 0} empty="No wholesale orders are waiting.">
        {({ rows, total }) => (
          <>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Order</th>
                  <th className="px-3 py-2">Customer</th>
                  <th className="px-3 py-2">Goods</th>
                  <th className="px-4 py-2">Hand over to</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((o) => (
                  <OrderRow key={o.id} order={o} onReleased={(m) => setSaved(m)} />
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </>
        )}
      </QueryState>
    </section>
  );
}

function OrderRow({ order: o, onReleased }: { order: WaitingOrder; onReleased: (msg: string) => void }) {
  const release = useReleaseOrder();
  const [recipient, setRecipient] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await release.mutateAsync({ id: o.id, recipient: blankToNull(recipient) });
    onReleased(`${o.ref_no} released to ${o.customer_name}.`);
  }

  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        {o.ref_no}
        <span className="block text-xs text-stone-500">
          For {formatDate(o.deliver_on)} · from {o.from_name}
        </span>
      </td>
      <td className="px-3 py-2">{o.customer_name}</td>
      <td className="px-3 py-2">
        {o.lines.map((l) => (
          <span key={l.product_id} className="block">
            <span className="num font-medium">{formatInt(l.qty)}</span> {l.product_name.toLowerCase()}{" "}
            <span className={`text-xs ${l.on_hand < l.qty ? "text-red-700" : "text-stone-500"}`}>({formatInt(l.on_hand)} on hand)</span>
          </span>
        ))}
      </td>
      <td className="px-4 py-2">
        <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="flex items-center gap-2">
          <Input aria-label={`Who takes ${o.ref_no}`} placeholder="Name (optional)" className="w-44!" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
          <Button type="submit" variant="primary" aria-label={`Release ${o.ref_no}`} busy={release.isPending}>
            Release
          </Button>
        </form>
        {release.error && <ErrorNote error={release.error} />}
      </td>
    </tr>
  );
}
