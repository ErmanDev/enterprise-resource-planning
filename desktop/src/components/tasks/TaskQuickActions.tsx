import { CircleCheck, CirclePlay } from "lucide-react";
import { useAuth } from "../../lib/auth";
import { useUpdateTask, useWaitingStatus, type TaskRow } from "../../lib/tasks";
import { Button } from "../form";

/** "Start" / "Done" for the person doing the task, in the list and on the task itself. */
export default function TaskQuickActions({ task, compact }: { task: TaskRow; compact?: boolean }) {
  const { profile } = useAuth();
  const update = useUpdateTask();
  const status = useWaitingStatus(task.id) ?? task.status; // what I chose offline counts already
  if (task.assigned_to !== profile?.employee_id || (status !== "todo" && status !== "in_progress")) return null;

  const set = (to: "in_progress" | "done") => ({
    busy: update.isPending && update.variables?.status === to,
    disabled: update.isPending,
    onClick: () => update.mutate({ taskId: task.id, status: to }),
    className: compact ? "py-1 text-xs" : "py-1.5 text-xs",
  });
  return (
    <span className="relative flex shrink-0 flex-col items-end gap-1">
      <span className="flex gap-1.5">
        {status === "todo" && (
          <Button {...set("in_progress")}>
            <CirclePlay className="size-3.5" /> Start
          </Button>
        )}
        <Button variant="success" {...set("done")}>
          <CircleCheck className="size-3.5" /> Done
        </Button>
      </span>
      {update.error && (
        <span role="alert" className="max-w-56 text-right text-xs text-red-700">
          Not saved: {update.error.message}
        </span>
      )}
    </span>
  );
}
