import { Pencil, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import {
  branchKinds,
  locationKindLabel,
  useAddLocation,
  useBranches,
  useLocations,
  useUpdateLocation,
  useVendorsWithoutLocation,
  type LocationKind,
  type LocationRow,
} from "../../lib/setup";
import { Button, Field, Input, Select } from "../form";
import { Badge, Empty, ErrorNote, Spinner } from "../ui";

const PERM = "inventory.location.manage";

export default function LocationsTab() {
  const { canFor } = useAuth();
  const q = useLocations();
  const update = useUpdateLocation();
  const [editing, setEditing] = useState<LocationRow | "new" | null>(null);

  if (q.isPending) return <div className="flex justify-center py-8"><Spinner /></div>;
  if (q.error) return <ErrorNote error={q.error} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm text-stone-600">
          Every place stock can be: warehouse, cooking area, branch stores, kiosks, and each vendor. Stock counts and
          transfers are recorded against these. Close a location instead of deleting it, so its history stays.
        </p>
        {editing === null && (
          <Button variant="primary" onClick={() => { update.reset(); setEditing("new"); }}>
            <Plus className="size-4" /> Add location
          </Button>
        )}
      </div>

      {editing === "new" && <AddLocationForm onClose={() => setEditing(null)} />}
      {editing !== null && editing !== "new" && <RenameForm loc={editing} onClose={() => setEditing(null)} />}

      {q.data.length === 0 ? (
        <Empty>No stock locations yet.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs font-medium text-stone-500">
              <tr>
                <th className="px-4 py-2.5">Location</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Branch</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {q.data.map((l) => (
                <tr key={l.id} className={l.is_active ? "" : "text-stone-500"}>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{l.name}</div>
                    <div className="num text-xs text-stone-500">
                      {l.ref_no}
                      {l.vendor_name && ` · held by ${l.vendor_name}`}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">{locationKindLabel[l.kind]}</td>
                  <td className="px-4 py-2.5">{l.branch_name}</td>
                  <td className="px-4 py-2.5">
                    <Badge tone={l.is_active ? "green" : "stone"}>{l.is_active ? "Open" : "Closed"}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {canFor(PERM, l.branch_id) && (
                      <>
                        <Button variant="ghost" className="text-xs" onClick={() => { update.reset(); setEditing(l); }} aria-label={`Rename ${l.name}`}>
                          <Pencil className="size-3.5" /> Rename
                        </Button>
                        <Button
                          variant="ghost"
                          className="text-xs"
                          busy={update.isPending && update.variables?.id === l.id}
                          onClick={() => update.mutate({ id: l.id, is_active: !l.is_active })}
                        >
                          {l.is_active ? "Close" : "Reopen"}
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
      {update.error && editing === null && <ErrorNote error={update.error} />}
    </div>
  );
}

function AddLocationForm({ onClose }: { onClose: () => void }) {
  const { canGlobally, branchesFor } = useAuth();
  const add = useAddLocation();
  const branches = useBranches();
  const vendors = useVendorsWithoutLocation();
  const allowed = branchesFor(PERM);
  const central = canGlobally(PERM);
  const [f, setF] = useState({ kind: (central ? "warehouse" : "branch_store") as LocationKind, branchId: "", employeeId: "", name: "" });

  const needsBranch = branchKinds.includes(f.kind);
  const kinds = (Object.keys(locationKindLabel) as LocationKind[]).filter((k) => k !== "transit" && (central || branchKinds.includes(k)));
  const branchOptions = (branches.data ?? []).filter((b) => b.is_active && (allowed === "all" || allowed.includes(b.id)));
  const vendorOptions = (vendors.data ?? []).filter((v) => v.branch_id === f.branchId);

  function pickVendor(id: string) {
    const v = vendorOptions.find((x) => x.id === id);
    setF((x) => ({ ...x, employeeId: id, name: v ? `${v.full_name} (vendor)` : x.name }));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await add.mutateAsync({
      name: f.name.trim(),
      kind: f.kind,
      branch_id: f.branchId || null,
      employee_id: f.kind === "vendor" ? f.employeeId : null,
    });
    onClose();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-4">
      <h3 className="text-sm font-semibold">New stock location</h3>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Type" required hint="Can't be changed later.">
          <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as LocationKind, employeeId: "" })}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {locationKindLabel[k]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Branch" required={needsBranch} hint="Can't be changed later.">
          <Select required={needsBranch} value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value, employeeId: "" })}>
            {needsBranch || !central ? <option value="">Choose a branch</option> : <option value="">Central (no branch)</option>}
            {branchOptions.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        {f.kind === "vendor" && (
          <Field
            label="Vendor"
            required
            hint={f.branchId && vendorOptions.length === 0 ? "No vendor in this branch is without a location." : "Active staff with the Vendor role."}
          >
            <Select required value={f.employeeId} onChange={(e) => pickVendor(e.target.value)}>
              <option value="">Choose a vendor</option>
              {vendorOptions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.full_name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Name" required>
          <Input required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Valencia terminal kiosk" />
        </Field>
      </div>
      {add.error && <ErrorNote error={add.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={add.isPending}>
          Add location
        </Button>
      </div>
    </form>
  );
}

function RenameForm({ loc, onClose }: { loc: LocationRow; onClose: () => void }) {
  const update = useUpdateLocation();
  const [name, setName] = useState(loc.name);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await update.mutateAsync({ id: loc.id, name: name.trim() });
    onClose();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-4">
      <h3 className="text-sm font-semibold">Rename {loc.name}</h3>
      <Field label="Name" required hint="Type, branch and vendor stay as they are.">
        <Input required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      {update.error && <ErrorNote error={update.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={update.isPending}>
          Save name
        </Button>
      </div>
    </form>
  );
}
