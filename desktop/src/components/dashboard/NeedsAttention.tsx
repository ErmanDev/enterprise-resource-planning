import { BellRing } from "lucide-react";
import { Link } from "react-router";
import { useAuth } from "../../lib/auth";
import { useAttention } from "../../lib/comms";
import { Card, QueryState } from "../ui";

/** Announcements, messages and concerns, and equipment problems waiting on someone. */
export default function NeedsAttention() {
  const { can } = useAuth();
  const q = useAttention();
  const equipment = can("asset.view") || can("asset.manage");
  return (
    <Card title="Needs attention" icon={<BellRing className="size-4" />}>
      <QueryState query={q} isEmpty={() => false} empty="">
        {(a) => {
          const rows = [
            { n: a.announcements_to_ack, label: "announcements to acknowledge", to: "/communication", show: true },
            { n: a.unread_messages, label: "unread messages", to: "/communication?tab=messages", show: true },
            { n: a.concerns_to_review, label: "staff concerns waiting for an answer", to: "/communication?tab=concerns", show: can("concern.review") || can("concern.confidential") },
            { n: a.my_concerns_open, label: "of your concerns still open", to: "/communication?tab=concerns", show: a.my_concerns_open > 0 },
            { n: a.equipment_requests_to_decide, label: "equipment requests waiting for your decision", to: "/equipment?tab=reports", show: can("asset.approve") },
            { n: a.equipment_reports_open, label: "equipment reports still to do", to: "/equipment?tab=reports", show: equipment },
            { n: a.equipment_needing_repair, label: "pieces of equipment broken, missing or needing repair", to: "/equipment", show: equipment },
          ].filter((r) => r.show);
          return (
            <ul className="-my-2 divide-y divide-stone-100">
              {rows.map((r) => (
                <li key={r.label} className="flex items-center gap-3 py-2.5 text-sm">
                  <span className={`num w-8 text-right text-lg font-semibold ${r.n ? "text-brand-700" : "text-stone-400"}`}>{r.n}</span>
                  <Link to={r.to} className="hover:underline">
                    {r.label}
                  </Link>
                </li>
              ))}
            </ul>
          );
        }}
      </QueryState>
    </Card>
  );
}
