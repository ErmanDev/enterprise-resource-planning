import { ArrowLeft, ShieldCheck, UserPlus } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { ErrorNote, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import { PRIVACY_NOTICE_VERSION, useOptions, useRegisterEmployee, useSupervisorOptions } from "../lib/employees";
import { employmentTypeLabel, todayIso } from "../lib/format";
import type { EmploymentType } from "../lib/types";

const HEAD_OFFICE = "head-office";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
      <legend className="px-1 text-sm font-semibold text-stone-800">{title}</legend>
      <div className="grid gap-4 md:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export default function EmployeeNew() {
  const { can, branchesFor } = useAuth();
  const navigate = useNavigate();
  const options = useOptions();
  const supervisors = useSupervisorOptions();
  const register = useRegisterEmployee();

  const allowed = branchesFor("hr.employee.create");
  const branchChoices = useMemo(() => {
    const all = options.data?.branches ?? [];
    return allowed === "all" ? all : all.filter((b) => allowed.includes(b.id));
  }, [options.data, allowed]);

  const [form, setForm] = useState({
    first_name: "",
    middle_name: "",
    last_name: "",
    suffix: "",
    nickname: "",
    mobile: "",
    email: "",
    position_title: "",
    employment_type: "regular" as EmploymentType,
    branch: "",
    department_id: "",
    supervisor_id: "",
    date_hired: todayIso(),
    role_id: "",
    consent: false,
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const [error, setError] = useState<string | null>(null);

  if (!can("hr.employee.create")) return <Navigate to="/employees" replace />;
  if (options.isPending) {
    return (
      <div className="flex justify-center p-10">
        <Spinner />
      </div>
    );
  }
  if (options.error) return <div className="p-6"><ErrorNote error={options.error} /></div>;

  const businessUnits = options.data.businessUnits;
  const branchValue = form.branch || (allowed === "all" ? HEAD_OFFICE : branchChoices[0]?.id ?? "");
  const branchId = branchValue === HEAD_OFFICE ? null : branchValue;
  const branchName = branchId ? branchChoices.find((b) => b.id === branchId)?.name : "Head office";

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const mobile = form.mobile.replace(/[\s-]/g, "");
    if (!/^\+?[0-9]{10,13}$/.test(mobile)) {
      setError("Mobile number should look like 09171234567 or +639171234567.");
      return;
    }
    if (!form.consent) {
      setError("Confirm that the employee received the privacy notice.");
      return;
    }
    try {
      const id = await register.mutateAsync({
        employee: {
          business_unit_id: businessUnits[0].id,
          branch_id: branchId,
          department_id: blankToNull(form.department_id),
          supervisor_id: blankToNull(form.supervisor_id),
          first_name: form.first_name.trim(),
          middle_name: blankToNull(form.middle_name),
          last_name: form.last_name.trim(),
          suffix: blankToNull(form.suffix),
          nickname: blankToNull(form.nickname),
          mobile,
          email: blankToNull(form.email),
          position_title: form.position_title.trim(),
          employment_type: form.employment_type,
          date_hired: blankToNull(form.date_hired),
          privacy_consent_version: PRIVACY_NOTICE_VERSION,
          privacy_consent_at: new Date().toISOString(),
        },
        role: form.role_id ? { role_id: form.role_id, branch_id: branchId } : undefined,
      });
      navigate(`/employees/${id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-4xl space-y-5 p-6">
      <header>
        <Link to="/employees" className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-800">
          <ArrowLeft className="size-4" /> Employees
        </Link>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold">
          <UserPlus className="size-6 text-stone-500" /> Register employee
        </h1>
        <p className="text-sm text-stone-500">
          The employee starts as <strong>pending</strong>. They can sign in after the CEO approves the account.
        </p>
      </header>

      <Section title="Name">
        <Field label="First name" required>
          <Input required value={form.first_name} onChange={set("first_name")} autoFocus />
        </Field>
        <Field label="Last name" required>
          <Input required value={form.last_name} onChange={set("last_name")} />
        </Field>
        <Field label="Middle name">
          <Input value={form.middle_name} onChange={set("middle_name")} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Suffix" hint="Jr., III">
            <Input value={form.suffix} onChange={set("suffix")} />
          </Field>
          <Field label="Nickname">
            <Input value={form.nickname} onChange={set("nickname")} />
          </Field>
        </div>
      </Section>

      <Section title="Contact">
        <Field label="Mobile number" required hint="Used for sign-in and alerts">
          <Input required inputMode="tel" placeholder="09171234567" value={form.mobile} onChange={set("mobile")} />
        </Field>
        <Field label="Email" hint="Optional — needed for email sign-in">
          <Input type="email" value={form.email} onChange={set("email")} />
        </Field>
      </Section>

      <Section title="Job">
        <Field label="Position" required>
          <Input required placeholder="Vendor, Branch Manager…" value={form.position_title} onChange={set("position_title")} />
        </Field>
        <Field label="Employment type" required>
          <Select value={form.employment_type} onChange={set("employment_type")}>
            {Object.entries(employmentTypeLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Branch" required>
          <Select value={branchValue} onChange={set("branch")}>
            {allowed === "all" && <option value={HEAD_OFFICE}>Head office</option>}
            {branchChoices.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Department">
          <Select value={form.department_id} onChange={set("department_id")}>
            <option value="">—</option>
            {options.data.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Supervisor">
          <Select value={form.supervisor_id} onChange={set("supervisor_id")}>
            <option value="">—</option>
            {supervisors.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name} — {s.position_title}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date hired">
          <Input type="date" value={form.date_hired} onChange={set("date_hired")} />
        </Field>
      </Section>

      <Section title="System access">
        <Field label="Role to request" hint="Optional. Sent to the CEO for approval together with the account.">
          <Select value={form.role_id} onChange={set("role_id")}>
            <option value="">No role yet</option>
            {options.data.roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="self-end pb-2 text-sm text-stone-600">
          {form.role_id ? (
            <>
              Applies to: <strong>{branchId ? branchName : "all branches"}</strong>
            </>
          ) : (
            <span className="text-stone-500">Roles decide what the employee can see and do.</span>
          )}
        </div>
      </Section>

      <label className="flex items-start gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
        <input
          type="checkbox"
          checked={form.consent}
          onChange={(e) => setForm((f) => ({ ...f, consent: e.target.checked }))}
          className="mt-0.5 size-4 accent-brand-600"
        />
        <span className="text-sm">
          <span className="flex items-center gap-1.5 font-medium">
            <ShieldCheck className="size-4 text-brand-600" /> Privacy notice given
          </span>
          <span className="text-stone-600">
            The employee received the company privacy notice (version {PRIVACY_NOTICE_VERSION}) and agreed to the
            collection of their data, as required by the Data Privacy Act (RA 10173).
          </span>
        </span>
      </label>

      {error && <ErrorNote error={error} />}

      <div className="flex justify-end gap-2">
        <Link to="/employees" className="rounded-lg px-3 py-2 text-sm text-stone-600 hover:bg-stone-100">
          Cancel
        </Link>
        <Button type="submit" variant="primary" busy={register.isPending}>
          <UserPlus className="size-4" /> Register for approval
        </Button>
      </div>
    </form>
  );
}
