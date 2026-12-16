import { KeyRound } from "lucide-react";
import { Link } from "react-router";
import { useAccountsWithoutLogin } from "../../lib/queries";
import LoginAccess from "../employees/LoginAccess";
import { Badge, Card, QueryState } from "../ui";
import ShortList from "./ShortList";

export default function AccountsWithoutLogin() {
  const q = useAccountsWithoutLogin(true);

  return (
    <Card title="Approved, waiting for a login" icon={<KeyRound className="size-4" />} action={q.data && q.data.length > 0 && <Badge tone="amber">{q.data.length}</Badge>}>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="Every active employee has a login.">
        {(rows) => (
          <ShortList rows={rows}>
            {(e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <Link to={`/employees/${e.id}`} className="block truncate text-sm font-medium hover:underline">
                    {e.employee_name}
                  </Link>
                  <div className="text-xs text-stone-500">
                    {e.ref_no} · {e.position_title} · {e.branch_name}
                  </div>
                </div>
                <LoginAccess
                  compact
                  employeeId={e.id}
                  branchId={e.branch_id}
                  firstName={e.first_name}
                  hasLogin={false}
                  status="active"
                />
              </li>
            )}
          </ShortList>
        )}
      </QueryState>
    </Card>
  );
}
