import { ArrowLeft, CalendarClock, MessageSquarePlus, Pencil } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { Button, Field, Select, Textarea } from "../components/form";
import TaskForm from "../components/tasks/TaskForm";
import TaskQuickActions from "../components/tasks/TaskQuickActions";
import { TaskStatusBadge, TaskTrack, WaitingToSend } from "../components/tasks/TaskStatus";
import { Badge, Empty, ErrorNote, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, timeAgo } from "../lib/format";
import {
  priorityLabel,
  priorityTone,
  taskStatusLabel,
  useTask,
  useTaskUpdates,
  useUpdateTask,
  useWaitingStatus,
  type TaskRow,
  type TaskStatus,
} from "../lib/tasks";

export default function TaskDetail() {
  const { id } = useParams();
  const { canFor, profile } = useAuth();
  const q = useTask(id);
  const [editing, setEditing] = useState(false);

  if (q.isPending) return <div className="flex justify-center p-10"><Spinner /></div>;
  if (q.error && !q.data) return <div className="p-6"><ErrorNote error={q.error} /></div>;
  void q.dataUpdatedAt; // reading it re-renders on every check, so "now" becomes "2 minutes ago"
  const t = q.data;
  if (!t) return <div className="p-6"><Empty>This task doesn't exist or isn't visible to you.</Empty></div>;

  const me = profile?.employee_id;
  const isManager = t.assigned_by === me || canFor("task.assign", t.branch_id);
  const isAssignee = t.assigned_to === me;

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <Link to="/tasks" className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-800">
        <ArrowLeft className="size-4" /> Tasks
      </Link>

      {q.error && <ErrorNote error={q.error} />}
      <article className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
        {editing ? (
          <>
            <h2 className="mb-3 text-lg font-semibold">Edit task</h2>
            <TaskForm task={t} onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
          </>
        ) : (
          <Details t={t} canEdit={isManager && (t.status === "todo" || t.status === "in_progress")} onEdit={() => setEditing(true)} />
        )}
      </article>

      <Progress t={t} isManager={isManager} isAssignee={isAssignee} />
    </div>
  );
}

function Details({ t, canEdit, onEdit }: { t: TaskRow; canEdit: boolean; onEdit: () => void }) {
  const started = useTaskUpdates(t.id).data?.filter((u) => u.status_to === "in_progress").pop() ?? null;
  const waiting = useWaitingStatus(t.id);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">{t.title}</h1>
            <TaskStatusBadge status={waiting ?? t.status} />
            {waiting && <WaitingToSend />}
            <Badge tone={priorityTone[t.priority]}>{priorityLabel[t.priority]} priority</Badge>
            {t.overdue && <Badge tone="red">Overdue</Badge>}
          </div>
          <p className="num mt-1 text-sm text-stone-500">{t.ref_no}</p>
        </div>
        <TaskQuickActions task={t} />
        {canEdit && (
          <Button onClick={onEdit}>
            <Pencil className="size-4" /> Edit
          </Button>
        )}
      </div>
      <TaskTrack t={t} started={started} />
      {t.details && <p className="whitespace-pre-line">{t.details}</p>}
      <dl className="grid gap-3 rounded-lg bg-stone-50 p-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs text-stone-500">Assigned to</dt>
          <dd>
            {t.assigned_to_name ?? "—"}
            <span className="block text-xs text-stone-500">{t.assigned_to_position} · {t.branch_name}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">Assigned by</dt>
          <dd>
            {t.assigned_by_name ?? "—"}
            <span className="block text-xs text-stone-500">{formatDate(t.created_at)}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">Due</dt>
          <dd className={t.overdue ? "font-medium text-red-700" : ""}>
            {t.due_on ? (
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="size-3.5" /> {formatDate(t.due_on)}
              </span>
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-stone-500">Part of</dt>
          <dd>
            {t.decision_id ? (
              <Link to={`/decisions/${t.decision_id}`} className="hover:underline">
                {t.decision_ref_no} · {t.decision_title}
              </Link>
            ) : (
              "—"
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function Progress({ t, isManager, isAssignee }: { t: TaskRow; isManager: boolean; isAssignee: boolean }) {
  const updates = useTaskUpdates(t.id);
  const update = useUpdateTask();
  const [note, setNote] = useState("");
  const [picked, setStatus] = useState<TaskStatus | "">("");
  const status = picked === t.status ? "" : picked; // someone else just set it: nothing left to change

  // Mirrors hr.update_task(): managers can cancel, but nobody cancels work someone else gave them.
  const { profile } = useAuth();
  const givenToMeByOthers = isAssignee && t.assigned_by !== profile?.employee_id;
  const canCancel = isManager && !givenToMeByOthers;
  const choices = (Object.keys(taskStatusLabel) as TaskStatus[]).filter(
    (s) => s !== t.status && (canCancel || s !== "cancelled"),
  );

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    await update.mutateAsync({ taskId: t.id, note, status: status || null });
    setNote("");
    setStatus("");
  }

  return (
    <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
      <h2 className="mb-3 font-semibold">Progress</h2>
      {updates.isPending ? (
        <Spinner />
      ) : updates.error ? (
        <ErrorNote error={updates.error} />
      ) : updates.data.length === 0 ? (
        <p className="text-sm text-stone-500">No updates yet.</p>
      ) : (
        <ol className="relative space-y-4 border-l border-stone-200 pl-5">
          {updates.data.map((u) => (
            <li key={u.id} className="relative">
              <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-white bg-brand-500" aria-hidden />
              {u.note && <p className="text-sm whitespace-pre-line">{u.note}</p>}
              <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                <span>{u.created_by_name}</span>
                <span title={formatDate(u.created_at)}>{timeAgo(u.created_at)}</span>
                {u.status_to && (
                  <span>
                    {u.status_from ? taskStatusLabel[u.status_from] : "—"} →{" "}
                    <TaskStatusBadge status={u.status_to} />
                  </span>
                )}
              </p>
            </li>
          ))}
        </ol>
      )}

      {(isManager || isAssignee) && (
        <form onSubmit={(e) => void onSubmit(e).catch(() => undefined)} className="mt-5 space-y-3 border-t border-stone-100 pt-4">
          <Field label="Add an update" hint="A note, a status change, or both">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What's done, what's blocking" />
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Change status" className="w-56">
              <Select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus | "")}>
                <option value="">Keep “{taskStatusLabel[t.status]}”</option>
                {choices.map((s) => (
                  <option key={s} value={s}>
                    {taskStatusLabel[s]}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit" variant="primary" busy={update.isPending} disabled={!note.trim() && !status} className="ml-auto">
              <MessageSquarePlus className="size-4" /> Post update
            </Button>
          </div>
          {update.error && <ErrorNote error={update.error} />}
        </form>
      )}
    </section>
  );
}
