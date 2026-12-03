import { Building2, Pencil, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useOptions } from "../../lib/employees";
import { useBranches, useSaveBranch, useSetBranchActive, type BranchRow } from "../../lib/setup";
import { blankToNull, Button, Field, Input } from "../form";
import { Badge, Empty, ErrorNote, Spinner } from "../ui";

export default function BranchesTab() {
  const q = useBranches();
  const [editing, setEditing] = useState<BranchRow | "new" | null>(null);
  const setActive = useSetBranchActive();
  const [confirming, setConfirming] = useState<string | null>(null);

  if (q.isPending) return <div className="flex justify-center py-8"><Spinner /></div>;
  if (q.error) return <ErrorNote error={q.error} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm text-stone-600">
          Branches are never deleted, so their history stays intact. Deactivate a branch that closes.
        </p>
        {editing === null && (
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Plus className="size-4" /> Add branch
          </Button>
        )}
      </div>

      {editing !== null && <BranchForm branch={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}

      {q.data.length === 0 ? (
        <Empty>No branches yet.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs font-medium text-stone-500">
              <tr>
                <th className="px-4 py-2.5">Branch</th>
                <th className="px-4 py-2.5">Location</th>
                <th className="px-4 py-2.5">Shift</th>
                <th className="px-4 py-2.5 text-right">Active staff</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {q.data.map((b) => (
                <tr key={b.id} className={b.is_active ? "" : "text-stone-500"}>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2 font-medium">
                      <Building2 className="size-4 text-stone-500" /> {b.name}
                    </div>
                    <div className="num text-xs text-stone-500">{b.ref_no}</div>
                  </td>
                  <td className="px-4 py-2.5 text-stone-600">
                    {[b.address, b.town, b.province].filter(Boolean).join(", ") || "—"}
                  </td>
                  <td className="num px-4 py-2.5 text-xs text-stone-600">
                    {b.shift_start ? `${b.shift_start.slice(0, 5)} (+${b.grace_minutes} min)` : "—"}
                  </td>
                  <td className="num px-4 py-2.5 text-right">
                    <Link to={`/employees?branch=${b.id}`} className="hover:underline">
                      {b.active_staff}
                    </Link>
                    {b.pending_staff > 0 && <span className="text-xs text-brand-700"> +{b.pending_staff} pending</span>}
                  </td>
                  <td className="px-4 py-2.5">
                    <Badge tone={b.is_active ? "green" : "stone"}>{b.is_active ? "Active" : "Inactive"}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {confirming === b.id ? (
                      <span className="inline-flex items-center gap-2">
                        <span className="text-xs text-red-700">
                          {b.active_staff} staff still assigned. Deactivate anyway?
                        </span>
                        <Button
                          variant="danger"
                          className="py-1 text-xs"
                          busy={setActive.isPending}
                          onClick={() => setActive.mutate({ id: b.id, active: false }, { onSuccess: () => setConfirming(null) })}
                        >
                          Deactivate
                        </Button>
                        <Button variant="ghost" className="py-1 text-xs" onClick={() => setConfirming(null)}>
                          Cancel
                        </Button>
                      </span>
                    ) : (
                      <>
                        <Button variant="ghost" className="text-xs" onClick={() => setEditing(b)} aria-label={`Edit ${b.name}`}>
                          <Pencil className="size-3.5" /> Edit
                        </Button>
                        <Button
                          variant="ghost"
                          className="text-xs"
                          busy={setActive.isPending && setActive.variables?.id === b.id}
                          onClick={() =>
                            b.is_active && b.active_staff > 0
                              ? setConfirming(b.id)
                              : setActive.mutate({ id: b.id, active: !b.is_active })
                          }
                        >
                          {b.is_active ? "Deactivate" : "Reactivate"}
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
      {setActive.error && <ErrorNote error={setActive.error} />}
    </div>
  );
}

function BranchForm({ branch, onClose }: { branch: BranchRow | null; onClose: () => void }) {
  const options = useOptions();
  const save = useSaveBranch();
  const [f, setF] = useState({
    name: branch?.name ?? "",
    town: branch?.town ?? "",
    province: branch?.province ?? "Bukidnon",
    address: branch?.address ?? "",
    shift_start: branch?.shift_start?.slice(0, 5) ?? "",
    grace_minutes: String(branch?.grace_minutes ?? 15),
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await save.mutateAsync({
      id: branch?.id,
      businessUnitId: branch?.business_unit_id ?? options.data?.businessUnits[0]?.id ?? "",
      values: {
        name: f.name.trim(),
        town: blankToNull(f.town),
        province: blankToNull(f.province),
        address: blankToNull(f.address),
        shift_start: blankToNull(f.shift_start),
        grace_minutes: Math.max(0, Math.min(240, Number(f.grace_minutes) || 0)),
      },
    });
    onClose();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-4">
      <h3 className="text-sm font-semibold">{branch ? `Edit ${branch.name}` : "New branch"}</h3>
      <div className="grid gap-3 md:grid-cols-4">
        <Field label="Branch name" required>
          <Input required autoFocus value={f.name} onChange={set("name")} placeholder="e.g. Maramag" />
        </Field>
        <Field label="Town / city">
          <Input value={f.town} onChange={set("town")} />
        </Field>
        <Field label="Province">
          <Input value={f.province} onChange={set("province")} />
        </Field>
        <Field label="Address">
          <Input value={f.address} onChange={set("address")} placeholder="Street, barangay" />
        </Field>
        <Field label="Shift starts" hint="Leave blank to not track lateness">
          <Input type="time" value={f.shift_start} onChange={set("shift_start")} />
        </Field>
        <Field label="Grace period (minutes)" hint="Clock-ins after this count as late">
          <Input type="number" min={0} max={240} value={f.grace_minutes} onChange={set("grace_minutes")} />
        </Field>
      </div>
      {save.error && <ErrorNote error={save.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={save.isPending}>
          {branch ? "Save changes" : "Add branch"}
        </Button>
      </div>
    </form>
  );
}
