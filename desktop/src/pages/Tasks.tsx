import { Pager } from "../components/Pager";
import { CalendarClock, ListChecks, MessageSquareText, Plus, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button, Input, Select } from "../components/form";
import TaskForm from "../components/tasks/TaskForm";
import { TaskNews } from "../components/tasks/TaskNews";
import TaskQuickActions from "../components/tasks/TaskQuickActions";
import { TaskStatusNow } from "../components/tasks/TaskStatus";
import { Tabs } from "../components/Tabs";
import { Badge, Empty, ErrorNote, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, formatInt, timeAgo } from "../lib/format";
import {
  priorityLabel,
  priorityTone,
  useTaskCounts,
  useTaskNews,
  useTasks,
  type TaskFilters,
  type TaskPriority,
} from "../lib/tasks";
import { PAGE_SIZE } from "../lib/paging";

const shows: { key: TaskFilters["show"]; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "todo", label: "To do" },
  { key: "in_progress", label: "In progress" },
  { key: "overdue", label: "Overdue" },
  { key: "done", label: "Finished" },
  { key: "all", label: "All" },
];
const nothing: Record<TaskFilters["show"], string> = {
  open: "Nothing open. Nice work.",
  todo: "Nothing waiting to be started.",
  in_progress: "Nobody is working on a task right now.",
  overdue: "Nothing overdue.",
  done: "No finished tasks yet.",
  all: "No tasks yet.",
};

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
  const show = shows.find((s) => s.key === params.get("show"))?.key ?? "open";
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

  const filters = { scope, priority, search, me: profile?.employee_id };
  const q = useTasks({ ...filters, show, page });
  const counts = useTaskCounts(filters).data;
  const { news, clear } = useTaskNews(q, JSON.stringify([filters, show, page]), scope !== "mine");
  void q.dataUpdatedAt; // reading it re-renders on every check, so "now" becomes "2 minutes ago"
  const total = q.data?.total ?? 0;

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
          <Button
            onClick={() => update({ new: "1" })}
            variant="primary"
          >
            <Plus className="size-4" /> Assign task
          </Button>
        )}
      </header>

      {assigning && (
        <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold">Assign a task</h2>
          <TaskForm onSaved={(id) => navigate(`/tasks/${id}`)} onCancel={() => update({ new: "" })} />
        </section>
      )}

      <Tabs tabs={visible} tab={scope} onTab={(key) => update({ scope: key === "mine" ? "" : key, page: "" })} />

      <div className="flex flex-wrap gap-2 rounded-xl border border-stone-200 bg-white p-3 shadow-sm">
        <div role="group" aria-label="Show" className="flex w-full flex-wrap gap-1">
          {shows.map((s) => {
            const count = counts && s.key in counts ? counts[s.key as keyof typeof counts] : null;
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={show === s.key}
                onClick={() => update({ show: s.key === "open" ? "" : s.key, page: "" })}
                className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-brand-600 ${
                  show === s.key ? "bg-brand-600 font-medium text-white" : "text-stone-700 hover:bg-stone-100"
                }`}
              >
                {s.label}
                {count !== null && (
                  <span className={`num font-semibold ${show === s.key ? "text-white" : s.key === "overdue" && count > 0 ? "text-red-700" : "text-stone-500"}`}>{formatInt(count)}</span>
                )}
              </button>
            );
          })}
        </div>
        <label className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-stone-500" />
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search task, TASK number or person"
            aria-label="Search tasks"
            className="pl-9!"
          />
        </label>
        <Select aria-label="Priority" value={priority} onChange={(e) => update({ priority: e.target.value, page: "" })} className="w-auto!">
          <option value="">Any priority</option>
          {Object.entries(priorityLabel).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </div>

      {/* Tasks I assigned are announced on every page (see Layout); here, the rest of the team's. */}
      <TaskNews news={news.filter((t) => t.assigned_by !== filters.me)} onClear={clear} />

      {q.error && <ErrorNote error={q.error} />}
      {/* A failed check keeps the last list on screen, under the error. */}
      {!q.data ? (
        q.isPending && (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
        )
      ) : q.data.rows.length === 0 ? (
        <div className="rounded-xl border border-stone-200 bg-white">
          <Empty>{search || priority ? "No tasks match these filters." : nothing[show]}</Empty>
        </div>
      ) : (
        <ul className={`divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white shadow-sm transition-opacity duration-200 ${q.isPlaceholderData ? "opacity-60" : ""}`}>
          {q.data.rows.map((t) => (
            <li key={t.id} className={`relative flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3 hover:bg-brand-50/40 ${news.some((n) => n.id === t.id) ? "just-moved" : ""}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* after:inset-0 stretches the link over the row; the Start/Done buttons sit above it */}
                    <Link
                      to={`/tasks/${t.id}`}
                      className={`font-medium after:absolute after:inset-0 ${t.status === "done" || t.status === "cancelled" ? "text-stone-500" : ""}`}
                    >
                      {t.title}
                    </Link>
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
                  {t.noted?.note && (
                    <p className="mt-1.5 flex items-start gap-1.5 text-sm text-stone-700">
                      <MessageSquareText className="mt-0.5 size-3.5 shrink-0 text-stone-500" aria-label="Last note" />
                      <span className="line-clamp-2 min-w-0">
                        {t.noted.note} <span className="text-xs whitespace-nowrap text-stone-500">{t.noted.created_by_name}, {timeAgo(t.noted.created_at)}</span>
                      </span>
                    </p>
                  )}
                </div>
                <TaskStatusNow t={t} />
                <TaskQuickActions task={t} />
            </li>
          ))}
        </ul>
      )}

      <Pager page={page} total={total} size={PAGE_SIZE} onPage={(p) => update({ page: p > 0 ? String(p) : "" })} />
    </div>
  );
}
