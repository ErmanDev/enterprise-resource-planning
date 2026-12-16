import { FileWarning } from "lucide-react";
import { Link } from "react-router";
import { docTypeLabel, formatDate } from "../../lib/format";
import { useExpiringDocuments } from "../../lib/queries";
import { Badge, Card, QueryState } from "../ui";
import ShortList from "./ShortList";

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

export default function ExpiringDocuments() {
  const q = useExpiringDocuments(true);
  const expired = q.data?.filter((d) => d.days_left < 0).length ?? 0;

  return (
    <Card title="Expiring documents" icon={<FileWarning className="size-4" />} action={expired > 0 && <Badge tone="red">{expired} expired</Badge>}>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No documents expire in the next 30 days.">
        {(rows) => (
          <ShortList rows={rows}>
            {(d) => (
              <li key={d.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <Link to={`/employees/${d.employee_id}?tab=documents`} className="block truncate text-sm font-medium hover:underline">
                    {d.employee_name}
                  </Link>
                  <div className="text-xs text-stone-500">
                    {docTypeLabel[d.doc_type] ?? d.doc_type} · {formatDate(d.expires_on)}
                  </div>
                </div>
                <Badge tone={d.days_left < 0 ? "red" : d.days_left <= 7 ? "amber" : "stone"}>
                  {d.days_left < 0 ? `Expired ${days(-d.days_left)} ago` : d.days_left === 0 ? "Expires today" : `${days(d.days_left)} left`}
                </Badge>
              </li>
            )}
          </ShortList>
        )}
      </QueryState>
    </Card>
  );
}
