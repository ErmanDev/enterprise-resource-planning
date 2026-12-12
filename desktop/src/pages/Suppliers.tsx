import { Pencil, Plus, Truck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Textarea } from "../components/form";
import { Deliveries } from "../components/suppliers/Deliveries";
import { SupplierPerformance } from "../components/suppliers/Performance";
import { Prices } from "../components/suppliers/Prices";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useSaveSupplier, useSetSupplierActive, useSuppliers, type SupplierInput, type SupplierRow } from "../lib/suppliers";

export default function Suppliers() {
  const { canGlobally } = useAuth();
  const canManage = canGlobally("supplier.manage");
  const q = useSuppliers();
  const setActive = useSetSupplierActive();
  const [editing, setEditing] = useState<SupplierRow | "new" | null>(null);
  // What the eggs cost is the CEO's business only.
  const tabs = allTabs.filter((t) => t.key !== "prices" || canGlobally("costing.view") || canGlobally("procurement.price"));
  const [tab, setTab] = useTab(tabs);
  const suppliers = q.data ?? [];

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Truck className="size-6 text-stone-500" /> Suppliers
          </h1>
          <p className="text-sm text-stone-500">Where the eggs come from: deliveries, broken eggs and how each supplier is doing.</p>
        </div>
        {tab === "list" && canManage && editing === null && (
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Plus className="size-4" /> Add supplier
          </Button>
        )}
      </header>

      <Tabs tabs={tabs} tab={tab} onTab={setTab} />
      {tab === "deliveries" && <Deliveries suppliers={suppliers} />}
      {tab === "prices" && <Prices suppliers={suppliers} />}
      {tab === "performance" && <SupplierPerformance suppliers={suppliers} />}

      {tab === "list" && editing !== null && (
        <SupplierForm key={editing === "new" ? "new" : editing.id} supplier={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}

      {tab === "list" && (
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No suppliers yet.">
        {(rows) => (
          <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
            <table className="w-full min-w-[880px] text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs text-stone-500">
                <tr>
                  <th className="px-4 py-2.5">Supplier</th>
                  <th className="px-3 py-2.5">Contact</th>
                  <th className="px-3 py-2.5">Location</th>
                  <th className="px-3 py-2.5">Eggs</th>
                  <th className="px-3 py-2.5">Deliveries</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((s) => (
                  <tr key={s.id} className={`align-top ${s.is_active ? "" : "text-stone-500"}`}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{s.name}</div>
                      <div className="num text-xs text-stone-500">{s.ref_no}</div>
                      {!s.is_active && <Badge>Inactive</Badge>}
                    </td>
                    <td className="px-3 py-2.5">
                      {s.contact_person}
                      {s.mobile && <div className="num text-xs text-stone-500">{s.mobile}</div>}
                    </td>
                    <td className="px-3 py-2.5">{[s.town, s.province].filter(Boolean).join(", ")}</td>
                    <td className="px-3 py-2.5">{s.egg_source}</td>
                    <td className="px-3 py-2.5">
                      {s.delivery_schedule}
                      {s.notes && <div className="text-xs text-stone-500">{s.notes}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {canManage && (
                        <>
                          <Button variant="ghost" className="text-xs" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>
                            <Pencil className="size-3.5" /> Edit
                          </Button>
                          <Button
                            variant="ghost"
                            className="text-xs"
                            busy={setActive.isPending && setActive.variables?.id === s.id}
                            onClick={() => setActive.mutate({ id: s.id, active: !s.is_active })}
                          >
                            {s.is_active ? "Deactivate" : "Reactivate"}
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
      )}
      {setActive.error && <ErrorNote error={setActive.error} />}
    </div>
  );
}

const allTabs = [
  { key: "list", label: "Suppliers" },
  { key: "deliveries", label: "Deliveries" },
  { key: "prices", label: "Prices" },
  { key: "performance", label: "Performance" },
];

const fields: { key: keyof SupplierInput; label: string; hint?: string; placeholder?: string }[] = [
  { key: "name", label: "Supplier name", placeholder: "e.g. Dalisay Duck Farm" },
  { key: "contact_person", label: "Contact person" },
  { key: "mobile", label: "Mobile", placeholder: "09171234567" },
  { key: "town", label: "Town" },
  { key: "province", label: "Province" },
  { key: "address", label: "Address" },
  { key: "egg_source", label: "Egg source", hint: "Own farm, pooled raisers, trader…" },
  { key: "delivery_schedule", label: "Delivery schedule", placeholder: "e.g. Mon, Wed, Fri mornings" },
];

function SupplierForm({ supplier, onClose }: { supplier: SupplierRow | null; onClose: () => void }) {
  const save = useSaveSupplier();
  const [f, setF] = useState<Record<keyof SupplierInput, string>>(() => {
    const blank = { name: "", contact_person: "", mobile: "", town: "", province: "", address: "", egg_source: "", delivery_schedule: "", notes: "" };
    return supplier ? Object.fromEntries(Object.keys(blank).map((k) => [k, supplier[k as keyof SupplierInput] ?? ""])) as typeof blank : blank;
  });
  const set = (k: keyof SupplierInput) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const values = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, blankToNull(v)])) as unknown as SupplierInput;
    values.mobile = values.mobile?.replace(/[\s-]/g, "") ?? null;
    await save.mutateAsync({ id: supplier?.id, values });
    onClose();
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e).catch(() => undefined)}
      className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-sm"
    >
      <h2 className="text-lg font-semibold">{supplier ? `Edit ${supplier.name}` : "Add a supplier"}</h2>
      <div className="grid gap-3 md:grid-cols-3">
        {fields.map((x) => (
          <Field key={x.key} label={x.label} required={x.key === "name"} hint={x.hint}>
            <Input
              required={x.key === "name"}
              autoFocus={x.key === "name"}
              inputMode={x.key === "mobile" ? "tel" : undefined}
              value={f[x.key]}
              onChange={set(x.key)}
              placeholder={x.placeholder}
            />
          </Field>
        ))}
      </div>
      <Field label="Notes">
        <Textarea rows={2} value={f.notes} onChange={set("notes")} />
      </Field>
      {save.error && <ErrorNote error={save.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={save.isPending}>
          {supplier ? "Save changes" : "Add supplier"}
        </Button>
      </div>
    </form>
  );
}
