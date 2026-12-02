import { FileWarning } from "lucide-react";
import { docTypeLabel, formatDate } from "../../lib/format";
import { useExpiringDocuments } from "../../lib/queries";
import { Badge, Card, QueryState } from "../ui";

export default function ExpiringDocuments() {
  const q = useExpiringDocuments(true);

  return (
    <Card title="Expiring documents" icon={<FileWarning className="size-4" />}>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No documents expire in the next 30 days.">
        {(rows) => (
          <ul className="-my-2 divide-y divide-stone-100">
            {rows.map((d) => (
              <li key={d.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{d.employee_name}</div>
                  <div className="text-xs text-stone-500">
                    {docTypeLabel[d.doc_type] ?? d.doc_type} · {formatDate(d.expires_on)}
                  </div>
                </div>
                <Badge tone={d.days_left < 0 ? "red" : d.days_left <= 7 ? "amber" : "stone"}>
                  {d.days_left < 0 ? `Expired ${-d.days_left}d ago` : d.days_left === 0 ? "Expires today" : `${d.days_left}d left`}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </Card>
  );
}
