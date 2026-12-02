import { KeyRound } from "lucide-react";
import { useAccountsWithoutLogin } from "../../lib/queries";
import { Card, QueryState } from "../ui";

export default function AccountsWithoutLogin() {
  const q = useAccountsWithoutLogin(true);

  return (
    <Card title="Approved, waiting for a login" icon={<KeyRound className="size-4" />}>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="Every active employee has a login.">
        {(rows) => (
          <>
            <ul className="-my-2 divide-y divide-stone-100">
              {rows.map((e) => (
                <li key={e.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{e.employee_name}</div>
                    <div className="text-xs text-stone-500">
                      {e.ref_no} · {e.position_title} · {e.branch_name}
                    </div>
                  </div>
                  <span className="text-xs text-stone-500">{e.email ?? e.mobile}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-stone-500">
              Sending login invites comes with the employee screens. For now, invite them from the Supabase dashboard.
            </p>
          </>
        )}
      </QueryState>
    </Card>
  );
}
