import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { hr } from "./supabase";
import { save } from "./outbox";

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
}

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

export const TASK_PAGE = 25;

export interface TaskFilters {
  scope: "mine" | "assigned" | "team";
  show: "open" | "done" | "all";
  priority: TaskPriority | "";
  search: string;
  page: number;
  me: string | undefined;
}

export const useTasks = (f: TaskFilters) =>
  useQuery({
    queryKey: ["tasks", "list", f],
    enabled: Boolean(f.me),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = hr().from("v_tasks").select("*", { count: "exact" });
      if (f.scope === "mine") q = q.eq("assigned_to", f.me!);
      if (f.scope === "assigned") q = q.eq("assigned_by", f.me!);
      if (f.show === "open") {
        q = q.in("status", ["todo", "in_progress"]).order("due_on", { ascending: true, nullsFirst: false });
      } else if (f.show === "done") {
        q = q.in("status", ["done", "cancelled"]).order("completed_at", { ascending: false, nullsFirst: false });
      }
      q = q.order("created_at", { ascending: false }).range(f.page * TASK_PAGE, f.page * TASK_PAGE + TASK_PAGE - 1);
      if (f.priority) q = q.eq("priority", f.priority);
      const term = f.search.trim().replace(/[%,()"\\*]/g, " ").replace(/\s+/g, " ").trim();
      if (term) {
        const like = `"%${term}%"`;
        q = q.or(`title.ilike.${like},ref_no.ilike.${like},assigned_to_name.ilike.${like}`);
      }
      const res = await q;
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as TaskRow[], total: res.count ?? 0 };
    },
  });

export const useTask = (id: string | undefined) =>
  useQuery({
    queryKey: ["tasks", "one", id],
    enabled: Boolean(id),
    queryFn: async () => unwrap<TaskRow | null>(await hr().from("v_tasks").select("*").eq("id", id!).maybeSingle()),
  });

export const useTaskUpdates = (id: string | undefined) =>
  useQuery({
    queryKey: ["tasks", "updates", id],
    enabled: Boolean(id),
    queryFn: async () =>
      unwrap<TaskUpdate[]>(await hr().from("v_task_updates").select("*").eq("task_id", id!).order("created_at")),
  });

/** Open tasks for the dashboard: mine, or (team = true) overdue ones I can see as a manager. */
export const useOpenTasks = (opts: { me: string | undefined; team: boolean; enabled: boolean }) =>
  useQuery({
    queryKey: ["tasks", "open", opts.team ? "team" : "mine", opts.me],
    enabled: opts.enabled && Boolean(opts.me),
    refetchInterval: 60_000,
    queryFn: async () => {
      let q = hr().from("v_tasks").select("*").in("status", ["todo", "in_progress"]);
      q = opts.team ? q.lt("due_on", new Date().toISOString().slice(0, 10)).neq("assigned_to", opts.me!) : q.eq("assigned_to", opts.me!);
      return unwrap<TaskRow[]>(await q.order("due_on", { ascending: true, nullsFirst: false }).limit(8));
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
