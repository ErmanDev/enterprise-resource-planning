import { Navigate, Route, Routes } from "react-router";
import { FullScreenSpinner } from "./components/ui";
import Layout from "./components/Layout";
import { useAuth } from "./lib/auth";
import { isConfigured } from "./lib/supabase";
import AccountStatus from "./pages/AccountStatus";
import AuditTrail from "./pages/AuditTrail";
import Approvals from "./pages/Approvals";
import Attendance from "./pages/Attendance";
import ChangePassword from "./pages/ChangePassword";
import ChooseRole from "./pages/ChooseRole";
import Dashboard from "./pages/Dashboard";
import DecisionDetail from "./pages/DecisionDetail";
import Decisions from "./pages/Decisions";
import EmployeeNew from "./pages/EmployeeNew";
import EmployeeProfile from "./pages/EmployeeProfile";
import Employees from "./pages/Employees";
import Login from "./pages/Login";
import MyAccount from "./pages/MyAccount";
import ProductDetail from "./pages/ProductDetail";
import Products from "./pages/Products";
import Stock from "./pages/Stock";
import Vendors from "./pages/Vendors";
import Collections from "./pages/Collections";
import Sales from "./pages/Sales";
import BranchOps from "./pages/BranchOps";
import Logistics from "./pages/Logistics";
import Wholesale from "./pages/Wholesale";
import Costs from "./pages/Costs";
import Expenses from "./pages/Expenses";
import Equipment from "./pages/Equipment";
import Communication from "./pages/Communication";
import Performance from "./pages/Performance";
import Production from "./pages/Production";
import Suppliers from "./pages/Suppliers";
import Setup from "./pages/Setup";
import TaskDetail from "./pages/TaskDetail";
import Tasks from "./pages/Tasks";
import SetupNeeded from "./pages/SetupNeeded";

export default function App() {
  const { loading, user, profile, mustChangePassword, roles, role } = useAuth();

  if (!isConfigured) return <SetupNeeded />;
  if (loading) return <FullScreenSpinner />;
  if (!user) return <Login />;
  if (!profile || profile.status !== "active") return <AccountStatus />;
  if (mustChangePassword) return <ChangePassword forced />;
  if (roles.length > 1 && !role) return <ChooseRole />;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="employees" element={<Employees />} />
        <Route path="employees/new" element={<EmployeeNew />} />
        <Route path="employees/:id" element={<EmployeeProfile />} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="setup" element={<Setup />} />
        <Route path="audit" element={<AuditTrail />} />
        <Route path="decisions" element={<Decisions />} />
        <Route path="decisions/:id" element={<DecisionDetail />} />
        <Route path="password" element={<ChangePassword />} />
        <Route path="account" element={<MyAccount />} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="tasks/:id" element={<TaskDetail />} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="products" element={<Products />} />
        <Route path="products/:id" element={<ProductDetail />} />
        <Route path="stock" element={<Stock />} />
        <Route path="suppliers" element={<Suppliers />} />
        <Route path="production" element={<Production />} />
        <Route path="branch" element={<BranchOps />} />
        <Route path="logistics" element={<Logistics />} />
        <Route path="wholesale" element={<Wholesale />} />
        <Route path="performance" element={<Performance />} />
        <Route path="costs" element={<Costs />} />
        <Route path="expenses" element={<Expenses />} />
        <Route path="equipment" element={<Equipment />} />
        <Route path="communication" element={<Communication />} />
        <Route path="vendors" element={<Vendors />} />
        <Route path="sales" element={<Sales />} />
        <Route path="collections" element={<Collections />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
