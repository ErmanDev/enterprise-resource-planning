import { Lock, Plus, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  toCode,
  usePermissions,
  useRolePermissions,
  useRoles,
  useSaveRole,
  useSetRoleActive,
  useToggleRolePermission,
  type PermissionRow,
  type RoleRow,
} from "../../lib/setup";
import { blankToNull, Button, Field, Input, Select, Textarea } from "../form";
import { Badge, ErrorNote, Spinner } from "../ui";

const tierLabel: Record<RoleRow["tier"], string> = {
  executive: "Executive",
  department_head: "Department head",
  staff: "Staff",
  system: "System",
};

/** Permission groups in the order a manager thinks about them. */
const GROUPS: { prefix: string; label: string }[] = [
  { prefix: "dashboard.", label: "Dashboards" },
  { prefix: "hr.employee.", label: "Employees" },
  { prefix: "hr.request.", label: "Approvals" },
  { prefix: "hr.document.", label: "Documents" },
  { prefix: "hr.sensitive.", label: "Restricted HR data" },
  { prefix: "hr.role.", label: "Roles & permissions" },
  { prefix: "hr.login.", label: "Logins" },
  { prefix: "attendance.", label: "Attendance" },
  { prefix: "task.", label: "Tasks" },
  { prefix: "decision.", label: "Decisions" },
  { prefix: "comms.", label: "Announcements" },
  { prefix: "concern.", label: "Concerns" },
  { prefix: "product.", label: "Products & prices" },
  { prefix: "inventory.", label: "Stock locations" },
  { prefix: "stock.", label: "Stock" },
  { prefix: "logistics.", label: "Dispatch & logistics" },
  { prefix: "vendor.", label: "Vendors & kiosks" },
  { prefix: "sales.", label: "Sales" },
  { prefix: "remittance.", label: "Collections" },
  { prefix: "deduction.", label: "Vendor deductions" },
  { prefix: "wholesale.", label: "Wholesale" },
  { prefix: "supplier.", label: "Suppliers" },
  { prefix: "procurement.", label: "Procurement" },
  { prefix: "production.", label: "Production" },
  { prefix: "expense.", label: "Expenses" },
  { prefix: "costing.", label: "Costs" },
  { prefix: "profit.", label: "Profit" },
  { prefix: "performance.", label: "Performance" },
  { prefix: "asset.", label: "Equipment & supplies" },
  { prefix: "core.", label: "Branches & setup" },
  { prefix: "audit.", label: "Audit" },
];

/** Permissions that hand over real power: worth a second look before granting. */
const POWERFUL = new Set(["hr.request.approve", "hr.request.approve_own", "hr.role.manage", "hr.sensitive.view", "audit.view", "expense.approve", "deduction.approve", "remittance.settle", "asset.approve", "procurement.price", "product.price.manage", "costing.view", "costing.manage", "profit.view"]);

function groupPermissions(perms: PermissionRow[]) {
  const used = new Set<string>();
  const groups = GROUPS.map((g) => {
    const items = perms.filter((p) => p.code.startsWith(g.prefix));
    items.forEach((p) => used.add(p.code));
    return { ...g, items };
  }).filter((g) => g.items.length > 0);
  const rest = perms.filter((p) => !used.has(p.code));
  if (rest.length) groups.push({ prefix: "", label: "Other", items: rest });
  return groups;
}

