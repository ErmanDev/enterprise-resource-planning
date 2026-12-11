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
  REPORTS_PAGE,
  reportKindLabel,
  reportStatusLabel,
  reportStatusTone,
  requestLabel,
  useAddSupply,
  useDecideRequest,
  useDisposeEquipment,
  useEquipmentReports,
  useReportItems,
  useReportProblem,
  useResolveReport,
  useEquipment,
  useRecordSupply,
  useSaveEquipment,
  useStaffNames,
  useSupplies,
  type AssetClass,
  type Condition,
  type EquipmentFilter,
  type EquipmentReportRow,
  type ReportKind,
  type ReportRequest,
  type ReportStatus,
  type EquipmentRow,
  type Ownership,
  type SupplyKind,
  type SupplyRow,
} from "../lib/equipment";
import { formatDate, formatInt, formatPeso, timeAgo, todayIso } from "../lib/format";
import { useBranches } from "../lib/setup";

const TABS = [
  { key: "equipment", label: "Equipment" },
  { key: "supplies", label: "Supplies" },
  { key: "reports", label: "Reports & requests" },
];

/** The equipment registry (who has what, in what condition) and supplies on hand per branch. */
export default function Equipment() {
  const { can } = useAuth();
  const [tab, setTab] = useTab(TABS);
  const [branch, setBranch] = useState("all");
  const [editing, setEditing] = useState<EquipmentRow | "new" | "supply" | "report" | null>(null);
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
        {(manage || tab === "reports") && !editing && (
          <Button
            variant="primary"
            onClick={() => {
              setSaved(null);
              setEditing(tab === "reports" ? "report" : tab === "supplies" ? "supply" : "new");
            }}
          >
            <Plus className="size-4" /> {tab === "reports" ? "Report a problem" : tab === "supplies" ? "Add supply" : "Add equipment"}
          </Button>
        )}
      </header>
      {editing === "report" ? (
        <ReportForm onDone={done} />
      ) : editing === "supply" ? (
        <SupplyForm onDone={done} />
      ) : editing ? (
        <EquipmentForm item={editing === "new" ? null : editing} onDone={done} />
      ) : (
        <>
          <Tabs tabs={TABS} tab={tab} onTab={setTab} />
          {tab === "reports" ? (
            <Reports saved={saved} />
          ) : tab === "supplies" ? (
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

function Reports({ saved }: { saved: string | null }) {
  const [status, setStatus] = useState<"active" | ReportStatus | "">("active");
  const [page, setPage] = useState(0);
  const list = useEquipmentReports(status, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm text-emerald-700">{saved}</p>
        <Select
          aria-label="Report status"
          className="w-44!"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as "active" | ReportStatus | "");
            setPage(0);
          }}
        >
          <option value="active">Still to do</option>
          {Object.entries(reportStatusLabel).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
          <option value="">All</option>
        </Select>
      </header>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No reports here.">
        {({ rows, total }) => (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">Report</th>
                  <th className="px-3 py-2">Problem</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.map((r) => (
                  <ReportLine key={r.id} r={r} />
                ))}
              </tbody>
            </table>
            <Pager page={page} total={total} size={REPORTS_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </div>
        )}
      </QueryState>
    </section>
  );
}

function ReportLine({ r }: { r: EquipmentReportRow }) {
  const decide = useDecideRequest();
  const resolve = useResolveReport();
  const [mode, setMode] = useState<"reject" | "resolve" | null>(null);
  const [note, setNote] = useState("");
  const [condition, setCondition] = useState<Condition | "">("good");
  const [cost, setCost] = useState("");
  const error = decide.error ?? resolve.error;
  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        {r.ref_no}
        <span className="block text-xs text-stone-500">
          {r.branch_name} · {timeAgo(r.reported_at)}
        </span>
      </td>
      <td className="px-3 py-2">
        <span className="font-medium">{r.equipment_name ?? r.supply_name ?? "No item picked"}</span>{" "}
        <Badge tone={r.kind === "insufficient" ? "stone" : "amber"}>{reportKindLabel[r.kind]}</Badge>
        {r.request !== "none" && <span className="ml-1 text-xs font-medium text-stone-600">· asks for {requestLabel[r.request].toLowerCase()}</span>}
        <span className="block">{r.description}</span>
        <span className="block text-xs text-stone-500">by {r.reported_by_name ?? "someone"}</span>
      </td>
      <td className="px-3 py-2">
        <Badge tone={reportStatusTone[r.status]}>{reportStatusLabel[r.status]}</Badge>
        {r.decided_by_name && (
          <span className="block text-xs text-stone-500">
            {r.decided_by_name}
            {r.decision_note && `: ${r.decision_note}`}
          </span>
        )}
        {r.resolution_note && (
          <span className="block text-xs text-stone-500">
            {r.resolution_note}
            {r.resolution_cost !== null && ` · ${formatPeso(Number(r.resolution_cost))}`}
            {r.resolved_by_name && ` · ${r.resolved_by_name}`}
          </span>
        )}
      </td>
      <td className="px-4 py-2 text-right">
        {mode === "reject" ? (
          <form
            aria-label={`Turn down ${r.ref_no}`}
            className="flex items-center justify-end gap-2"
            onSubmit={(x) => {
              x.preventDefault();
              decide.mutate({ id: r.id, approve: false, note });
            }}
          >
            <Input aria-label="Reason" required placeholder="Why (the reporter sees it)" className="w-56!" value={note} onChange={(x) => setNote(x.target.value)} />
            <Button type="submit" variant="danger" busy={decide.isPending}>
              Turn down
            </Button>
            <Button type="button" variant="ghost" onClick={() => setMode(null)}>
              Back
            </Button>
          </form>
        ) : mode === "resolve" ? (
          <form
            aria-label={`Resolve ${r.ref_no}`}
            className="flex flex-wrap items-center justify-end gap-2"
            onSubmit={(x) => {
              x.preventDefault();
              resolve.mutate({ id: r.id, note, condition: r.equipment_id && condition ? condition : null, cost: cost.trim() ? Number(cost) : null });
            }}
          >
            <Input aria-label="What was done" required placeholder="What was done" className="w-56!" value={note} onChange={(x) => setNote(x.target.value)} />
            {r.equipment_id && (
              <Select aria-label="Condition now" className="w-36!" value={condition} onChange={(x) => setCondition(x.target.value as Condition)}>
                {Object.entries(conditionLabel).map(([k, label]) => (
                  <option key={k} value={k}>
                    Now {label.toLowerCase()}
                  </option>
                ))}
              </Select>
            )}
            <Input aria-label="Cost" type="number" min={0} step="0.01" placeholder="Cost (₱)" className="w-28!" value={cost} onChange={(x) => setCost(x.target.value)} />
            <Button type="submit" variant="primary" busy={resolve.isPending}>
              Resolve
            </Button>
            <Button type="button" variant="ghost" onClick={() => setMode(null)}>
              Back
            </Button>
          </form>
        ) : (
          <div className="flex justify-end gap-1">
            {r.can_decide && (
              <>
                <Button variant="primary" aria-label={`Approve ${r.ref_no}`} busy={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true, note: null })}>
                  Approve
                </Button>
                <Button variant="ghost" aria-label={`Turn down ${r.ref_no}`} onClick={() => setMode("reject")}>
                  Turn down
                </Button>
              </>
            )}
            {r.can_resolve && (
              <Button variant="ghost" aria-label={`Resolve ${r.ref_no}`} onClick={() => setMode("resolve")}>
                Resolve
              </Button>
            )}
            {r.request === "replacement" && r.status === "open" && !r.can_decide && <span className="text-xs text-stone-500">Waiting for the CEO or COO</span>}
          </div>
        )}
        {error && <ErrorNote error={error} />}
      </td>
    </tr>
  );
}

