import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { hr } from "./supabase";
import { onSyncStatus, save, syncStatus, waiting } from "./outbox";
import { PAGE_SIZE } from "./paging";

export type TaskPriority = "low" | "normal" | "high" | "urgent";
export type TaskStatus = "todo" | "in_progress" | "done" | "cancelled";

export const priorityLabel: Record<TaskPriority, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };
export const priorityTone = { low: "stone", normal: "stone", high: "amber", urgent: "red" } as const;
export const taskStatusLabel: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
  cancelled: "Cancelled",
};
export const taskStatusTone = { todo: "amber", in_progress: "blue", done: "green", cancelled: "stone" } as const;

export interface TaskRow {
  id: string;
  ref_no: string;
  title: string;
  details: string | null;
  assigned_to: string;
  assigned_to_name: string | null;
  assigned_to_position: string | null;
  assigned_by: string | null;
  assigned_by_name: string | null;
  branch_id: string | null;
  branch_name: string;
  decision_id: string | null;
  decision_ref_no: string | null;
  decision_title: string | null;
  priority: TaskPriority;
  due_on: string | null;
  status: TaskStatus;
  completed_at: string | null;
  created_at: string;
  overdue: boolean;
  update_count: number;
  /** The last status change; null when it was never started. */
  moved: TaskMark | null;
  /** The last note someone wrote. */
  noted: TaskMark | null;
}

export type TaskMark = Pick<TaskUpdate, "note" | "status_to" | "created_at" | "created_by_name">;

export interface TaskUpdate {
  id: string;
  task_id: string;
  note: string | null;
  status_from: TaskStatus | null;
  status_to: TaskStatus | null;
  created_at: string;
  created_by_name: string;
}

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

/** Progress arrives by itself (lib/live.ts); this catches a missed ping, and other people's tasks on the Team tab. */
const LIVE = { refetchInterval: 15_000, refetchOnWindowFocus: "always" } as const;
const OPEN: TaskStatus[] = ["todo", "in_progress"];

// Each task with its last status change and last note (one of each per task, newest first).
const MARK = "v_task_updates(note,status_to,created_at,created_by_name)";
const tasksWithProgress = (count?: "exact") =>
  hr()
    .from("v_tasks")
    .select(`*, moved:${MARK}, noted:${MARK}`, { count })
    .not("moved.status_to", "is", null)
    .order("created_at", { referencedTable: "moved", ascending: false })
    .limit(1, { referencedTable: "moved" })
    .not("noted.note", "is", null)
    .order("created_at", { referencedTable: "noted", ascending: false })
    .limit(1, { referencedTable: "noted" });
type RawTask = Omit<TaskRow, "moved" | "noted"> & { moved: TaskMark[]; noted: TaskMark[] };
const toTask = (t: RawTask): TaskRow => ({ ...t, moved: t.moved[0] ?? null, noted: t.noted[0] ?? null });
const toTasks = (data: unknown) => ((data ?? []) as RawTask[]).map(toTask);

export interface TaskFilters {
  scope: "mine" | "assigned" | "team";
  show: "open" | "todo" | "in_progress" | "overdue" | "done" | "all";
  priority: TaskPriority | "";
  search: string;
  page: number;
  me: string | undefined;
}

