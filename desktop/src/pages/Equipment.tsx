import { Plus, Wrench } from "lucide-react";
import { useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import {
  assetClassLabel,
  conditionLabel,
  conditionTone,
  EQUIPMENT_PAGE,
  ownershipLabel,
  SUPPLIES_PAGE,
  useAddSupply,
  useDisposeEquipment,
  useEquipment,
  useRecordSupply,
  useSaveEquipment,
  useStaffNames,
  useSupplies,
  type AssetClass,
  type Condition,
  type EquipmentFilter,
  type EquipmentRow,
  type Ownership,
  type SupplyKind,
  type SupplyRow,
} from "../lib/equipment";
import { formatDate, formatInt, formatPeso, todayIso } from "../lib/format";
import { useBranches } from "../lib/setup";

const TABS = [
  { key: "equipment", label: "Equipment" },
  { key: "supplies", label: "Supplies" },
];

/** The equipment registry (who has what, in what condition) and supplies on hand per branch. */
export default function Equipment() {
  const { can } = useAuth();
  const [tab, setTab] = useTab(TABS);
  const [branch, setBranch] = useState("all");
  const [editing, setEditing] = useState<EquipmentRow | "new" | "supply" | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const manage = can("asset.manage");
  const done = (msg: string | null) => {
    setEditing(null);
    setSaved(msg);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Wrench className="size-6 text-stone-500" /> Equipment & supplies
          </h1>
          <p className="text-sm text-stone-500">Every incubator, scale, ice box and phone, where it is and who looks after it, plus the trays and packaging on hand.</p>
        </div>
        {manage && !editing && (
          <Button
            variant="primary"
            onClick={() => {
              setSaved(null);
              setEditing(tab === "supplies" ? "supply" : "new");
            }}
          >
            <Plus className="size-4" /> {tab === "supplies" ? "Add supply" : "Add equipment"}
          </Button>
        )}
      </header>
      {editing === "supply" ? (
        <SupplyForm onDone={done} />
      ) : editing ? (
        <EquipmentForm item={editing === "new" ? null : editing} onDone={done} />
      ) : (
        <>
          <Tabs tabs={TABS} tab={tab} onTab={setTab} />
          {tab === "supplies" ? (
            <Supplies key={branch} branch={branch} onBranch={setBranch} saved={saved} />
          ) : (
            <EquipmentList branch={branch} onBranch={setBranch} saved={saved} onEdit={setEditing} />
          )}
        </>
      )}
    </div>
  );
}

function BranchPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const branches = (useBranches().data ?? []).filter((b) => b.is_active);
  return (
    <Select aria-label="Where" className="w-44!" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="all">Everywhere</option>
      <option value="head">Head office</option>
      {branches.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </Select>
  );
}

function EquipmentList({ branch, onBranch, saved, onEdit }: { branch: string; onBranch: (b: string) => void; saved: string | null; onEdit: (e: EquipmentRow) => void }) {
  const [condition, setCondition] = useState<Condition | "">("");
  const [disposed, setDisposed] = useState(false);
  const [page, setPage] = useState(0);
  const filter: EquipmentFilter = { branch, condition, disposed };
  const list = useEquipment(filter, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-emerald-700">{saved}</p>
        <BranchPicker
          value={branch}
          onChange={(b) => {
            onBranch(b);
            setPage(0);
          }}
        />
        <Select
          aria-label="Condition"
          className="w-40!"
          value={condition}
          onChange={(e) => {
            setCondition(e.target.value as Condition | "");
            setPage(0);
          }}
        >
          <option value="">Any condition</option>
          {Object.entries(conditionLabel).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Status"
          className="w-36!"
          value={disposed ? "disposed" : "in_use"}
          onChange={(e) => {
            setDisposed(e.target.value === "disposed");
            setPage(0);
          }}
        >
          <option value="in_use">In use</option>
          <option value="disposed">Disposed</option>
        </Select>
      </header>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No equipment here.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Item</th>
                  <th className="px-3 py-2">Where</th>
                  <th className="px-3 py-2">Condition</th>
                  <th className="px-3 py-2 text-right">Cost</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((e) => (
                  <EquipmentLine key={e.id} e={e} onEdit={() => onEdit(e)} />
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={EQUIPMENT_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

function EquipmentLine({ e, onEdit }: { e: EquipmentRow; onEdit: () => void }) {
  const dispose = useDisposeEquipment();
  const [disposing, setDisposing] = useState(false);
  const [note, setNote] = useState("");
  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        <span className="font-medium">{e.name}</span>
        <span className="block text-xs text-stone-500">
          {e.ref_no} · {e.type ? `${e.type} · ` : ""}
          {assetClassLabel[e.asset_class]}
          {e.ownership !== "company" && ` · ${ownershipLabel[e.ownership]}`}
          {e.serial_no && ` · S/N ${e.serial_no}`}
        </span>
      </td>
      <td className="px-3 py-2">
        {e.branch_name}
        <span className="block text-xs text-stone-500">{e.responsible_name ?? "No one responsible"}</span>
      </td>
      <td className="px-3 py-2">
        {e.status === "disposed" ? (
          <>
            <Badge>Disposed {e.disposed_on && formatDate(e.disposed_on)}</Badge>
            <span className="block text-xs text-stone-500">{e.disposal_note}</span>
          </>
        ) : (
          <>
            <Badge tone={conditionTone[e.condition]}>{conditionLabel[e.condition]}</Badge>
            {e.note && <span className="block text-xs text-stone-500">{e.note}</span>}
          </>
        )}
      </td>
      <td className="num px-3 py-2 text-right">
        {e.purchase_cost !== null ? formatPeso(Number(e.purchase_cost)) : "–"}
        <span className="block text-xs text-stone-500">
          {e.acquired_on && `Bought ${formatDate(e.acquired_on)}`}
          {e.replacement_cost !== null && ` · replace ${formatPeso(Number(e.replacement_cost))}`}
        </span>
      </td>
      <td className="px-4 py-2 text-right">
        {e.can_manage &&
          (disposing ? (
            <form
              aria-label={`Dispose of ${e.ref_no}`}
              className="flex items-center justify-end gap-2"
              onSubmit={(x) => {
                x.preventDefault();
                dispose.mutate({ id: e.id, note });
              }}
            >
              <Input aria-label="Disposal reason" required placeholder="Why and how (e.g. sold for parts)" className="w-56!" value={note} onChange={(x) => setNote(x.target.value)} />
              <Button type="submit" variant="danger" busy={dispose.isPending}>
                Dispose
              </Button>
              <Button type="button" variant="ghost" onClick={() => setDisposing(false)}>
                Back
              </Button>
            </form>
          ) : (
            <div className="flex justify-end gap-1">
              <Button variant="ghost" aria-label={`Edit ${e.ref_no}`} onClick={onEdit}>
                Edit
              </Button>
              <Button variant="ghost" aria-label={`Dispose of ${e.ref_no}`} onClick={() => setDisposing(true)}>
                Dispose
              </Button>
            </div>
          ))}
        {dispose.error && <ErrorNote error={dispose.error} />}
      </td>
    </tr>
  );
}

/** Branches this person may register things for ("" = head office). */
function useManagedPlaces() {
  const { branchesFor, canGlobally } = useAuth();
  const scope = branchesFor("asset.manage");
  const branches = (useBranches().data ?? []).filter((b) => b.is_active && (scope === "all" || scope.includes(b.id)));
  return { branches, headOffice: canGlobally("asset.manage") };
}

function EquipmentForm({ item, onDone }: { item: EquipmentRow | null; onDone: (msg: string | null) => void }) {
  const { branches, headOffice } = useManagedPlaces();
  const staff = useStaffNames().data ?? [];
  const save = useSaveEquipment();
  const [name, setName] = useState(item?.name ?? "");
  const [type, setType] = useState(item?.type ?? "");
  const [assetClass, setAssetClass] = useState<AssetClass>(item?.asset_class ?? "repairable");
  const [branchId, setBranchId] = useState<string | null>(item ? (item.branch_id ?? "") : null);
  const [responsible, setResponsible] = useState(item?.responsible_id ?? "");
  const [ownership, setOwnership] = useState<Ownership>(item?.ownership ?? "company");
  const [condition, setCondition] = useState<Condition>(item?.condition ?? "good");
  const [serial, setSerial] = useState(item?.serial_no ?? "");
  const [acquired, setAcquired] = useState(item?.acquired_on ?? "");
  const [cost, setCost] = useState(item?.purchase_cost?.toString() ?? "");
  const [replacement, setReplacement] = useState(item?.replacement_cost?.toString() ?? "");
  const [note, setNote] = useState(item?.note ?? "");
  const branch = branchId ?? (headOffice ? "" : (branches[0]?.id ?? ""));
  const money = (v: string) => (v.trim() === "" ? null : Number(v));

  async function onSubmit(x: FormEvent) {
    x.preventDefault();
    const r = await save.mutateAsync({
      id: item?.id ?? null,
      row: {
        name: name.trim(),
        type: blankToNull(type),
        asset_class: assetClass,
        branch_id: branch || null,
        responsible_id: responsible || null,
        ownership,
        condition,
        serial_no: blankToNull(serial),
        acquired_on: acquired || null,
        purchase_cost: money(cost),
        replacement_cost: money(replacement),
        note: blankToNull(note),
      },
    });
    onDone(item ? `${item.ref_no} updated.` : `${(r as { ref_no: string }).ref_no} registered.`);
  }

  return (
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label={item ? `Edit ${item.ref_no}` : "Add equipment"} className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">{item ? `Edit ${item.ref_no}` : "Register equipment"}</h2>
      <div className="grid grid-cols-4 gap-3">
        <Field label="Name" required className="col-span-2">
          <Input required placeholder="e.g. Incubator No. 3" value={name} onChange={(x) => setName(x.target.value)} />
        </Field>
        <Field label="Type">
          <Input placeholder="e.g. Weighing scale" value={type} onChange={(x) => setType(x.target.value)} />
        </Field>
        <Field label="Kind" required>
          <Select value={assetClass} onChange={(x) => setAssetClass(x.target.value as AssetClass)}>
            {Object.entries(assetClassLabel).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Where" required>
          <Select value={branch} onChange={(x) => setBranchId(x.target.value)}>
            {headOffice && <option value="">Head office</option>}
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Responsible">
          <Select value={responsible} onChange={(x) => setResponsible(x.target.value)}>
            <option value="">No one</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Ownership" required>
          <Select value={ownership} onChange={(x) => setOwnership(x.target.value as Ownership)}>
            {Object.entries(ownershipLabel).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Condition" required>
          <Select value={condition} onChange={(x) => setCondition(x.target.value as Condition)}>
            {Object.entries(conditionLabel).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Serial number">
          <Input value={serial} onChange={(x) => setSerial(x.target.value)} />
        </Field>
        <Field label="Bought on">
          <Input type="date" max={todayIso()} value={acquired} onChange={(x) => setAcquired(x.target.value)} />
        </Field>
        <Field label="Cost (₱)">
          <Input type="number" min={0} step="0.01" value={cost} onChange={(x) => setCost(x.target.value)} />
        </Field>
        <Field label="Cost to replace (₱)">
          <Input type="number" min={0} step="0.01" value={replacement} onChange={(x) => setReplacement(x.target.value)} />
        </Field>
        <Field label="Note" className="col-span-4">
          <Input placeholder="e.g. Reads 20 g heavy; sent for repair" value={note} onChange={(x) => setNote(x.target.value)} />
        </Field>
      </div>
      {save.error && <ErrorNote error={save.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" busy={save.isPending}>
          {item ? "Save" : "Register"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}

function Supplies({ branch, onBranch, saved }: { branch: string; onBranch: (b: string) => void; saved: string | null }) {
  const [page, setPage] = useState(0);
  const list = useSupplies(branch, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-emerald-700">{saved}</p>
        <BranchPicker value={branch} onChange={onBranch} />
      </header>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No supplies here.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Supply</th>
                  <th className="px-3 py-2">Where</th>
                  <th className="px-3 py-2 text-right">On hand</th>
                  <th className="px-3 py-2 text-right">Reorder at</th>
                  <th className="px-3 py-2">Last change</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((s) => (
                  <SupplyLine key={s.id} s={s} />
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={SUPPLIES_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

const kindLabel: Record<SupplyKind, string> = { received: "Received", used: "Used", count: "Counted" };

function SupplyLine({ s }: { s: SupplyRow }) {
  const record = useRecordSupply();
  const [kind, setKind] = useState<SupplyKind | null>(null);
  const [qty, setQty] = useState("");
  const [note, setNote] = useState("");
  return (
    <tr className="align-top">
      <td className="px-4 py-2 font-medium">{s.name}</td>
      <td className="px-3 py-2">{s.branch_name}</td>
      <td className="num px-3 py-2 text-right">
        {formatInt(s.on_hand)} {s.unit} {s.low && <Badge tone="amber">Low</Badge>}
      </td>
      <td className="num px-3 py-2 text-right text-stone-500">{formatInt(s.reorder_level)}</td>
      <td className="px-3 py-2 text-stone-500">{s.last_on ? formatDate(s.last_on) : "–"}</td>
      <td className="px-4 py-2 text-right">
        {s.can_manage &&
          (kind ? (
            <form
              aria-label={`${kindLabel[kind]} ${s.name}`}
              className="flex items-center justify-end gap-2"
              onSubmit={(x) => {
                x.preventDefault();
                void record
                  .mutateAsync({ id: s.id, kind, qty: Number(qty), note: blankToNull(note) })
                  .then(() => {
                    setKind(null);
                    setQty("");
                    setNote("");
                  })
                  .catch(() => undefined);
              }}
            >
              <Input
                aria-label="Quantity"
                type="number"
                required
                min={kind === "count" ? 0 : 1}
                step="1"
                placeholder={kind === "count" ? "Counted" : kind === "used" ? "How many used" : "How many came in"}
                className="w-36!"
                value={qty}
                onChange={(x) => setQty(x.target.value)}
              />
              <Input aria-label="Note" placeholder="Note" className="w-40!" value={note} onChange={(x) => setNote(x.target.value)} />
              <Button type="submit" variant="primary" busy={record.isPending}>
                Save
              </Button>
              <Button type="button" variant="ghost" onClick={() => setKind(null)}>
                Back
              </Button>
            </form>
          ) : (
            <div className="flex justify-end gap-1">
              {(["received", "used", "count"] as const).map((k) => (
                <Button key={k} variant="ghost" aria-label={`${kindLabel[k]} ${s.name}`} onClick={() => setKind(k)}>
                  {k === "count" ? "Count" : kindLabel[k]}
                </Button>
              ))}
            </div>
          ))}
        {record.error && <ErrorNote error={record.error} />}
      </td>
    </tr>
  );
}

function SupplyForm({ onDone }: { onDone: (msg: string | null) => void }) {
  const { branches, headOffice } = useManagedPlaces();
  const add = useAddSupply();
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("pcs");
  const [branchId, setBranchId] = useState<string | null>(null);
  const [reorder, setReorder] = useState("0");
  const branch = branchId ?? (headOffice ? "" : (branches[0]?.id ?? ""));

  async function onSubmit(x: FormEvent) {
    x.preventDefault();
    await add.mutateAsync({ name: name.trim(), unit: unit.trim(), branch_id: branch || null, reorder_level: Number(reorder) });
    onDone(`${name.trim()} added. Record what came in to set what's on hand.`);
  }

  return (
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label="Add supply" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Add a supply</h2>
      <div className="grid grid-cols-4 gap-3">
        <Field label="Name" required>
          <Input required placeholder="e.g. Egg trays" value={name} onChange={(x) => setName(x.target.value)} />
        </Field>
        <Field label="Unit" required>
          <Input required placeholder="e.g. pcs, packs" value={unit} onChange={(x) => setUnit(x.target.value)} />
        </Field>
        <Field label="Where" required>
          <Select value={branch} onChange={(x) => setBranchId(x.target.value)}>
            {headOffice && <option value="">Head office</option>}
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reorder when at or below" required>
          <Input type="number" required min={0} step="1" value={reorder} onChange={(x) => setReorder(x.target.value)} />
        </Field>
      </div>
      {add.error && <ErrorNote error={add.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" busy={add.isPending}>
          Add supply
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}
