import { useState } from "react";
import { useAuth } from "../../lib/auth";
import { useRoleAssignments, useSubmitRequest } from "../../lib/employees";
import { formatDate } from "../../lib/format";
import type { EmployeeRow } from "../../lib/types";
import { Button, Input } from "../form";
import { Badge, ErrorNote, QueryState } from "../ui";

export default function RolesTab({ employee }: { employee: EmployeeRow }) {
  const { canFor } = useAuth();
  const q = useRoleAssignments(employee.id);
  const submit = useSubmitRequest(employee.id);
  const [removing, setRemoving] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const canRequest = canFor("hr.request.submit", employee.branch_id) && employee.status !== "rejected";

  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-500">
        Roles decide what this person can see and do. Use <strong>Grant role</strong> above to add one; every change
        needs CEO approval.
      </p>
      {sent && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Request {sent} sent for approval.</p>}
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No roles assigned yet.">
        {(rows) => (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="py-2">Role</th>
                <th className="py-2">Applies to</th>
                <th className="py-2">Granted</th>
                <th className="py-2">Status</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((r) => (
                <tr key={r.id} className={r.revoked_at ? "text-stone-500" : ""}>
                  <td className="py-2.5 font-medium">{r.role_name}</td>
                  <td className="py-2.5">{r.branch_name ?? "All branches"}</td>
                  <td className="py-2.5 text-xs">
                    {formatDate(r.granted_at)}
                    {r.granted_by_name && ` · ${r.granted_by_name}`}
                  </td>
                  <td className="py-2.5">
                    {r.revoked_at ? (
                      <span className="text-xs">Removed {formatDate(r.revoked_at)}</span>
                    ) : (
                      <Badge tone="green">Active</Badge>
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    {!r.revoked_at && canRequest && removing !== r.id && (
                      <Button variant="ghost" className="text-xs" onClick={() => setRemoving(r.id)}>
                        Request removal
                      </Button>
                    )}
                    {removing === r.id && (
                      <form
                        className="flex justify-end gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          submit.mutate(
                            { type: "role_revoke", payload: { employee_role_id: r.id }, reason },
                            {
                              onSuccess: (res) => {
                                setSent((res as { ref_no: string }).ref_no);
                                setRemoving(null);
                                setReason("");
                              },
                            },
                          );
                        }}
                      >
                        <Input
                          autoFocus
                          required
                          aria-label="Reason for revoking"
                          placeholder="Reason"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          className="w-56 py-1.5"
                        />
                        <Button type="submit" variant="danger" busy={submit.isPending} className="py-1.5 text-xs">
                          Send
                        </Button>
                        <Button type="button" variant="ghost" className="py-1.5 text-xs" onClick={() => setRemoving(null)}>
                          Cancel
                        </Button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </QueryState>
      {submit.error && <ErrorNote error={submit.error} />}
    </div>
  );
}
