import { ArrowRightLeft, BadgePlus, Ban, PauseCircle, PlayCircle } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import { useOptions, useSubmitRequest } from "../../lib/employees";
import { todayIso } from "../../lib/format";
import type { EmployeeRow, RequestType } from "../../lib/types";
import { Button, Field, Input, Select, Textarea } from "../form";
import { ErrorNote } from "../ui";

type Action = Extract<RequestType, "role_grant" | "branch_transfer" | "suspension" | "reactivation" | "deactivation">;

const meta: Record<Action, { label: string; icon: typeof BadgePlus; tone: "primary" | "secondary" | "danger"; needsReason: boolean }> = {
  role_grant: { label: "Grant role", icon: BadgePlus, tone: "secondary", needsReason: false },
  branch_transfer: { label: "Transfer branch", icon: ArrowRightLeft, tone: "secondary", needsReason: false },
  suspension: { label: "Suspend", icon: PauseCircle, tone: "danger", needsReason: true },
  reactivation: { label: "Reactivate", icon: PlayCircle, tone: "secondary", needsReason: true },
  deactivation: { label: "Deactivate", icon: Ban, tone: "danger", needsReason: true },
};

/** Which requests make sense for each status (the database checks again). */
function actionsFor(e: EmployeeRow): Action[] {
  switch (e.status) {
    case "active":
      return ["role_grant", "branch_transfer", "suspension", "deactivation"];
    case "suspended":
      return ["reactivation", "deactivation"];
    case "deactivated":
      return ["reactivation"];
    case "pending":
      return ["role_grant"];
    default:
      return [];
  }
}

export default function RequestActions({ employee }: { employee: EmployeeRow }) {
  const { canFor, profile } = useAuth();
  const [open, setOpen] = useState<Action | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (!canFor("hr.request.submit", employee.branch_id)) return null;
  const actions = actionsFor(employee);
  if (actions.length === 0) return null;
  const isSelf = employee.id === profile?.employee_id;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => {
          const m = meta[a];
          return (
            <Button
              key={a}
              variant={open === a ? "primary" : "secondary"}
              onClick={() => {
                setDone(null);
                setOpen(open === a ? null : a);
              }}
            >
              <m.icon className="size-4" /> {m.label}
            </Button>
          );
        })}
      </div>
      {isSelf && open && (
        <p className="text-xs text-stone-500">This request is about you, so another approver will have to decide it.</p>
      )}
      {open && (
        <ActionForm
          key={open}
          action={open}
          employee={employee}
          onDone={(ref) => {
            setOpen(null);
            setDone(ref);
          }}
          onCancel={() => setOpen(null)}
        />
      )}
      {done && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Request {done} sent for approval. It appears on the CEO dashboard.
        </p>
      )}
    </div>
  );
}

function ActionForm({
  action,
  employee,
  onDone,
  onCancel,
}: {
  action: Action;
  employee: EmployeeRow;
  onDone: (ref: string) => void;
  onCancel: () => void;
}) {
  const { canGlobally } = useAuth();
  const options = useOptions();
  const submit = useSubmitRequest(employee.id);
  const [roleId, setRoleId] = useState("");
  const [scope, setScope] = useState<"branch" | "all">(employee.branch_id ? "branch" : "all");
  const [branchId, setBranchId] = useState("");
  const [reason, setReason] = useState("");
  const [separated, setSeparated] = useState(todayIso());
  const m = meta[action];

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    let payload: Record<string, string | null> = {};
    if (action === "role_grant") payload = { role_id: roleId, branch_id: scope === "branch" ? employee.branch_id : null };
    if (action === "branch_transfer") payload = { branch_id: branchId };
    if (action === "deactivation") payload = { date_separated: separated, reason: reason.trim() };
    const res = (await submit.mutateAsync({ type: action, payload, reason })) as { ref_no: string };
    onDone(res.ref_no);
  }

  const otherBranches = options.data?.branches.filter((b) => b.id !== employee.branch_id) ?? [];

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 p-4">
      <div className="grid gap-3 md:grid-cols-2">
        {action === "role_grant" && (
          <>
            <Field label="Role" required>
              <Select required value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                <option value="">Choose a role…</option>
                {options.data?.roles
                  .filter((r) => !employee.roles.some((x) => x.startsWith(`${r.name}`)))
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Applies to">
              <Select value={scope} onChange={(e) => setScope(e.target.value as "branch" | "all")}>
                {employee.branch_id && <option value="branch">{employee.branch_name} only</option>}
                {(canGlobally("hr.request.submit") || !employee.branch_id) && <option value="all">All branches</option>}
              </Select>
            </Field>
          </>
        )}
        {action === "branch_transfer" && (
          <Field label={`Move from ${employee.branch_name} to`} required>
            <Select required value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">Choose a branch…</option>
              {otherBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {action === "deactivation" && (
          <Field label="Last working day" required>
            <Input type="date" required value={separated} onChange={(e) => setSeparated(e.target.value)} />
          </Field>
        )}
      </div>
      <Field label="Reason" required={m.needsReason} hint="Shown to the approver">
        <Textarea required={m.needsReason} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
      </Field>
      {submit.error && <ErrorNote error={submit.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant={m.tone === "danger" ? "danger" : "primary"} busy={submit.isPending}>
          Send for approval
        </Button>
      </div>
    </form>
  );
}