interface Filterable {
  eq(column: string, value: string): Filterable;
  or(filters: string): Filterable;
}
/** Whose tasks, which priority and the search: the same for the list and its counts. */
function narrow<Q>(query: Q, f: Omit<TaskFilters, "show" | "page">): Q {
  let q = query as Filterable;
  if (f.scope === "mine") q = q.eq("assigned_to", f.me!);
  if (f.scope === "assigned") q = q.eq("assigned_by", f.me!);
  if (f.priority) q = q.eq("priority", f.priority);
  const term = f.search.trim().replace(/[%,()"\\*]/g, " ").replace(/\s+/g, " ").trim();
  const like = `"%${term}%"`;
  if (term) q = q.or(`title.ilike.${like},ref_no.ilike.${like},assigned_to_name.ilike.${like}`);
  return q as Q;
}

export const useTasks = (f: TaskFilters) =>
  useQuery({
    queryKey: ["tasks", "list", f],
    enabled: Boolean(f.me),
    placeholderData: keepPreviousData,
    ...LIVE,
    queryFn: async () => {
      let q = narrow(tasksWithProgress("exact"), f);
      if (f.show === "done") q = q.in("status", ["done", "cancelled"]).order("completed_at", { ascending: false, nullsFirst: false });
      else if (f.show !== "all") q = q.in("status", f.show === "todo" || f.show === "in_progress" ? [f.show] : OPEN).order("due_on", { ascending: true, nullsFirst: false });
      if (f.show === "overdue") q = q.eq("overdue", true);
      const res = await q.order("created_at", { ascending: false }).order("id").range(f.page * PAGE_SIZE, f.page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: toTasks(res.data), total: res.count ?? 0 };
    },
  });

/** How many are open, to do, in progress and overdue, for the same people and search as the list. Finished ones aren't counted: they only grow. */
export const useTaskCounts = ({ scope, priority, search, me }: Omit<TaskFilters, "show" | "page">) =>
  useQuery({
    queryKey: ["tasks", "counts", scope, priority, search, me],
    enabled: Boolean(me),
    placeholderData: keepPreviousData,
    ...LIVE,
    queryFn: async () => {
      const count = () => narrow(hr().from("v_tasks").select("id", { count: "exact", head: true }), { scope, priority, search, me });
      const [todo, doing, overdue] = await Promise.all([count().eq("status", "todo"), count().eq("status", "in_progress"), count().in("status", OPEN).eq("overdue", true)]);
      const error = todo.error ?? doing.error ?? overdue.error;
      if (error) throw new Error(error.message);
      return { open: (todo.count ?? 0) + (doing.count ?? 0), todo: todo.count ?? 0, in_progress: doing.count ?? 0, overdue: overdue.count ?? 0 };
    },
  });

/**
 * What moved while this list was on screen: "Ana started ...", "Pedro finished ...".
 * A finished task leaves the open list, so the ones that disappeared are looked up too.
 */
export function useTaskNews(q: { data?: { rows: TaskRow[] }; isPlaceholderData: boolean }, listKey: string, enabled: boolean) {
  const seen = useRef<{ key: string; rows: Map<string, TaskRow> } | null>(null);
  const [news, setNews] = useState<TaskRow[]>([]);
  useEffect(() => {
    if (!q.data || q.isPlaceholderData) return;
    const rows = new Map(q.data.rows.map((t) => [t.id, t]));
    const before = seen.current?.key === listKey ? seen.current.rows : null;
    seen.current = { key: listKey, rows };
    if (!before || !enabled) {
      setNews([]);
      return;
    }
    const add = (tasks: TaskRow[]) => {
      const moved = tasks.filter((t) => t.moved && t.moved.created_at > (before.get(t.id)?.moved?.created_at ?? ""));
      if (moved.length && seen.current?.key === listKey) {
        setNews((cur) =>
          [...moved, ...cur.filter((t) => !moved.some((m) => m.id === t.id))].sort((a, b) => b.moved!.created_at.localeCompare(a.moved!.created_at)).slice(0, 3),
        );
      }
    };
    add(q.data.rows.filter((t) => before.has(t.id)));
    const gone = [...before.keys()].filter((id) => !rows.has(id));
    if (gone.length) void tasksWithProgress().in("id", gone).then((res) => add(toTasks(res.data)));
  }, [q.data, q.isPlaceholderData, listKey, enabled]);
  return { news, clear: () => setNews([]) };
}

/** Tasks I gave to others that were started, finished or cancelled by someone else, newest first: those since the app last showed them. */
export function useAssignedNews(me: string | undefined) {
  const q = useQuery({
    queryKey: ["tasks", "moved", me],
    enabled: Boolean(me),
    ...LIVE,
    queryFn: async () => {
      const latest = unwrap<{ id: string }[]>(
        await hr().from("tasks").select("id").eq("assigned_by", me!).neq("assigned_to", me!).neq("updated_by", me!).order("updated_at", { ascending: false }).limit(10),
      );
      if (!latest.length) return [];
      return unwrap<RawTask[]>(await tasksWithProgress().in("id", latest.map((t) => t.id))).map(toTask);
    },
  });
  void q.dataUpdatedAt; // keeps "2 minutes ago" right
  const seen = useRef<string | null>(null);
  const [news, setNews] = useState<TaskRow[]>([]);
  useEffect(() => {
    if (!q.data) return;
    const since = seen.current;
    const moved = q.data.filter((t) => t.moved).sort((a, b) => b.moved!.created_at.localeCompare(a.moved!.created_at));
    seen.current = moved[0]?.moved?.created_at ?? since ?? "";
    if (since === null) return; // the first look: nothing to compare with yet
    const fresh = moved.filter((t) => t.moved!.created_at > since);
    if (fresh.length) setNews((cur) => [...fresh, ...cur.filter((t) => !fresh.some((f) => f.id === t.id))].slice(0, 3));
  }, [q.data]);
  return { news, clear: () => setNews([]) };
}

/** The status I set on this task that is still on this computer, waiting for a connection. */
export function useWaitingStatus(taskId: string): TaskStatus | null {
  useSyncExternalStore(onSyncStatus, syncStatus);
  const op = waiting("hr.update_task").filter((o) => o.args.p_task_id === taskId && o.args.p_status).pop();
  return (op?.args.p_status as TaskStatus | undefined) ?? null;
}

export const useTask = (id: string | undefined) =>
  useQuery({
    queryKey: ["tasks", "one", id],
    enabled: Boolean(id),
    ...LIVE,
    queryFn: async () => {
      const t = unwrap<RawTask | null>(await tasksWithProgress().eq("id", id!).maybeSingle());
      return t && toTask(t);
    },
  });

export const useTaskUpdates = (id: string | undefined) =>
  useQuery({
    queryKey: ["tasks", "updates", id],
    enabled: Boolean(id),
    ...LIVE,
    queryFn: async () =>
      unwrap<TaskUpdate[]>(await hr().from("v_task_updates").select("*").eq("task_id", id!).order("created_at")),
  });

/** Open tasks for the dashboard: mine, or (team = true) overdue ones I can see as a manager. */
export const useOpenTasks = (opts: { me: string | undefined; team: boolean; enabled: boolean }) =>
  useQuery({
    queryKey: ["tasks", "open", opts.team ? "team" : "mine", opts.me],
    enabled: opts.enabled && Boolean(opts.me),
    ...LIVE,
    queryFn: async () => {
      let q = tasksWithProgress().in("status", OPEN);
      q = opts.team ? q.eq("overdue", true).neq("assigned_to", opts.me!) : q.eq("assigned_to", opts.me!);
      return unwrap<RawTask[]>(await q.order("due_on", { ascending: true, nullsFirst: false }).limit(8)).map(toTask);
    },
  });

export interface TaskInput {
  title: string;
  details: string | null;
  assigned_to: string;
  priority: TaskPriority;
  due_on: string | null;
  decision_id: string | null;
}

export const useSaveTask = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { id?: string; values: TaskInput }) =>
      a.id
        ? unwrap<{ id: string }>(await hr().from("tasks").update(a.values).eq("id", a.id).select("id").single())
        : unwrap<{ id: string }>(await hr().from("tasks").insert(a.values).select("id").single()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
};

export const useUpdateTask = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { taskId: string; note?: string | null; status?: TaskStatus | null }) =>
      unwrap(await save("hr.update_task", { p_task_id: a.taskId, p_note: a.note?.trim() || null, p_status: a.status ?? null }, a.status ? `Task ${a.status.replace(/_/g, " ")}` : "Task note")),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks"] }),
  });
};
