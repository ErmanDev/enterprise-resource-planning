import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import CeoOverview from "../components/dashboard/CeoOverview";
import ClockCard from "../components/attendance/ClockCard";
import AccountsWithoutLogin from "../components/dashboard/AccountsWithoutLogin";
import AttendanceToday from "../components/dashboard/AttendanceToday";
import ExpiringDocuments from "../components/dashboard/ExpiringDocuments";
import NeedsAttention from "../components/dashboard/NeedsAttention";
import OpenDecisions from "../components/dashboard/OpenDecisions";
import { MyTasksCard, OverdueTeamTasksCard } from "../components/dashboard/TaskCards";
import Headcount from "../components/dashboard/Headcount";
import PendingApprovals from "../components/dashboard/PendingApprovals";
import RecentActivity from "../components/dashboard/RecentActivity";
import StatCards from "../components/dashboard/StatCards";
import { Empty } from "../components/ui";
import { useAuth, useRoleTitle } from "../lib/auth";
import { greeting, todayLong } from "../lib/format";
import { Button } from "../components/form";

export default function Dashboard() {
  const { profile, can } = useAuth();
  const title = useRoleTitle();
  const qc = useQueryClient();

  // Each widget appears only for users whose permissions allow it.
  // The database enforces the same rules (RLS); this just avoids empty cards.
  const show = {
    business: can("dashboard.ceo.view"),
    stats: can("hr.employee.view"),
    approvals: can("hr.request.approve") || can("hr.request.view") || can("hr.request.submit"),
    headcount: can("hr.employee.view"),
    expiring: can("hr.document.view"),
    activity: can("audit.view"),
    noLogin: can("hr.login.manage"),
    decisions: can("decision.view") || can("decision.record"),
    clock: true,
    attendance: can("attendance.manage"),
    myTasks: true,
    teamTasks: can("task.assign"),
  };
  const anything = Object.values(show).some(Boolean);

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-6">
      <header className="flex flex-wrap items-end gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-brand-700">{title}</p>
          <h1 className="text-2xl font-semibold">
            {greeting()}, {profile?.first_name}
          </h1>
          <p className="text-sm text-stone-500">{todayLong()}</p>
        </div>
        <Button
          onClick={() => void qc.invalidateQueries({ queryKey: ["dashboard"] })}
          className="ml-auto py-1.5"
        >
          <RefreshCw className="size-4" /> Refresh
        </Button>
      </header>

      {show.business && <CeoOverview />}
      {show.stats && <StatCards />}

      <div className="grid gap-5 xl:grid-cols-3">
        <NeedsAttention />
        {show.approvals && <PendingApprovals />}
        {show.clock && <ClockCard />}
        {show.myTasks && <MyTasksCard />}
        {show.teamTasks && <OverdueTeamTasksCard />}
        {show.decisions && <OpenDecisions />}
        {show.attendance && <AttendanceToday />}
        {show.headcount && <Headcount />}
        {show.expiring && <ExpiringDocuments />}
        {show.activity && <RecentActivity />}
        {show.noLogin && <AccountsWithoutLogin />}
      </div>

      {!anything && (
        <div className="rounded-xl border border-stone-200 bg-white">
          <Empty>Your dashboard items will appear here as more modules are added.</Empty>
        </div>
      )}
    </div>
  );
}
