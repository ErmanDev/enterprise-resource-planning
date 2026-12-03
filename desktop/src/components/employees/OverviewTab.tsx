import { Pencil } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAuth } from "../../lib/auth";
import { useOptions, useSupervisorOptions, useUpdateEmployee } from "../../lib/employees";
import { employmentTypeLabel, formatDate } from "../../lib/format";
import type { EmployeeRow, EmploymentType } from "../../lib/types";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { ErrorNote } from "../ui";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-3 py-2">
      <dt className="text-sm text-stone-500">{label}</dt>
      <dd className="col-span-2 text-sm">{children ?? <span className="text-stone-500">—</span>}</dd>
    </div>
  );
}

export default function OverviewTab({ employee: e }: { employee: EmployeeRow }) {
  const { canFor } = useAuth();
  const [editing, setEditing] = useState(false);
  const canEdit = canFor("hr.employee.edit", e.branch_id);

  if (editing) return <EditForm employee={e} onClose={() => setEditing(false)} />;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <dl className="divide-y divide-stone-100">
        <Row label="Full name">
          {[e.first_name, e.middle_name, e.last_name, e.suffix].filter(Boolean).join(" ")}
          {e.nickname && <span className="text-stone-500"> (“{e.nickname}”)</span>}
        </Row>
        <Row label="Mobile">{e.mobile}</Row>
        <Row label="Email">{e.email}</Row>
        <Row label="Login">{e.has_login ? "Linked" : e.status === "active" ? "Not invited yet" : null}</Row>
        <Row label="Privacy notice">
          {e.privacy_consent_at ? `v${e.privacy_consent_version} · ${formatDate(e.privacy_consent_at)}` : null}
        </Row>
      </dl>
      <dl className="divide-y divide-stone-100">
        <Row label="Position">{e.position_title}</Row>
        <Row label="Employment">{employmentTypeLabel[e.employment_type]}</Row>
        <Row label="Branch">{e.branch_name}</Row>
        <Row label="Department">{e.department_name}</Row>
        <Row label="Supervisor">{e.supervisor_name}</Row>
        <Row label="Date hired">{e.date_hired ? formatDate(e.date_hired) : null}</Row>
        {e.date_separated && (
          <Row label="Separated">
            {formatDate(e.date_separated)}
            {e.separation_reason && <span className="text-stone-500"> · {e.separation_reason}</span>}
          </Row>
        )}
        <Row label="Approved">{e.approved_at ? formatDate(e.approved_at) : null}</Row>
      </dl>
      {canEdit && (
        <div className="lg:col-span-2">
          <Button onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> Edit details
          </Button>
          <p className="mt-2 text-xs text-stone-500">
            Branch, status and roles change through approval requests, not here.
          </p>
        </div>
      )}
    </div>
  );
}

function EditForm({ employee: e, onClose }: { employee: EmployeeRow; onClose: () => void }) {
  const options = useOptions();
  const supervisors = useSupervisorOptions();
  const update = useUpdateEmployee(e.id);
  const [f, setF] = useState({
    first_name: e.first_name,
    middle_name: e.middle_name ?? "",
    last_name: e.last_name,
    suffix: e.suffix ?? "",
    nickname: e.nickname ?? "",
    mobile: e.mobile,
    email: e.email ?? "",
    position_title: e.position_title,
    employment_type: e.employment_type,
    date_hired: e.date_hired ?? "",
    department_id: e.department_id ?? "",
    supervisor_id: e.supervisor_id ?? "",
  });
  const set = (k: keyof typeof f) => (ev: { target: { value: string } }) => setF((x) => ({ ...x, [k]: ev.target.value }));

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    await update.mutateAsync({
      first_name: f.first_name.trim(),
      middle_name: blankToNull(f.middle_name),
      last_name: f.last_name.trim(),
      suffix: blankToNull(f.suffix),
      nickname: blankToNull(f.nickname),
      mobile: f.mobile.replace(/[\s-]/g, ""),
      email: blankToNull(f.email),
      position_title: f.position_title.trim(),
      employment_type: f.employment_type as EmploymentType,
      date_hired: blankToNull(f.date_hired),
      department_id: blankToNull(f.department_id),
      supervisor_id: blankToNull(f.supervisor_id),
    });
    onClose();
  }

  return (
    <form onSubmit={(ev) => void onSubmit(ev).catch(() => undefined)} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="First name" required>
          <Input required value={f.first_name} onChange={set("first_name")} />
        </Field>
        <Field label="Middle name">
          <Input value={f.middle_name} onChange={set("middle_name")} />
        </Field>
        <Field label="Last name" required>
          <Input required value={f.last_name} onChange={set("last_name")} />
        </Field>
        <Field label="Suffix">
          <Input value={f.suffix} onChange={set("suffix")} />
        </Field>
        <Field label="Nickname">
          <Input value={f.nickname} onChange={set("nickname")} />
        </Field>
        <Field label="Mobile" required>
          <Input required value={f.mobile} onChange={set("mobile")} />
        </Field>
        <Field label="Email">
          <Input type="email" value={f.email} onChange={set("email")} />
        </Field>
        <Field label="Position" required>
          <Input required value={f.position_title} onChange={set("position_title")} />
        </Field>
        <Field label="Employment type">
          <Select value={f.employment_type} onChange={set("employment_type")}>
            {Object.entries(employmentTypeLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Department">
          <Select value={f.department_id} onChange={set("department_id")}>
            <option value="">—</option>
            {options.data?.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Supervisor">
          <Select value={f.supervisor_id} onChange={set("supervisor_id")}>
            <option value="">—</option>
            {supervisors.data
              ?.filter((s) => s.id !== e.id)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} — {s.position_title}
                </option>
              ))}
          </Select>
        </Field>
        <Field label="Date hired">
          <Input type="date" value={f.date_hired} onChange={set("date_hired")} />
        </Field>
      </div>
      {update.error && <ErrorNote error={update.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={update.isPending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}
