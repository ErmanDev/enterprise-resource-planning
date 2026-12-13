import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import { formatInt } from "../../lib/format";
import { useAllocate } from "../../lib/logistics";
import { useProducts } from "../../lib/products";
import { useLocations } from "../../lib/setup";
import { useOnHand } from "../../lib/stock";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { ErrorNote } from "../ui";

/** Stock for one vendor or kiosk. It leaves the source now and joins the vendor's stock once they confirm it on the phone. */
export function AllocateForm({ toId, onDone }: { toId?: string | null; onDone: (msg: string | null) => void }) {
  const { canFor } = useAuth();
  const open = (useLocations().data ?? []).filter((l) => l.is_active);
  const outlets = open.filter((l) => (l.kind === "vendor" || l.kind === "kiosk") && (canFor("vendor.allocate", l.branch_id) || canFor("logistics.dispatch", l.branch_id)));
  const [picked, setPicked] = useState(toId ?? "");
  const outlet = outlets.find((l) => l.id === picked);
  const sources = open.filter(
    (l) => ["branch_store", "warehouse", "cooking", "production"].includes(l.kind) && (canFor("logistics.dispatch", l.branch_id) || (outlet && canFor("vendor.allocate", outlet.branch_id))),
  );
  const [fromId, setFromId] = useState("");
  const from = sources.some((l) => l.id === fromId) ? fromId : (sources.find((l) => l.kind === "branch_store" && l.branch_id === outlet?.branch_id)?.id ?? sources[0]?.id ?? "");
  const products = (useProducts().data ?? []).filter((p) => p.is_active);
  const atSource = new Map((useOnHand(from).data ?? []).map((r) => [r.product_id, r.qty]));
  const atVendor = new Map((useOnHand(picked).data ?? []).map((r) => [r.product_id, r.qty]));
  const [qty, setQty] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const allocate = useAllocate();
  const lines = products.map((p) => ({ product_id: p.id, qty: Number(qty[p.id] || 0) })).filter((l) => l.qty > 0);
  const nameOf = (l: (typeof outlets)[number]) => (l.kind === "vendor" ? (l.vendor_name ?? l.name) : l.name);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const d = await allocate.mutateAsync({ fromId: from, toId: picked, lines, note: blankToNull(note) });
    const what = `${formatInt(lines.reduce((s, l) => s + l.qty, 0))} items for ${outlet ? nameOf(outlet) : ""}`;
    onDone(d ? `${d.ref_no}: ${what}. It joins their stock when they confirm it.` : `${what}: saved on this computer, sent when you're back online.`);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} aria-label="Allocate stock" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Allocate stock to a vendor or kiosk</h2>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Vendor or kiosk" required>
          <Select required autoFocus value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Choose one</option>
            {outlets.map((l) => (
              <option key={l.id} value={l.id}>
                {nameOf(l)} ({l.branch_name})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Take the stock from" required>
          <Select required disabled={!picked} value={from} onChange={(e) => setFromId(e.target.value)}>
            {sources.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note">
          <Input placeholder="e.g. Evening stock" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {outlet && (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-stone-500">
            <tr className="border-b border-stone-200">
              <th className="py-2">Product</th>
              <th className="px-3 py-2 text-right">On hand at the source</th>
              <th className="px-3 py-2 text-right">{nameOf(outlet)} has now</th>
              <th className="py-2 pl-3">Allocate</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {products.map((p) => {
              const have = atSource.get(p.id) ?? 0;
              return (
                <tr key={p.id}>
                  <td className="py-1.5">{p.name}</td>
                  <td className={`num px-3 py-1.5 text-right ${Number(qty[p.id] || 0) > have ? "font-medium text-red-700" : ""}`}>{formatInt(have)}</td>
                  <td className="num px-3 py-1.5 text-right">{formatInt(atVendor.get(p.id) ?? 0)}</td>
                  <td className="py-1.5 pl-3">
                    <Input aria-label={`Allocate, ${p.name}`} type="number" min={0} step={1} className="w-28!" value={qty[p.id] ?? ""} onChange={(e) => setQty({ ...qty, [p.id]: e.target.value })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="text-xs text-stone-500">The stock leaves the source now. It is added to the vendor's stock when they confirm it on their phone (or the branch manager does it for them).</p>
      {allocate.error && <ErrorNote error={allocate.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!lines.length || !picked || !from} busy={allocate.isPending}>
          Allocate
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}
