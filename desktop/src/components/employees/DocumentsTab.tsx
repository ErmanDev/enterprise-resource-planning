import { FilePlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import { useAddDocument, useDocuments, useSetDocumentActive } from "../../lib/employees";
import { docTypeLabel, formatDate, todayIso } from "../../lib/format";
import type { DocumentRow, DocumentType, EmployeeRow } from "../../lib/types";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { Badge, ErrorNote, QueryState } from "../ui";

function expiryBadge(d: DocumentRow) {
  if (!d.is_active) return <Badge>Archived</Badge>;
  if (!d.expires_on) return <Badge>No expiry</Badge>;
  const days = Math.round((new Date(d.expires_on).getTime() - new Date(todayIso()).getTime()) / 86_400_000);
  if (days < 0) return <Badge tone="red">Expired {-days}d ago</Badge>;
  if (days <= 30) return <Badge tone="amber">{days}d left</Badge>;
  return <Badge tone="green">Valid</Badge>;
}

export default function DocumentsTab({ employee }: { employee: EmployeeRow }) {
  const { can } = useAuth();
  const q = useDocuments(employee.id);
  const setActive = useSetDocumentActive();
  const [adding, setAdding] = useState(false);
  const canManage = can("hr.document.manage");

  return (
    <div className="space-y-4">
      {canManage && !adding && (
        <Button onClick={() => setAdding(true)}>
          <FilePlus className="size-4" /> Add document
        </Button>
      )}
      {adding && <AddDocument employeeId={employee.id} onClose={() => setAdding(false)} />}

      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No documents on file.">
        {(rows) => (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="py-2">Document</th>
                <th className="py-2">Number</th>
                <th className="py-2">Issued</th>
                <th className="py-2">Expires</th>
                <th className="py-2">Status</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((d) => (
                <tr key={d.id} className={d.is_active ? "" : "text-stone-500"}>
                  <td className="py-2.5">
                    <div className="font-medium">{docTypeLabel[d.doc_type]}</div>
                    {d.notes && <div className="text-xs text-stone-500">{d.notes}</div>}
                  </td>
                  <td className="num py-2.5">{d.doc_number ?? "—"}</td>
                  <td className="py-2.5">{d.issued_on ? formatDate(d.issued_on) : "—"}</td>
                  <td className="py-2.5">{d.expires_on ? formatDate(d.expires_on) : "—"}</td>
                  <td className="py-2.5">{expiryBadge(d)}</td>
                  <td className="py-2.5 text-right">
                    {canManage && (
                      <Button
                        variant="ghost"
                        className="text-xs"
                        busy={setActive.isPending && setActive.variables?.id === d.id}
                        onClick={() => setActive.mutate({ id: d.id, is_active: !d.is_active })}
                      >
                        {d.is_active ? "Archive" : "Restore"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
      {setActive.error && <ErrorNote error={setActive.error} />}
      <p className="text-xs text-stone-500">
        Scanned copies can be attached once file storage is set up. Old documents are archived, never deleted.
      </p>
    </div>
  );
}

function AddDocument({ employeeId, onClose }: { employeeId: string; onClose: () => void }) {
  const add = useAddDocument();
  const [f, setF] = useState({ doc_type: "health_certificate" as DocumentType, doc_number: "", issued_on: "", expires_on: "", notes: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await add.mutateAsync({
      employee_id: employeeId,
      doc_type: f.doc_type,
      doc_number: blankToNull(f.doc_number),
      issued_on: blankToNull(f.issued_on),
      expires_on: blankToNull(f.expires_on),
      notes: blankToNull(f.notes),
    });
    onClose();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Type" required>
          <Select value={f.doc_type} onChange={set("doc_type")}>
            {Object.entries(docTypeLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Document number">
          <Input value={f.doc_number} onChange={set("doc_number")} />
        </Field>
        <Field label="Notes">
          <Input value={f.notes} onChange={set("notes")} />
        </Field>
        <Field label="Issued on">
          <Input type="date" value={f.issued_on} onChange={set("issued_on")} />
        </Field>
        <Field label="Expires on" hint="HR is alerted 30 days before">
          <Input type="date" value={f.expires_on} onChange={set("expires_on")} />
        </Field>
      </div>
      {add.error && <ErrorNote error={add.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={add.isPending}>
          Save document
        </Button>
      </div>
    </form>
  );
}
