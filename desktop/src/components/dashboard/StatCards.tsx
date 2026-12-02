import { ClipboardCheck, FileWarning, KeyRound, UserPlus, Users, UserX } from "lucide-react";
import type { ComponentType } from "react";
import { formatInt } from "../../lib/format";
import { useDashboardCounts } from "../../lib/queries";
import { ErrorNote, Spinner } from "../ui";

interface Stat {
  label: string;
  value: number;
  icon: ComponentType<{ className?: string }>;
  /** Highlight when the value needs attention (> 0). */
  alert?: boolean;
}

export default function StatCards() {
  const q = useDashboardCounts(true);

  if (q.isPending) {
    return (
      <div className="flex h-24 items-center justify-center rounded-xl border border-stone-200 bg-white">
        <Spinner />
      </div>
    );
  }
  if (q.error) return <ErrorNote error={q.error} />;

  const c = q.data;
  const stats: Stat[] = [
    { label: "Active employees", value: c.employees_active, icon: Users },
    { label: "Pending approvals", value: c.requests_pending, icon: ClipboardCheck, alert: true },
    { label: "Awaiting account approval", value: c.employees_pending, icon: UserPlus, alert: true },
    { label: "Suspended", value: c.employees_suspended, icon: UserX, alert: true },
    { label: "Documents expiring (30 days)", value: c.documents_expiring, icon: FileWarning, alert: true },
    { label: "Approved, no login yet", value: c.accounts_without_login, icon: KeyRound, alert: true },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
      {stats.map((s) => {
        const hot = s.alert && s.value > 0;
        return (
          <div
            key={s.label}
            className={`rounded-xl border bg-white p-4 shadow-sm ${hot ? "border-brand-200" : "border-stone-200"}`}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-stone-500">{s.label}</span>
              <s.icon className={`size-4 ${hot ? "text-brand-600" : "text-stone-400"}`} />
            </div>
            <div className={`num mt-2 text-2xl font-semibold ${hot ? "text-brand-700" : "text-stone-900"}`}>
              {formatInt(s.value)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
