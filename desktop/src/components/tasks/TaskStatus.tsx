import { Ban, Circle, CircleCheck, CircleDot, CloudOff, type LucideIcon } from "lucide-react";
import { formatDate, timeAgo } from "../../lib/format";
import { taskStatusLabel, taskStatusTone, useWaitingStatus, type TaskRow, type TaskStatus } from "../../lib/tasks";
import { Badge } from "../ui";

const icon: Record<TaskStatus, LucideIcon> = { todo: Circle, in_progress: CircleDot, done: CircleCheck, cancelled: Ban };

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const Icon = icon[status];
  return (
    <Badge tone={taskStatusTone[status]}>
      <Icon className="mr-1 size-3" aria-hidden /> {taskStatusLabel[status]}
    </Badge>
  );
}

/** "Started 5 minutes ago": since when the task has its status. */
function statusSince(t: TaskRow): string {
  if (!t.moved) return `Assigned ${timeAgo(t.created_at)}`;
  const verb = { todo: "Put back", in_progress: "Started", done: "Finished", cancelled: "Cancelled" }[t.status];
  return `${verb} ${timeAgo(t.moved.created_at)}`;
}

export function WaitingToSend() {
  return (
    <span className="flex items-center gap-1 text-xs font-medium text-amber-800">
      <CloudOff className="size-3" aria-hidden /> Waiting to send
    </span>
  );
}

/** The status with its time under it, or what is still waiting to be sent from this computer. */
export function TaskStatusNow({ t }: { t: TaskRow }) {
  const waiting = useWaitingStatus(t.id);
  return (
    <div className="w-40 shrink-0 space-y-1">
      <TaskStatusBadge status={waiting ?? t.status} />
      {waiting ? (
        <WaitingToSend />
      ) : (
        <p className="text-xs text-stone-500" title={formatDate(t.moved?.created_at ?? t.created_at)}>
          {statusSince(t)}
        </p>
      )}
    </div>
  );
}

/** Where the task stands: assigned, started, finished, each with who and when. */
export function TaskTrack({ t, started }: { t: TaskRow; started: { created_at: string; created_by_name: string } | null }) {
  const ended = t.status === "done" || t.status === "cancelled";
  const steps: { label: string; reached: boolean; detail: string; tone: string }[] = [
    { label: "Assigned", reached: true, detail: `${t.assigned_by_name ?? "System"}, ${timeAgo(t.created_at)}`, tone: "bg-brand-600" },
    {
      label: "Started",
      reached: t.status === "in_progress" || (ended && started !== null),
      detail: t.status === "todo" ? "Not yet" : started ? `${started.created_by_name}, ${timeAgo(started.created_at)}` : "Not recorded",
      tone: "bg-brand-600",
    },
    {
      label: t.status === "cancelled" ? "Cancelled" : "Finished",
      reached: ended,
      detail: ended && t.moved ? `${t.moved.created_by_name}, ${timeAgo(t.moved.created_at)}` : "Not yet",
      tone: t.status === "cancelled" ? "bg-stone-500" : "bg-emerald-600",
    },
  ];
  const current = ended ? 2 : t.status === "in_progress" ? 1 : 0;
  return (
    <ol className="grid grid-cols-3 gap-1.5" aria-label="Where this task stands">
      {steps.map((s, i) => (
        <li key={s.label} aria-current={i === current ? "step" : undefined} className="min-w-0">
          <span aria-hidden className={`block h-1.5 rounded-full transition-colors duration-200 ${s.reached ? s.tone : "bg-stone-200"}`} />
          <span className={`mt-2 block text-sm ${i === current ? "font-semibold text-stone-900" : s.reached ? "text-stone-700" : "text-stone-500"}`}>{s.label}</span>
          <span className="block truncate text-xs text-stone-500" title={s.detail}>
            {s.detail}
          </span>
        </li>
      ))}
    </ol>
  );
}
