import { CircleCheck, CirclePlay } from "lucide-react";
import { useAuth } from "../../lib/auth";
import { useUpdateTask, type TaskRow } from "../../lib/tasks";
import { Button } from "../form";

/** "Start" / "Done" for the person doing the task, right in the list. */
export default function TaskQuickActions({ task, compact }: { task: TaskRow; compact?: boolean }) {
  const { profile } = useAuth();
  const update = useUpdateTask();
  if (task.assigned_to !== profile?.employee_id || (task.status !== "todo" && task.status !== "in_progress")) return null;

  const busy = update.isPending;
  const cls = compact ? "py-1 text-xs" : "py-1.5 text-xs";
  return (
    <span className="flex shrink-0 gap-1.5" onClick={(e) => e.preventDefault()}>
      {task.status === "todo" && (
        <Button className={cls} busy={busy} onClick={() => update.mutate({ taskId: task.id, status: "in_progress" })}>
          <CirclePlay className="size-3.5" /> Start
        </Button>
      )}
      <Button
        variant="primary"
        className={`${cls} bg-emerald-600 hover:bg-emerald-700`}
        busy={busy}
        onClick={() => update.mutate({ taskId: task.id, status: "done" })}
      >
        <CircleCheck className="size-3.5" /> Done
      </Button>
    </span>
  );
}
