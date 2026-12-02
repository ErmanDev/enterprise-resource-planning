import { Building2 } from "lucide-react";
import { formatInt } from "../../lib/format";
import { useHeadcount } from "../../lib/queries";
import type { HeadcountRow } from "../../lib/types";
import { Card, QueryState } from "../ui";

interface BranchTotals {
  name: string;
  active: number;
  pending: number;
  suspended: number;
}

function summarize(rows: HeadcountRow[]): BranchTotals[] {
  const byBranch = new Map<string, BranchTotals>();
  for (const r of rows) {
    const key = r.branch_id ?? "head-office";
    const t = byBranch.get(key) ?? { name: r.branch_name, active: 0, pending: 0, suspended: 0 };
    if (r.status === "active") t.active += r.employees;
    if (r.status === "pending") t.pending += r.employees;
    if (r.status === "suspended") t.suspended += r.employees;
    byBranch.set(key, t);
  }
  return [...byBranch.values()]
    .filter((t) => t.active + t.pending + t.suspended > 0)
    .sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
}

export default function Headcount() {
  const q = useHeadcount(true);

  return (
    <Card title="Headcount by branch" icon={<Building2 className="size-4" />}>
      <QueryState query={q} isEmpty={(d) => summarize(d).length === 0} empty="No employees yet.">
        {(rows) => {
          const totals = summarize(rows);
          const max = Math.max(...totals.map((t) => t.active + t.pending + t.suspended), 1);
          return (
            <ul className="space-y-3">
              {totals.map((t) => (
                <li key={t.name}>
                  <div className="mb-1 flex items-baseline justify-between text-sm">
                    <span className="font-medium">{t.name}</span>
                    <span className="num text-stone-600">
                      {formatInt(t.active)}
                      {t.pending > 0 && <span className="text-brand-700"> +{t.pending} pending</span>}
                      {t.suspended > 0 && <span className="text-red-600"> · {t.suspended} suspended</span>}
                    </span>
                  </div>
                  <div className="flex h-2 overflow-hidden rounded-full bg-stone-100" aria-hidden>
                    <div className="bg-brand-500" style={{ width: `${(t.active / max) * 100}%` }} />
                    <div className="bg-brand-200" style={{ width: `${(t.pending / max) * 100}%` }} />
                    <div className="bg-red-300" style={{ width: `${(t.suspended / max) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          );
        }}
      </QueryState>
    </Card>
  );
}
