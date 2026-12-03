import { CalendarClock, ScrollText } from "lucide-react";
import { Link } from "react-router";
import { categoryLabel, decisionStatusLabel, decisionStatusTone, useActiveDecisions } from "../../lib/decisions";
import { formatDate } from "../../lib/format";
import { Badge, Card, QueryState } from "../ui";

export default function OpenDecisions() {
  const q = useActiveDecisions(true);
  const overdue = q.data?.filter((d) => d.overdue).length ?? 0;

  return (
    <Card
      title="Open decisions"
      icon={<ScrollText className="size-4" />}
      action={
        <span className="flex items-center gap-2">
          {overdue > 0 && <Badge tone="red">{overdue} overdue</Badge>}
          <Link to="/decisions" className="text-xs font-medium text-brand-700 hover:underline">
            View all →
          </Link>
        </span>
      }
    >
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No open decisions.">
        {(rows) => (
          <ul className="-my-2 divide-y divide-stone-100">
            {rows.map((d) => (
              <li key={d.id} className="py-2.5">
                <Link to={`/decisions/${d.id}`} className="block hover:underline">
                  <span className="text-sm font-medium">{d.title}</span>
                </Link>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                  <Badge tone={decisionStatusTone[d.status]}>{decisionStatusLabel[d.status]}</Badge>
                  <span>{categoryLabel[d.category]}</span>
                  {d.owner_name && <span>· {d.owner_name}</span>}
                  {d.due_on && (
                    <span className={`inline-flex items-center gap-1 ${d.overdue ? "font-medium text-red-700" : ""}`}>
                      <CalendarClock className="size-3" /> {formatDate(d.due_on)}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Card>
  );
}