function ReportForm({ onDone }: { onDone: (msg: string | null) => void }) {
  const items = useReportItems().data ?? [];
  const report = useReportProblem();
  const [item, setItem] = useState("");
  const [kind, setKind] = useState<ReportKind>("damaged");
  const [request, setRequest] = useState<ReportRequest>("repair");
  const [description, setDescription] = useState("");
  const picked = items.find((i) => `${i.item}:${i.id}` === item);

  async function onSubmit(x: FormEvent) {
    x.preventDefault();
    const r = await report.mutateAsync({
      kind,
      request,
      equipmentId: picked?.item === "equipment" ? picked.id : null,
      supplyId: picked?.item === "supply" ? picked.id : null,
      description: description.trim(),
    });
    onDone(r ? `${r.ref_no} reported. It goes to whoever looks after equipment there.` : "Report saved on this computer. It sends when you're back online.");
  }

  return (
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label="Report a problem" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Report a problem with equipment or supplies</h2>
      <div className="grid grid-cols-4 gap-3">
        <Field label="Item" className="col-span-2">
          <Select value={item} onChange={(x) => setItem(x.target.value)}>
            <option value="">Not listed / not a specific item</option>
            {(["equipment", "supply"] as const).map((g) => (
              <optgroup key={g} label={g === "equipment" ? "Equipment" : "Supplies"}>
                {items
                  .filter((i) => i.item === g)
                  .map((i) => (
                    <option key={i.id} value={`${i.item}:${i.id}`}>
                      {i.label} · {i.branch_name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label="What's wrong" required>
          <Select value={kind} onChange={(x) => setKind(x.target.value as ReportKind)}>
            {Object.entries(reportKindLabel).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Asking for" required>
          <Select value={request} onChange={(x) => setRequest(x.target.value as ReportRequest)}>
            {Object.entries(requestLabel).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Details" required className="col-span-4">
          <Input required placeholder="e.g. The lid doesn't close; ice melts by noon" value={description} onChange={(x) => setDescription(x.target.value)} />
        </Field>
      </div>
      {report.error && <ErrorNote error={report.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" busy={report.isPending}>
          Send report
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}
