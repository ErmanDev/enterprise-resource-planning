import { Globe, Lock } from "lucide-react";
import { useState, type FormEvent } from "react";
import { categoryLabel, useSaveDecision, type DecisionCategory, type DecisionRow, type DecisionStatus, type DecisionVisibility } from "../../lib/decisions";
import { useOptions, useSupervisorOptions } from "../../lib/employees";
import { todayIso } from "../../lib/format";
import { blankToNull, Button, Field, Input, Select, Textarea } from "../form";
import { ErrorNote } from "../ui";

/** Record a new decision, or edit one (status changes go through progress notes). */
export default function DecisionForm({
  decision,
  onSaved,
  onCancel,
}: {
  decision?: DecisionRow;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const options = useOptions();
  const people = useSupervisorOptions();
  const save = useSaveDecision();
  const [f, setF] = useState({
    title: decision?.title ?? "",
    category: (decision?.category ?? "pricing") as DecisionCategory,
    decision: decision?.decision ?? "",
    reason: decision?.reason ?? "",
    decided_on: decision?.decided_on ?? todayIso(),
    branch_id: decision?.branch_id ?? "",
    owner_id: decision?.owner_id ?? "",
    due_on: decision?.due_on ?? "",
    visibility: (decision?.visibility ?? "leadership") as DecisionVisibility,
    status: "open" as DecisionStatus,
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const res = await save.mutateAsync({
      id: decision?.id,
      businessUnitId: options.data?.businessUnits[0]?.id ?? "",
      status: decision ? undefined : f.status,
      values: {
        title: f.title.trim(),
        category: f.category,
        decision: f.decision.trim(),
        reason: blankToNull(f.reason),
        decided_on: f.decided_on,
        branch_id: blankToNull(f.branch_id),
        owner_id: blankToNull(f.owner_id),
        due_on: blankToNull(f.due_on),
        visibility: f.visibility,
      },
    });
    onSaved(res.id);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-[2fr_1fr_1fr]">
        <Field label="Title" required hint="Short, e.g. “Cooked balut price to ₱22”">
          <Input required autoFocus value={f.title} onChange={set("title")} />
        </Field>
        <Field label="Category" required>
          <Select value={f.category} onChange={set("category")}>
            {Object.entries(categoryLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Decided on" required>
          <Input type="date" required value={f.decided_on} onChange={set("decided_on")} />
        </Field>
      </div>

      <Field label="What was decided" required>
        <Textarea required rows={3} value={f.decision} onChange={set("decision")} />
      </Field>
      <Field label="Why" hint="The reason helps people understand the decision later">
        <Textarea rows={2} value={f.reason} onChange={set("reason")} />
      </Field>

      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Applies to">
          <Select value={f.branch_id} onChange={set("branch_id")}>
            <option value="">Whole company</option>
            {options.data?.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Carried out by" hint="They can post progress">
          <Select value={f.owner_id} onChange={set("owner_id")}>
            <option value="">—</option>
            {people.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name} — {p.position_title}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Due by">
          <Input type="date" min={f.decided_on} value={f.due_on} onChange={set("due_on")} />
        </Field>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-stone-700">Who can see it</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["leadership", Lock, "Leadership only", "CEO, COO and managers"],
                ["all_staff", Globe, "All staff", "A rule everyone should know"],
              ] as const
            ).map(([value, Icon, label, hint]) => (
              <label
                key={value}
                className={`flex flex-1 cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm ${
                  f.visibility === value ? "border-brand-500 bg-brand-50" : "border-stone-300 bg-white"
                }`}
              >
                <input
                  type="radio"
                  name="visibility"
                  className="mt-0.5 accent-brand-600"
                  checked={f.visibility === value}
                  onChange={() => setF((x) => ({ ...x, visibility: value }))}
                />
                <span>
                  <span className="flex items-center gap-1 font-medium">
                    <Icon className="size-3.5" /> {label}
                  </span>
                  <span className="text-xs text-stone-500">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {!decision && (
          <Field label="Status now" hint="Later changes are made with a progress note">
            <Select value={f.status} onChange={set("status")}>
              <option value="open">Open — still to be carried out</option>
              <option value="in_progress">In progress</option>
              <option value="done">Done — already in effect</option>
            </Select>
          </Field>
        )}
      </div>

      {save.error && <ErrorNote error={save.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={save.isPending}>
          {decision ? "Save changes" : "Record decision"}
        </Button>
      </div>
    </form>
  );
}
