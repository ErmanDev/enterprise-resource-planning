import { Activity } from "lucide-react";
import { Link } from "react-router";
import { activityFeed, type ActivityEntry } from "../../lib/activity";
import { useAuth } from "../../lib/auth";
import { formatDate, formatTime, timeAgo } from "../../lib/format";
import { ACTIVITY_ROWS, useRecentActivity } from "../../lib/queries";
import { Card, QueryState } from "../ui";

const SHOWN = 6;
const NAMED = 2;

export default function RecentActivity() {
  const q = useRecentActivity(true);

  return (
    <Card
      title="Recent activity"
      icon={<Activity className="size-4" />}
      action={
        <Link to="/audit" className="text-xs font-medium text-brand-700 hover:underline">
          View all →
        </Link>
      }
    >
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No activity recorded yet.">
        {(rows) => (
          <ol className="-my-2 divide-y divide-stone-100">
            {activityFeed(rows, SHOWN, rows.length === ACTIVITY_ROWS).map((a) => (
              <ActivityLine key={a.id} a={a} />
            ))}
          </ol>
        )}
      </QueryState>
    </Card>
  );
}

function ActivityLine({ a }: { a: ActivityEntry }) {
  const { can } = useAuth();
  const mayOpen = { tasks: true, employees: can("hr.employee.view"), decisions: can("decision.view") };
  const more = a.subjects.length - NAMED;
  const subject = a.subjects.slice(0, NAMED).join(", ") + (more > 0 ? ` and ${more} more` : "");
  return (
    <li className="flex items-start gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-stone-600">
          <span className="font-medium text-stone-900">{a.who}</span> {a.text}
        </p>
        {/* A long title is cut short; the role always shows. */}
        <p className="flex gap-1 text-xs text-stone-500">
          {subject && (
            <span className="truncate text-stone-700" title={a.subjects.join(", ")}>
              {a.link && mayOpen[a.link.page] ? (
                <Link to={`/${a.link.page}/${a.link.id}`} className="hover:underline">
                  {subject}
                </Link>
              ) : (
                subject
              )}
            </span>
          )}
          {subject && a.role && <span aria-hidden>·</span>}
          {a.role && <span className="shrink-0">{a.role}</span>}
        </p>
      </div>
      <time dateTime={a.at} title={`${formatDate(a.at)}, ${formatTime(a.at)}`} className="num mt-0.5 shrink-0 text-xs text-stone-500">
        {timeAgo(a.at)}
      </time>
    </li>
  );
}
