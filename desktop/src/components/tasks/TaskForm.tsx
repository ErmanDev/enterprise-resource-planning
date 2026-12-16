import { useState, type FormEvent } from "react";
import { useActiveDecisions } from "../../lib/decisions";
import { useSupervisorOptions } from "../../lib/employees";
import { todayIso } from "../../lib/format";
import { priorityLabel, useSaveTask, type TaskPriority, type TaskRow } from "../../lib/tasks";
import { blankToNull, Button, Field, Input, Select, Textarea } from "../form";
import { ErrorNote } from "../ui";

/** Assign a new task, or edit one (progress and status go through updates). */
export default function TaskForm({
  task,
  presetDecisionId,
  onSaved,
  onCancel,
}: {
  task?: TaskRow;
  presetDecisionId?: string;
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const people = useSupervisorOptions(); // active employees this user can see (branch-scoped by RLS)
  const decisions = useActiveDecisions(true);
  const save = useSaveTask();
  const [f, setF] = useState({
    title: task?.title ?? "",
    details: task?.details ?? "",
    assigned_to: task?.assigned_to ?? "",
    priority: (task?.priority ?? "") as TaskPriority | "", // chosen on purpose, never filled in
    due_on: task?.due_on ?? "",
    decision_id: task?.decision_id ?? presetDecisionId ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const res = await save.mutateAsync({
      id: task?.id,
      values: {
        title: f.title.trim(),
        details: blankToNull(f.details),
        assigned_to: f.assigned_to,
        priority: f.priority as TaskPriority, // the form doesn't submit without one
        due_on: blankToNull(f.due_on),
        decision_id: blankToNull(f.decision_id),
      },
    });
    onSaved(res.id);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-[2fr_1fr]">
        <Field label="Task" required>
          <Input required autoFocus value={f.title} onChange={set("title")} placeholder="e.g. Return the damaged ice box" />
        </Field>
        <Field label="Assign to" required>
          <Select required value={f.assigned_to} onChange={set("assigned_to")}>
            <option value="">Choose a person…</option>
            {people.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name} — {p.position_title}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Details">
        <Textarea rows={2} value={f.details} onChange={set("details")} />
      </Field>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Priority" required>
          <Select required value={f.priority} onChange={set("priority")}>
            {!task && <option value="">Choose a priority…</option>}
            {Object.entries(priorityLabel).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Due by">
          <Input type="date" min={task ? undefined : todayIso()} value={f.due_on} onChange={set("due_on")} />
        </Field>
        <Field label="Part of a decision" hint="Optional">
          <Select value={f.decision_id} onChange={set("decision_id")}>
            <option value="">—</option>
            {decisions.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {d.ref_no} · {d.title}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {save.error && <ErrorNote error={save.error} />}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={save.isPending}>
          {task ? "Save changes" : "Assign task"}
        </Button>
      </div>
    </form>
  );
}
