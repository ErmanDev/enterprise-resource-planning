import { EyeOff, Lock, Pencil } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useAuth } from "../../lib/auth";
import { fetchSensitive, saveSensitive } from "../../lib/employees";
import { formatDate, formatPeso } from "../../lib/format";
import type { EmployeeRow, SensitiveRecord } from "../../lib/types";
import { blankToNull, Button, Field, Input, Select } from "../form";
import { ErrorNote } from "../ui";

type Editable = Omit<SensitiveRecord, "employee_id" | "updated_at" | "pay_rate"> & { pay_rate: string };

const empty: Editable = {
  birth_date: null,
  sex: null,
  home_address: null,
  barangay: null,
  town: null,
  province: null,
  emergency_contact_name: null,
  emergency_contact_relationship: null,
  emergency_contact_mobile: null,
  gov_id_type: null,
  gov_id_number: null,
  tin: null,
  sss_no: null,
  philhealth_no: null,
  pagibig_no: null,
  pay_basis: null,
  pay_rate: "",
  payout_method: null,
  payout_account: null,
};

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-stone-500">{label}</dt>
      <dd className="text-sm">{children || <span className="text-stone-400">—</span>}</dd>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-stone-500 uppercase">{title}</h3>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
    </section>
  );
}

/**
 * Restricted HR data (RA 10173). Nothing is loaded until the user asks,
 * every view is logged by the database, and the data is dropped from
 * memory when the tab closes.
 */
export default function RestrictedTab({ employee }: { employee: EmployeeRow }) {
  const { can, profile } = useAuth();
  const isSelf = employee.id === profile?.employee_id;
  const canView = isSelf || can("hr.sensitive.view");
  const canEdit = can("hr.sensitive.manage");

  const [purpose, setPurpose] = useState("");
  const [record, setRecord] = useState<SensitiveRecord | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => () => setRecord(undefined), []);

  if (!canView) {
    return (
      <p className="flex items-center gap-2 text-sm text-stone-500">
        <Lock className="size-4" /> Only the CEO and HR can view this employee's restricted records.
      </p>
    );
  }

  async function open(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setRecord(await fetchSensitive(employee.id, isSelf ? purpose || "Viewing my own record" : purpose));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (record === undefined) {
    return (
      <form onSubmit={(e) => void open(e)} className="max-w-xl space-y-3">
        <p className="flex items-start gap-2 text-sm text-stone-600">
          <Lock className="mt-0.5 size-4 shrink-0 text-brand-600" />
          Government IDs, pay and emergency contacts are restricted under the Data Privacy Act. Opening them is logged
          {isSelf ? "." : ", and the employee can see who viewed their record."}
        </p>
        {!isSelf && (
          <Field label="Purpose" required hint="e.g. Payroll setup, SSS filing, emergency">
            <Input required value={purpose} onChange={(e) => setPurpose(e.target.value)} />
          </Field>
        )}
        {error && <ErrorNote error={error} />}
        <Button type="submit" variant="primary" busy={busy}>
          View restricted record
        </Button>
      </form>
    );
  }

  if (editing) {
    return (
      <EditSensitive
        employeeId={employee.id}
        record={record}
        onSaved={async () => {
          setEditing(false);
          await open();
        }}
        onCancel={() => setEditing(false)}
      />
    );
  }

  const r = record;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => setRecord(undefined)}>
          <EyeOff className="size-4" /> Hide
        </Button>
        {canEdit && (
          <Button onClick={() => setEditing(true)}>
            <Pencil className="size-4" /> {r ? "Edit" : "Add restricted details"}
          </Button>
        )}
        {r && <span className="ml-auto text-xs text-stone-500">Last updated {formatDate(r.updated_at)}</span>}
      </div>

      {!r ? (
        <p className="text-sm text-stone-500">No restricted details recorded yet.</p>
      ) : (
        <>
          <Group title="Personal">
            <Item label="Birth date">{r.birth_date && formatDate(r.birth_date)}</Item>
            <Item label="Sex">{r.sex}</Item>
            <Item label="Address">{[r.home_address, r.barangay, r.town, r.province].filter(Boolean).join(", ")}</Item>
          </Group>
          <Group title="Emergency contact">
            <Item label="Name">{r.emergency_contact_name}</Item>
            <Item label="Relationship">{r.emergency_contact_relationship}</Item>
            <Item label="Mobile">{r.emergency_contact_mobile}</Item>
          </Group>
          <Group title="Government IDs">
            <Item label="ID">{[r.gov_id_type, r.gov_id_number].filter(Boolean).join(" · ")}</Item>
            <Item label="TIN">{r.tin}</Item>
            <Item label="SSS">{r.sss_no}</Item>
            <Item label="PhilHealth">{r.philhealth_no}</Item>
            <Item label="Pag-IBIG">{r.pagibig_no}</Item>
          </Group>
          <Group title="Pay">
            <Item label="Basis">{r.pay_basis}</Item>
            <Item label="Rate">{r.pay_rate !== null && formatPeso(r.pay_rate)}</Item>
            <Item label="Payout">{[r.payout_method, r.payout_account].filter(Boolean).join(" · ")}</Item>
          </Group>
        </>
      )}
    </div>
  );
}

