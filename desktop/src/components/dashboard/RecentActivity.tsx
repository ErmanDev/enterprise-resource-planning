import { Activity } from "lucide-react";
import { describeActivity, timeAgo } from "../../lib/format";
import { useRecentActivity } from "../../lib/queries";
import { Card, QueryState } from "../ui";

export default function RecentActivity() {
  const q = useRecentActivity(true);

  return (
    <Card title="Recent activity" icon={<Activity className="size-4" />}>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No activity recorded yet.">
        {(rows) => (
          <ol className="space-y-2.5">
            {rows.map((a) => (
              <li key={a.id} className="flex gap-3 text-sm">
                <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-stone-300" aria-hidden />
                <div className="min-w-0 flex-1">
                  <span className="font-medium">{a.actor_name}</span>{" "}
                  <span className="text-stone-600">{describeActivity(a.action, a.table_name, a.changed_columns)}</span>
                  {a.actor_roles && <span className="block truncate text-xs text-stone-500" title={a.actor_roles}>as {a.actor_roles}</span>}
                </div>
                <time dateTime={a.occurred_at} className="shrink-0 text-xs text-stone-500">
                  {timeAgo(a.occurred_at)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </QueryState>
    </Card>
  );
}
