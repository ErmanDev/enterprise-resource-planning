import { Pencil, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useOptions } from "../../lib/employees";
import { useDepartments, useSaveDepartment, useSetDepartmentActive, type DepartmentRow } from "../../lib/setup";
import { Button, Field, Input } from "../form";
import { Badge, Empty, ErrorNote, Spinner } from "../ui";

export default function DepartmentsTab() {
  const q = useDepartments();
  const setActive = useSetDepartmentActive();
  const [editing, setEditing] = useState<DepartmentRow | "new" | null>(null);

  if (q.isPending) return <div className="flex justify-center py-8"><Spinner /></div>;
  if (q.error) return <ErrorNote error={q.error} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm text-stone-600">Departments group employees for reports and supervision.</p>
        {editing === null && (
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Plus className="size-4" /> Add department
          </Button>
        )}
      </div>

      {editing !== null && <DepartmentForm dept={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}

      {q.data.length === 0 ? (
        <Empty>No departments yet.</Empty>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs font-medium text-stone-500">
              <tr>
                <th className="px-4 py-2.5">Department</th>
                <th className="px-4 py-2.5">Code</th>
                <th className="px-4 py-2.5 text-right">Active staff</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {q.data.map((d) => (
                <tr key={d.id} className={d.is_active ? "" : "text-stone-500"}>
                  <td className="px-4 py-2.5 font-medium">{d.name}</td>
                  <td className="num px-4 py-2.5 text-xs text-stone-500">{d.code}</td>
                  <td className="num px-4 py-2.5 text-right">{d.active_staff}</td>
                  <td className="px-4 py-2.5">
                    <Badge tone={d.is_active ? "green" : "stone"}>{d.is_active ? "Active" : "Inactive"}</Badge>
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <Button variant="ghost" className="text-xs" onClick={() => setEditing(d)} aria-label={`Edit ${d.name}`}>
                      <Pencil className="size-3.5" /> Edit
                    </Button>
                    <Button
                      variant="ghost"
                      className="text-xs"
                      busy={setActive.isPending && setActive.variables?.id === d.id}
                      onClick={() => setActive.mutate({ id: d.id, active: !d.is_active })}
                    >
                      {d.is_active ? "Deactivate" : "Reactivate"}
                    </Button>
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

function DepartmentForm({ dept, onClose }: { dept: DepartmentRow | null; onClose: () => void }) {
  const options = useOptions();
  const save = useSaveDepartment();
  const [name, setName] = useState(dept?.name ?? "");
  const [code, setCode] = useState(dept?.code ?? "");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await save.mutateAsync({
      id: dept?.id,
      businessUnitId: dept?.business_unit_id ?? options.data?.businessUnits[0]?.id ?? "",
      code: code.trim().toUpperCase(),
      name: name.trim(),
    });
    onClose();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-4">
      <h3 className="text-sm font-semibold">{dept ? `Edit ${dept.name}` : "New department"}</h3>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Department name" required>
          <Input required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Quality Control" />
        </Field>
        <Field label="Short code" required hint={dept ? "Codes can't change once used" : "2–6 letters, e.g. QC"}>
          <Input
            required
            disabled={Boolean(dept)}
            pattern="[A-Za-z]{2,6}"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
        </Field>
      </div>
      {save.error && <ErrorNote error={save.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={save.isPending}>
          {dept ? "Save changes" : "Add department"}
        </Button>
      </div>
    </form>
  );
}