function EditSensitive({
  employeeId,
  record,
  onSaved,
  onCancel,
}: {
  employeeId: string;
  record: SensitiveRecord | null;
  onSaved: () => Promise<void>;
  onCancel: () => void;
}) {
  const [f, setF] = useState<Editable>(() => {
    if (!record) return empty;
    const { employee_id: _id, updated_at: _u, pay_rate, ...rest } = record;
    return { ...rest, pay_rate: pay_rate === null ? "" : String(pay_rate) };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Editable) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const v = (k: keyof Editable) => (f[k] ?? "") as string;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data: Record<string, string | number | null> = {};
      for (const [k, val] of Object.entries(f)) data[k] = typeof val === "string" ? blankToNull(val) : val;
      data.pay_rate = f.pay_rate.trim() === "" ? null : Number(f.pay_rate);
      await saveSensitive(employeeId, data as Partial<SensitiveRecord>);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-5">
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Birth date">
          <Input type="date" value={v("birth_date")} onChange={set("birth_date")} />
        </Field>
        <Field label="Sex">
          <Select value={v("sex")} onChange={set("sex")}>
            <option value="">—</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
          </Select>
        </Field>
        <Field label="Home address">
          <Input value={v("home_address")} onChange={set("home_address")} />
        </Field>
        <Field label="Barangay">
          <Input value={v("barangay")} onChange={set("barangay")} />
        </Field>
        <Field label="Town / city">
          <Input value={v("town")} onChange={set("town")} />
        </Field>
        <Field label="Province">
          <Input value={v("province")} onChange={set("province")} />
        </Field>
        <Field label="Emergency contact">
          <Input value={v("emergency_contact_name")} onChange={set("emergency_contact_name")} />
        </Field>
        <Field label="Relationship">
          <Input value={v("emergency_contact_relationship")} onChange={set("emergency_contact_relationship")} />
        </Field>
        <Field label="Emergency mobile">
          <Input value={v("emergency_contact_mobile")} onChange={set("emergency_contact_mobile")} />
        </Field>
        <Field label="Government ID type">
          <Input placeholder="PhilSys, Driver's license…" value={v("gov_id_type")} onChange={set("gov_id_type")} />
        </Field>
        <Field label="Government ID number">
          <Input value={v("gov_id_number")} onChange={set("gov_id_number")} />
        </Field>
        <Field label="TIN">
          <Input value={v("tin")} onChange={set("tin")} />
        </Field>
        <Field label="SSS">
          <Input value={v("sss_no")} onChange={set("sss_no")} />
        </Field>
        <Field label="PhilHealth">
          <Input value={v("philhealth_no")} onChange={set("philhealth_no")} />
        </Field>
        <Field label="Pag-IBIG">
          <Input value={v("pagibig_no")} onChange={set("pagibig_no")} />
        </Field>
        <Field label="Pay basis">
          <Select value={v("pay_basis")} onChange={set("pay_basis")}>
            <option value="">—</option>
            <option value="daily">Daily</option>
            <option value="monthly">Monthly</option>
            <option value="commission">Commission</option>
            <option value="per_piece">Per piece</option>
          </Select>
        </Field>
        <Field label="Pay rate (₱)">
          <Input type="number" min="0" step="0.01" value={f.pay_rate} onChange={set("pay_rate")} />
        </Field>
        <Field label="Payout method">
          <Input placeholder="GCash, bank" value={v("payout_method")} onChange={set("payout_method")} />
        </Field>
        <Field label="Payout account">
          <Input value={v("payout_account")} onChange={set("payout_account")} />
        </Field>
      </div>
      {error && <ErrorNote error={error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={busy}>
          Save restricted details
        </Button>
      </div>
    </form>
  );
}
