import { ArrowLeft, KeyRound } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import DocumentsTab from "../components/employees/DocumentsTab";
import LoginAccess from "../components/employees/LoginAccess";
import OverviewTab from "../components/employees/OverviewTab";
import RequestActions from "../components/employees/RequestActions";
import RequestsTab from "../components/employees/RequestsTab";
import RestrictedTab from "../components/employees/RestrictedTab";
import RolesTab from "../components/employees/RolesTab";
import StatusBadge from "../components/employees/StatusBadge";
import { Empty, ErrorNote, Spinner } from "../components/ui";
import { useEmployee } from "../lib/employees";

const tabs = [
  { key: "overview", label: "Overview" },
  { key: "roles", label: "Roles" },
  { key: "requests", label: "Requests" },
  { key: "documents", label: "Documents" },
  { key: "restricted", label: "Restricted HR" },
] as const;
type TabKey = (typeof tabs)[number]["key"];

export default function EmployeeProfile() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (tabs.find((t) => t.key === params.get("tab"))?.key ?? "overview") as TabKey;
  const q = useEmployee(id);

  if (q.isPending) {
    return (
      <div className="flex justify-center p-10">
        <Spinner />
      </div>
    );
  }
  if (q.error) return <div className="p-6"><ErrorNote error={q.error} /></div>;
  const e = q.data;
  if (!e) {
    return (
      <div className="p-6">
        <Empty>This employee doesn't exist or isn't visible to you.</Empty>
      </div>
    );
  }

  const initials = `${e.first_name[0] ?? ""}${e.last_name[0] ?? ""}`;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <Link to="/employees" className="inline-flex items-center gap-1 text-sm text-stone-500 hover:text-stone-800">
        <ArrowLeft className="size-4" /> Employees
      </Link>

      <header className="flex flex-wrap items-start gap-4 rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
        <div className="flex size-14 items-center justify-center rounded-full bg-brand-100 text-lg font-semibold text-brand-700">
          {initials}
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold">{e.full_name}</h1>
              <StatusBadge status={e.status} />
              {e.status === "active" && !e.has_login && (
                <span className="inline-flex items-center gap-1 text-xs text-brand-700">
                  <KeyRound className="size-3.5" /> No login yet
                </span>
              )}
            </div>
            <p className="text-sm text-stone-500">
              <span className="num">{e.ref_no}</span> · {e.position_title} · {e.branch_name}
              {e.roles.length > 0 && <> · {e.roles.join(", ")}</>}
            </p>
          </div>
          <RequestActions employee={e} />
          <LoginAccess
            employeeId={e.id}
            branchId={e.branch_id}
            firstName={e.first_name}
            hasLogin={e.has_login}
            status={e.status}
          />
        </div>
      </header>

      <div className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <nav className="flex gap-1 overflow-x-auto border-b border-stone-200 px-3" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setParams({ tab: t.key }, { replace: true })}
              className={`-mb-px border-b-2 px-3 py-2.5 text-sm whitespace-nowrap ${
                tab === t.key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-stone-600 hover:text-stone-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="p-5" role="tabpanel">
          {tab === "overview" && <OverviewTab employee={e} />}
          {tab === "roles" && <RolesTab employee={e} />}
          {tab === "requests" && <RequestsTab employee={e} />}
          {tab === "documents" && <DocumentsTab employee={e} />}
          {tab === "restricted" && <RestrictedTab key={e.id} employee={e} />}
        </div>
      </div>
    </div>
  );
}
