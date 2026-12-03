import { CalendarClock, ChevronLeft, ChevronRight, ListChecks, Plus, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Select } from "../components/form";
import TaskForm from "../components/tasks/TaskForm";
import TaskQuickActions from "../components/tasks/TaskQuickActions";
import { Badge, Empty, ErrorNote, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate } from "../lib/format";
import {
  priorityLabel,
  priorityTone,
  TASK_PAGE,
  taskStatusLabel,
  taskStatusTone,
  useTasks,
  type TaskFilters,
  type TaskPriority,
} from "../lib/tasks";

export default function Tasks() {
  const { can, profile } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const canAssign = can("task.assign");

  const scopes: { key: TaskFilters["scope"]; label: string; show: boolean }[] = [
    { key: "mine", label: "My tasks", show: true },
    { key: "assigned", label: "Assigned by me", show: canAssign },
    { key: "team", label: "Team", show: canAssign },
  ];
  const visible = scopes.filter((s) => s.show);
  const scope = (visible.find((s) => s.key === params.get("scope"))?.key ?? "mine") as TaskFilters["scope"];
  const show = (["open", "done", "all"].includes(params.get("show") ?? "") ? params.get("show") : "open") as TaskFilters["show"];
  const priority = (params.get("priority") ?? "") as TaskPriority | "";
  const search = params.get("q") ?? "";
  const page = Number(params.get("page") ?? 0);
  const assigning = params.get("new") === "1";

  const [draft, setDraft] = useState(search);
  useEffect(() => setDraft(search), [search]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (draft !== search) update({ q: draft, page: "" });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  function update(next: Record<string, string>) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p, { replace: true });
  }

  const q = useTasks({ scope, show, priority, search, page, me: profile?.employee_id });
  const total = q.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / TASK_PAGE));

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <ListChecks className="size-6 text-stone-500" /> Tasks
          </h1>
          <p className="text-sm text-stone-500">Work assigned to people, with due dates and progress.</p>
        </div>
        {canAssign && !assigning && (
          <button
            onClick={() => update({ new: "1" })}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            <Plus className="size-4" /> Assign task
          </button>
        )}
      </header>

      {assigning && (
        <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold">Assign a task</h2>
          <TaskForm onSaved={(id) => navigate(`/tasks/${id}`)} onCancel={() => update({ new: "" })} />
        </section>
      )}

      <nav className="flex gap-1 border-b border-stone-200">
        {visible.map((s) => (
          <button
            key={s.key}
            aria-current={scope === s.key || undefined}
            onClick={() => update({ scope: s.key === "mine" ? "" : s.key, page: "" })}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm ${
              scope === s.key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-stone-600 hover:text-stone-900"
            }`}
          >
            {s.label}
          </button>
        ))}
      </nav>

      <div className="flex flex-wrap gap-2 rounded-xl border border-stone-200 bg-white p-3 shadow-sm">
        <label className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-stone-500" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search task, TASK number or person"
            aria-label="Search tasks"
            className="w-full rounded-lg border border-stone-300 py-2 pr-3 pl-9 text-sm outline-none focus:border-brand-600 focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <Select aria-label="Show" value={show} onChange={(e) => update({ show: e.target.value === "open" ? "" : e.target.value, page: "" })} className="w-auto!">
          <option value="open">Open</option>
          <option value="done">Finished</option>
          <option value="all">All</option>
        </Select>
        <Select aria-label="Priority" value={priority} onChange={(e) => update({ priority: e.target.value, page: "" })} className="w-auto!">
          <option value="">Any priority</option>
          {Object.entries(priorityLabel).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </div>

      {q.error ? (
        <ErrorNote error={q.error} />
      ) : q.isPending ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : q.data.rows.length === 0 ? (
        <div className="rounded-xl border border-stone-200 bg-white">
          <Empty>{show === "open" ? "Nothing open. Nice work." : "No tasks match these filters."}</Empty>
        </div>
      ) : (
        <ul className={`divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white shadow-sm ${q.isFetching ? "opacity-60" : ""}`}>
          {q.data.rows.map((t) => (
            <li key={t.id} className="relative flex flex-wrap items-start gap-3 px-4 py-3 hover:bg-brand-50/40">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* after:inset-0 stretches the link over the row; the Start/Done buttons sit above it */}
                    <Link
                      to={`/tasks/${t.id}`}
                      className={`font-medium after:absolute after:inset-0 ${t.status === "done" || t.status === "cancelled" ? "text-stone-500" : ""}`}
                    >
                      {t.title}
                    </Link>
                    <Badge tone={taskStatusTone[t.status]}>{taskStatusLabel[t.status]}</Badge>
                    {(t.priority === "high" || t.priority === "urgent") && <Badge tone={priorityTone[t.priority]}>{priorityLabel[t.priority]}</Badge>}
                    {t.overdue && <Badge tone="red">Overdue</Badge>}
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-stone-500">
                    <span className="num">{t.ref_no}</span>
                    {scope !== "mine" && <span>For {t.assigned_to_name ?? "—"}</span>}
                    {scope === "mine" && t.assigned_by_name && <span>From {t.assigned_by_name}</span>}
                    <span>{t.branch_name}</span>
                    {t.due_on && (
                      <span className={`inline-flex items-center gap-1 ${t.overdue ? "font-medium text-red-700" : ""}`}>
                        <CalendarClock className="size-3.5" /> Due {formatDate(t.due_on)}
                      </span>
                    )}
                    {t.decision_ref_no && <span>Part of {t.decision_ref_no}</span>}
                  </p>
                </div>
                <TaskQuickActions task={t} />
            </li>
          ))}
        </ul>
      )}

      {total > TASK_PAGE && (
        <div className="flex items-center justify-end gap-2 text-sm text-stone-600">
          <span className="num">
            Page {page + 1} of {pages}
          </span>
          <button
            aria-label="Previous page"
            disabled={page === 0}
            onClick={() => update({ page: page - 1 > 0 ? String(page - 1) : "" })}
            className="rounded-lg border border-stone-300 bg-white p-1.5 hover:bg-stone-50 disabled:opacity-40"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            aria-label="Next page"
            disabled={page + 1 >= pages}
            onClick={() => update({ page: String(page + 1) })}
            className="rounded-lg border border-stone-300 bg-white p-1.5 hover:bg-stone-50 disabled:opacity-40"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}
