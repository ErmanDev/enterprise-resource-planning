import { History, Boxes, Building2, Calculator, CalendarCheck, ChartNoAxesColumn, ClipboardCheck, ClipboardList, Egg, HandCoins, KeyRound, LayoutDashboard, ListChecks, LogOut, Megaphone, Package, Receipt, Route, ScrollText, ShoppingCart, Store, Truck, Users, Wallet, Wrench } from "lucide-react";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import logo from "../assets/logo.jpg";
import { usePendingCount } from "../lib/approvals";
import { useAuth } from "../lib/auth";
import { syncStatus } from "../lib/outbox";
import { Select } from "./form";
import SyncStatus from "./SyncStatus";

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  ready: boolean;
  visible: boolean;
  badge?: number;
}

export default function Layout() {
  const { profile, signOut, can, canGlobally, roles, role } = useAuth();
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);

  // Move focus to the new page's heading so screen readers announce the page change.
  useEffect(() => {
    const h1 = main.current?.querySelector("h1");
    if (!h1) return;
    h1.tabIndex = -1;
    h1.focus({ preventScroll: true });
  }, [pathname]);
  const isApprover = can("hr.request.approve");
  const pending = usePendingCount(isApprover);

  const items: NavItem[] = [
    { to: "/", label: "Dashboard", icon: LayoutDashboard, ready: true, visible: true },
    { to: "/employees", label: "Employees", icon: Users, ready: true, visible: can("hr.employee.view") },
    {
      to: "/approvals",
      label: "Approvals",
      icon: ClipboardCheck,
      ready: true,
      visible: isApprover || can("hr.request.view") || can("hr.request.submit"),
      badge: isApprover ? pending.data : undefined,
    },
    { to: "/tasks", label: "Tasks", icon: ListChecks, ready: true, visible: true },
    { to: "/attendance", label: "Attendance", icon: CalendarCheck, ready: true, visible: true },
    { to: "/decisions", label: "Decisions", icon: ScrollText, ready: true, visible: true },
    { to: "/products", label: "Products & prices", icon: Package, ready: true, visible: true },
    { to: "/stock", label: "Stock", icon: Boxes, ready: true, visible: can("stock.view") },
    { to: "/vendors", label: "Vendors & kiosks", icon: Store, ready: true, visible: can("vendor.manage") },
    { to: "/sales", label: "Sales", icon: ShoppingCart, ready: true, visible: can("sales.record") || can("sales.view") },
    { to: "/branch", label: "Branch operations", icon: ClipboardList, ready: true, visible: can("sales.record") || can("sales.view") },
    { to: "/collections", label: "Collections", icon: Wallet, ready: true, visible: can("remittance.view") },
    { to: "/suppliers", label: "Suppliers", icon: Truck, ready: true, visible: canGlobally("supplier.view") || canGlobally("supplier.manage") },
    { to: "/production", label: "Production", icon: Egg, ready: true, visible: can("production.view") },
    { to: "/logistics", label: "Logistics", icon: Route, ready: true, visible: can("logistics.view") || can("logistics.dispatch") || can("stock.record") },
    { to: "/wholesale", label: "Wholesale", icon: HandCoins, ready: true, visible: canGlobally("wholesale.view") },
    { to: "/expenses", label: "Expenses", icon: Receipt, ready: true, visible: can("expense.record") || can("expense.view") || can("expense.approve") },
    { to: "/performance", label: "Performance", icon: ChartNoAxesColumn, ready: true, visible: canGlobally("performance.view") },
    { to: "/costs", label: "Costs & profit", icon: Calculator, ready: true, visible: canGlobally("costing.view") },
    { to: "/equipment", label: "Equipment & supplies", icon: Wrench, ready: true, visible: can("asset.view") || can("asset.manage") },
    { to: "/communication", label: "Communication", icon: Megaphone, ready: true, visible: true },
    {
      to: "/setup",
      label: "Branches & setup",
      icon: Building2,
      ready: true,
      visible: can("core.config.manage") || can("hr.role.manage") || can("inventory.location.manage"),
    },
    { to: "/audit", label: "Audit trail", icon: History, ready: true, visible: can("audit.view") },
  ];

  const initials = profile ? `${profile.first_name[0] ?? ""}${profile.last_name[0] ?? ""}` : "";

  return (
    <div className="flex h-full print:block print:h-auto">
      <aside className="flex w-60 shrink-0 flex-col border-r border-stone-200 bg-white print:hidden">
        <div className="flex items-center gap-2 px-4 py-4">
          <img src={logo} alt="" className="size-9 rounded-lg" />
          <div className="leading-tight">
            <div className="text-sm font-semibold">Panoy Balutan</div>
            <div className="text-xs text-stone-500">IBMS</div>
          </div>
        </div>

        <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2">
          {items
            .filter((i) => i.visible)
            .map((item) =>
              item.ready ? (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  className={({ isActive }) =>
                    `flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${
                      isActive ? "bg-brand-50 font-medium text-brand-700" : "text-stone-700 hover:bg-stone-100"
                    }`
                  }
                >
                  <item.icon className="size-4" />
                  {item.label}
                  {item.badge ? (
                    <span
                      className="num ml-auto rounded-full bg-amber-100 px-1.5 text-xs font-medium text-amber-800"
                      aria-label={`${item.badge} waiting`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </NavLink>
              ) : (
                <span
                  key={item.to}
                  title="Coming next"
                  className="flex cursor-default items-center gap-2 rounded-lg px-3 py-2 text-sm text-stone-500"
                >
                  <item.icon className="size-4" />
                  {item.label}
                  <span className="ml-auto rounded bg-stone-100 px-1.5 text-[10px] uppercase tracking-wide">Soon</span>
                </span>
              ),
            )}
        </nav>

        <div className="border-t border-stone-100 p-3">
          <SyncStatus />
          {roles.length > 1 && <RoleSwitch />}
          <div className="flex items-center gap-1">
            <NavLink
              to="/account"
              title="My account"
              className={({ isActive }) =>
                `flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1 ${isActive ? "bg-brand-50" : "hover:bg-stone-100"}`
              }
            >
              <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-stone-200 text-xs font-semibold text-stone-700">
                {initials}
              </div>
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-sm font-medium">
                  {profile?.first_name} {profile?.last_name}
                </div>
                <div className="truncate text-xs text-stone-500">{roles.length === 1 && role ? role.name : "My account"}</div>
              </div>
            </NavLink>
            <NavLink
              to="/password"
              title="Change password"
              aria-label="Change password"
              className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
            >
              <KeyRound className="size-4" />
            </NavLink>
            <button
              onClick={() => {
                const { pending } = syncStatus();
                if (pending && !window.confirm(`${pending === 1 ? "1 change hasn't" : `${pending} changes haven't`} reached the server yet. It's kept on this computer and sends the next time you sign in here. Sign out anyway?`)) return;
                void signOut();
              }}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-800"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </aside>

      <main ref={main} className="min-w-0 flex-1 overflow-y-auto print:overflow-visible">
        <Outlet />
      </main>
    </div>
  );
}

/** Sidebar: the role in use, for people with more than one. */
function RoleSwitch() {
  const { roles, role, chooseRole } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(id: string) {
    setBusy(true);
    const message = await chooseRole(id);
    setError(message);
    setBusy(false);
    if (!message) void navigate("/"); // the open page may not belong to the new role
  }

  return (
    <label className="mb-2 block px-1 text-xs text-stone-500">
      Working as
      <Select className="mt-0.5 px-2! py-1.5! text-stone-800" disabled={busy} value={role?.role_id ?? ""} onChange={(e) => void pick(e.target.value)}>
        {roles.map((r) => (
          <option key={r.role_id} value={r.role_id}>
            {r.name}
          </option>
        ))}
      </Select>
      {error && (
        <span role="alert" className="mt-1 block text-red-700">
          {error}
        </span>
      )}
    </label>
  );
}