export default function RolesTab() {
  const roles = useRoles();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (!selectedId && roles.data?.length) setSelectedId(roles.data.find((r) => r.code !== "ceo")?.id ?? roles.data[0].id);
  }, [roles.data, selectedId]);

  if (roles.isPending) return <div className="flex justify-center py-8"><Spinner /></div>;
  if (roles.error) return <ErrorNote error={roles.error} />;

  const selected = roles.data.find((r) => r.id === selectedId) ?? null;

  return (
    <div className="space-y-4">
      <p className="text-sm text-stone-600">
        A role is a set of permissions. People get roles through approved requests, scoped to a branch where it
        applies. Changing a role here changes it for everyone who holds it.
      </p>
      <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
        <aside className="space-y-2">
          <div className="max-h-[560px] overflow-y-auto rounded-xl border border-stone-200 bg-white shadow-sm">
            <ul className="divide-y divide-stone-100" aria-label="Roles">
              {roles.data.map((r) => (
                <li key={r.id}>
                  <button
                    aria-current={r.id === selectedId || undefined}
                    onClick={() => {
                      setSelectedId(r.id);
                      setAdding(false);
                    }}
                    className={`flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm ${
                      r.id === selectedId ? "bg-brand-50" : "hover:bg-stone-50"
                    } ${r.is_active ? "" : "text-stone-500"}`}
                  >
                    {r.code === "ceo" && <Lock className="size-3.5 shrink-0 text-stone-500" />}
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${r.id === selectedId ? "font-medium text-brand-700" : ""}`}>{r.name}</span>
                      <span className="text-xs text-stone-500">
                        {tierLabel[r.tier]} · {r.holders} {r.holders === 1 ? "person" : "people"}
                      </span>
                    </span>
                    {!r.is_active && <Badge>Off</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
          {!adding && (
            <Button className="w-full" onClick={() => setAdding(true)}>
              <Plus className="size-4" /> New role
            </Button>
          )}
        </aside>

        <section className="min-w-0 rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          {adding ? (
            <NewRoleForm
              onDone={(id) => {
                setAdding(false);
                if (id) setSelectedId(id);
              }}
            />
          ) : selected ? (
            <RoleDetail key={selected.id} role={selected} />
          ) : null}
        </section>
      </div>
    </div>
  );
}

function RoleDetail({ role }: { role: RoleRow }) {
  const perms = usePermissions();
  const granted = useRolePermissions(role.id);
  const toggle = useToggleRolePermission();
  const setActive = useSetRoleActive();
  const save = useSaveRole();
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? "");
  const locked = role.code === "ceo";
  const groups = useMemo(() => groupPermissions(perms.data ?? []), [perms.data]);
  const dirty = name.trim() !== role.name || (description.trim() || null) !== (role.description ?? null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-lg font-semibold">
            <ShieldCheck className="size-5 text-brand-600" /> {role.name}
          </h3>
          <p className="text-xs text-stone-500">
            {tierLabel[role.tier]} · code <span className="num">{role.code}</span> · held by {role.holders}{" "}
            {role.holders === 1 ? "person" : "people"}
          </p>
        </div>
        {!locked && (
          <Button
            variant={role.is_active ? "secondary" : "primary"}
            busy={setActive.isPending}
            onClick={() => setActive.mutate({ id: role.id, active: !role.is_active })}
          >
            {role.is_active ? "Switch role off" : "Switch role on"}
          </Button>
        )}
      </div>

      {locked && (
        <p className="flex items-start gap-2 rounded-lg bg-stone-100 px-3 py-2 text-sm text-stone-700">
          <Lock className="mt-0.5 size-4 shrink-0" />
          The CEO role holds every permission and is protected, so nobody can lock the business out of approvals by
          mistake. Its name and description can still be edited.
        </p>
      )}
      {!role.is_active && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          This role is switched off: people who hold it currently get none of its permissions.
        </p>
      )}

      <form
        className="grid gap-3 md:grid-cols-[1fr_2fr_auto] md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ id: role.id, name: name.trim(), description: blankToNull(description) });
        }}
      >
        <Field label="Name" required>
          <Input required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Description">
          <Input value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Button type="submit" disabled={!dirty} busy={save.isPending}>
          Save
        </Button>
      </form>
      {save.error && <ErrorNote error={save.error} />}

      <div>
        <h4 className="mb-2 text-sm font-semibold">Permissions</h4>
        {perms.isPending || granted.isPending ? (
          <Spinner />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {groups.map((g) => (
              <fieldset key={g.label} className="rounded-lg border border-stone-200 p-3">
                <legend className="px-1 text-xs font-semibold tracking-wide text-stone-500 uppercase">{g.label}</legend>
                <div className="space-y-2">
                  {g.items.map((p) => {
                    const on = granted.data?.has(p.code) ?? false;
                    const pending = false;
                    return (
                      <label key={p.code} className={`flex items-start gap-2 text-sm ${locked ? "opacity-70" : "cursor-pointer"}`}>
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 accent-brand-600"
                          checked={on}
                          disabled={locked || pending}
                          onChange={(e) => toggle.mutate({ roleId: role.id, code: p.code, on: e.target.checked })}
                        />
                        <span>
                          {p.description}
                          {POWERFUL.has(p.code) && (
                            <span className="ml-1.5 rounded bg-amber-100 px-1 text-[10px] font-medium text-amber-800 uppercase">
                              Sensitive
                            </span>
                          )}
                          <span className="num block text-[11px] text-stone-500">{p.code}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
        )}
        {toggle.error && <div className="mt-2"><ErrorNote error={toggle.error} /></div>}
        {setActive.error && <div className="mt-2"><ErrorNote error={setActive.error} /></div>}
        {!locked && (
          <p className="mt-3 text-xs text-stone-500">
            Changes apply right away and are recorded in the activity log. People who hold this role at one branch
            only get these permissions for that branch.
          </p>
        )}
      </div>
    </div>
  );
}

function NewRoleForm({ onDone }: { onDone: (id?: string) => void }) {
  const save = useSaveRole();
  const [name, setName] = useState("");
  const [tier, setTier] = useState<RoleRow["tier"]>("staff");
  const [description, setDescription] = useState("");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const res = (await save.mutateAsync({
      code: toCode(name),
      name: name.trim(),
      tier,
      description: blankToNull(description),
    })) as { id: string };
    onDone(res.id);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-3">
      <h3 className="text-lg font-semibold">New role</h3>
      <p className="text-sm text-stone-600">
        Create the role, then tick its permissions. It starts with none, so it gives no access until you choose.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Role name" required hint={name ? `Code: ${toCode(name)}` : "e.g. Quality Inspector"}>
          <Input required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Level" required>
          <Select value={tier} onChange={(e) => setTier(e.target.value as RoleRow["tier"])}>
            {Object.entries(tierLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Description">
        <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      {save.error && <ErrorNote error={save.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => onDone()}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={save.isPending}>
          Create role
        </Button>
      </div>
    </form>
  );
}
