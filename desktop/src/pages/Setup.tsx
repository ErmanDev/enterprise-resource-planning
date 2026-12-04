import { Building2 } from "lucide-react";
import { Navigate, useSearchParams } from "react-router";
import BranchesTab from "../components/setup/BranchesTab";
import DepartmentsTab from "../components/setup/DepartmentsTab";
import LocationsTab from "../components/setup/LocationsTab";
import RolesTab from "../components/setup/RolesTab";
import { useAuth } from "../lib/auth";

export default function Setup() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();

  const tabs = [
    { key: "branches", label: "Branches", show: can("core.config.manage") },
    { key: "departments", label: "Departments", show: can("core.config.manage") },
    { key: "locations", label: "Stock locations", show: can("inventory.location.manage") },
    { key: "roles", label: "Roles & permissions", show: can("hr.role.manage") },
  ].filter((t) => t.show);

  if (tabs.length === 0) return <Navigate to="/" replace />;
  const tab = tabs.find((t) => t.key === params.get("tab"))?.key ?? tabs[0].key;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Building2 className="size-6 text-stone-500" /> Branches & setup
        </h1>
        <p className="text-sm text-stone-500">How the business is organized: branches, departments, stock locations and who can do what.</p>
      </header>

      <nav className="flex gap-1 border-b border-stone-200">
        {tabs.map((t) => (
          <button
            key={t.key}
            aria-current={tab === t.key || undefined}
            onClick={() => setParams({ tab: t.key }, { replace: true })}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm ${
              tab === t.key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-stone-600 hover:text-stone-900"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div>
        {tab === "branches" && <BranchesTab />}
        {tab === "departments" && <DepartmentsTab />}
        {tab === "locations" && <LocationsTab />}
        {tab === "roles" && <RolesTab />}
      </div>
    </div>
  );
}
