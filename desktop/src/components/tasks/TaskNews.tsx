import { Activity, X } from "lucide-react";
import { Link } from "react-router";
import { useAuth } from "../../lib/auth";
import { timeAgo } from "../../lib/format";
import { useAssignedNews, type TaskRow } from "../../lib/tasks";

const moves = { todo: "put back", in_progress: "started", done: "finished", cancelled: "cancelled" } as const;

/** "Mario started ...", "Ana finished ...". Always there for screen readers, so each change is read out. */
export function TaskNews({ news, onClear, className = "border-brand-200 bg-brand-50" }: { news: TaskRow[]; onClear: () => void; className?: string }) {
  return (
    <div role="status" className={news.length ? `flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${className}` : "sr-only"}>
      {news.length > 0 && (
        <>
          <Activity className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />
          <ul className="min-w-0 flex-1 space-y-1.5">
            {news.map((t) => (
              <li key={t.id}>
                <span className="font-medium">{t.moved!.created_by_name}</span> {moves[t.moved!.status_to ?? t.status]}{" "}
                <Link to={`/tasks/${t.id}`} className="font-medium text-brand-700 hover:underline">
                  {t.title}
                </Link>{" "}
                <span aria-hidden className="text-xs text-stone-600">
                  {timeAgo(t.moved!.created_at)}
                </span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onClear}
            aria-label="Hide these updates"
            className="cursor-pointer rounded-md p-1 text-stone-600 hover:bg-brand-100 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-brand-600"
          >
            <X className="size-4" />
          </button>
        </>
      )}
    </div>
  );
}

/** On every page: someone started or finished a task I gave them. Beside the sidebar, clear of the chat panel; stays until closed. */
export function AssignedTaskNews() {
  const { news, clear } = useAssignedNews(useAuth().profile?.employee_id);
  return (
    <div className="print:hidden">
      <TaskNews news={news} onClear={clear} className="fixed bottom-5 left-64 z-40 w-96 border-stone-200 bg-white shadow-[0_12px_40px_-8px_rgb(28_25_23/0.28)]" />
    </div>
  );
}
