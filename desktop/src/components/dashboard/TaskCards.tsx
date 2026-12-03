import { AlarmClock, CalendarClock, ListChecks } from "lucide-react";
import { Link } from "react-router";
import { useAuth } from "../../lib/auth";
import { formatDate } from "../../lib/format";
import { priorityLabel, priorityTone, taskStatusLabel, taskStatusTone, useOpenTasks, type TaskRow } from "../../lib/tasks";
import TaskQuickActions from "../tasks/TaskQuickActions";
import { Badge, Card, QueryState } from "../ui";

function TaskLine({ t, showPerson }: { t: TaskRow; showPerson: boolean }) {
  return (
    <li className="flex items-start gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <Link to={`/tasks/${t.id}`} className="text-sm font-medium hover:underline">
          {t.title}
        </Link>
        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
          <Badge tone={taskStatusTone[t.status]}>{taskStatusLabel[t.status]}</Badge>
          {(t.priority === "high" || t.priority === "urgent") && <Badge tone={priorityTone[t.priority]}>{priorityLabel[t.priority]}</Badge>}
          {showPerson && <span>{t.assigned_to_name} · {t.branch_name}</span>}
          {t.due_on && (
            <span className={`inline-flex items-center gap-1 ${t.overdue ? "font-medium text-red-700" : ""}`}>
              <CalendarClock className="size-3" /> {formatDate(t.due_on)}
            </span>
          )}
        </div>
      </div>
      {!showPerson && <TaskQuickActions task={t} compact />}
    </li>
  );
}

/** Everyone: the open tasks assigned to me. */
export function MyTasksCard() {
  const { profile } = useAuth();
  const q = useOpenTasks({ me: profile?.employee_id, team: false, enabled: true });
  const overdue = q.data?.filter((t) => t.overdue).length ?? 0;
  return (
    <Card
      title="My tasks"
      icon={<ListChecks className="size-4" />}
      action={
        <span className="flex items-center gap-2">
          {overdue > 0 && <Badge tone="red">{overdue} overdue</Badge>}
          <Link to="/tasks" className="text-xs font-medium text-brand-700 hover:underline">
            View all →
          </Link>
        </span>
      }
    >
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="Nothing assigned to you right now.">
        {(rows) => (
          <ul className="-my-2 divide-y divide-stone-100">
            {rows.map((t) => (
              <TaskLine key={t.id} t={t} showPerson={false} />
            ))}
          </ul>
        )}
      </QueryState>
    </Card>
  );
}

/** Managers: other people's tasks that are past due. */
export function OverdueTeamTasksCard() {
  const { profile } = useAuth();
  const q = useOpenTasks({ me: profile?.employee_id, team: true, enabled: true });
  return (
    <Card
      title="Overdue team tasks"
      icon={<AlarmClock className="size-4" />}
      action={
        <Link to="/tasks?scope=team" className="text-xs font-medium text-brand-700 hover:underline">
          View team →
        </Link>
      }
    >
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No overdue tasks on the team.">
        {(rows) => (
          <ul className="-my-2 divide-y divide-stone-100">
            {rows.map((t) => (
              <TaskLine key={t.id} t={t} showPerson />
            ))}
          </ul>
        )}
      </QueryState>
    </Card>
  );
}
