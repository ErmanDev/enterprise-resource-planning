import { CalendarClock, Eye, FileText, History, KeyRound, ScrollText, ShieldCheck, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import RestrictedTab from "../components/employees/RestrictedTab";
import StatusBadge from "../components/employees/StatusBadge";
import { Badge, Card, ErrorNote, QueryState, Spinner } from "../components/ui";
import { useMyAccountChanges, useMyDataAccess, useMyDecisions } from "../lib/account";
import { useAuth } from "../lib/auth";
import { decisionStatusLabel, decisionStatusTone } from "../lib/decisions";
import { useDocuments, useEmployee, useRoleAssignments } from "../lib/employees";
import { docTypeLabel, employmentTypeLabel, formatDate, requestStatusLabel, requestTypeLabel, timeAgo, todayIso } from "../lib/format";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-3 gap-3 py-1.5">
      <dt className="text-sm text-stone-500">{label}</dt>
      <dd className="col-span-2 text-sm">{children || <span className="text-stone-400">—</span>}</dd>
    </div>
  );
}

const daysLeft = (iso: string) =>
  Math.round((new Date(iso).getTime() - new Date(todayIso()).getTime()) / 86_400_000);

export default function MyAccount() {
  const { profile } = useAuth();
  const id = profile?.employee_id;
  const me = useEmployee(id);
  const roles = useRoleAssignments(id ?? "");
  const docs = useDocuments(id ?? "");
  const access = useMyDataAccess();
  const changes = useMyAccountChanges(id);
  const decisions = useMyDecisions(id);

  if (me.isPending) return <div className="flex justify-center p-10"><Spinner /></div>;
  if (me.error) return <div className="p-6"><ErrorNote error={me.error} /></div>;
  const e = me.data;
  if (!e) return null;

  const activeRoles = (roles.data ?? []).filter((r) => !r.revoked_at);
  const activeDocs = (docs.data ?? []).filter((d) => d.is_active);
  const othersViewing = (access.data ?? []).filter((a) => !a.was_me);

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <header className="flex flex-wrap items-center gap-4">
        <div className="flex size-14 items-center justify-center rounded-full bg-brand-100 text-lg font-semibold text-brand-700">
          {e.first_name[0]}
          {e.last_name[0]}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
            {e.full_name} <StatusBadge status={e.status} />
          </h1>
          <p className="text-sm text-stone-500">
            <span className="num">{e.ref_no}</span> · {e.position_title} · {e.branch_name}
          </p>
        </div>
        <Link
          to="/password"
          className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-700 hover:bg-stone-50"
        >
          <KeyRound className="size-4" /> Change password
        </Link>
      </header>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="My details" icon={<UserRound className="size-4" />}>
          <dl className="divide-y divide-stone-100">
            <Row label="Login ID">
              <span className="num font-mono">{e.ref_no}</span>
            </Row>
            <Row label="Mobile">{e.mobile}</Row>
            <Row label="Email">{e.email}</Row>
            <Row label="Employment">{employmentTypeLabel[e.employment_type]}</Row>
            <Row label="Department">{e.department_name}</Row>
            <Row label="Supervisor">{e.supervisor_name}</Row>
            <Row label="Date hired">{e.date_hired ? formatDate(e.date_hired) : null}</Row>
            <Row label="Privacy notice">
              {e.privacy_consent_at ? `v${e.privacy_consent_version}, accepted ${formatDate(e.privacy_consent_at)}` : null}
            </Row>
          </dl>
          <p className="mt-3 text-xs text-stone-500">Something wrong? Ask HR to correct it.</p>
        </Card>

        <Card title="My roles" icon={<ShieldCheck className="size-4" />}>
          <QueryState query={roles} isEmpty={() => activeRoles.length === 0} empty="No roles yet.">
            {() => (
              <ul className="space-y-2">
                {activeRoles.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="font-medium">{r.role_name}</span>
                    <span className="text-xs text-stone-500">
                      {r.branch_name ?? "All branches"} · since {formatDate(r.granted_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
          <p className="mt-3 text-xs text-stone-500">Roles decide what you can see and do in the system.</p>
        </Card>

        <Card title="My documents" icon={<FileText className="size-4" />}>
          <QueryState query={docs} isEmpty={() => activeDocs.length === 0} empty="No documents on file.">
            {() => (
              <ul className="-my-2 divide-y divide-stone-100">
                {activeDocs.map((d) => {
                  const left = d.expires_on ? daysLeft(d.expires_on) : null;
                  return (
                    <li key={d.id} className="flex items-center gap-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{docTypeLabel[d.doc_type]}</div>
                        <div className="text-xs text-stone-500">
                          {d.doc_number ?? "—"}
                          {d.expires_on && ` · expires ${formatDate(d.expires_on)}`}
                        </div>
                      </div>
                      {left !== null && (
                        <Badge tone={left < 0 ? "red" : left <= 30 ? "amber" : "green"}>
                          {left < 0 ? "Expired — renew now" : left <= 30 ? `Renew within ${left}d` : "Valid"}
                        </Badge>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </QueryState>
        </Card>

        <Card title="Decisions I'm carrying out" icon={<ScrollText className="size-4" />}>
          <QueryState query={decisions} isEmpty={(d) => d.length === 0} empty="Nothing assigned to you.">
            {(rows) => (
              <ul className="-my-2 divide-y divide-stone-100">
                {rows.map((d) => (
                  <li key={d.id} className="py-2.5">
                    <Link to={`/decisions/${d.id}`} className="text-sm font-medium hover:underline">
                      {d.title}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                      <Badge tone={decisionStatusTone[d.status]}>{decisionStatusLabel[d.status]}</Badge>
                      {d.due_on && (
                        <span className={`inline-flex items-center gap-1 ${d.overdue ? "font-medium text-red-700" : ""}`}>
                          <CalendarClock className="size-3" /> Due {formatDate(d.due_on)}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
        </Card>
      </div>

      <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck className="size-4 text-stone-400" /> My restricted details
        </h2>
        <RestrictedTab key={e.id} employee={e} />
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card
          title="Who viewed my restricted details"
          icon={<Eye className="size-4" />}
          action={othersViewing.length > 0 ? <Badge>{othersViewing.length}</Badge> : undefined}
        >
          <QueryState query={access} isEmpty={(d) => d.length === 0} empty="Nobody has opened your restricted details.">
            {(rows) => (
              <ul className="-my-2 divide-y divide-stone-100">
                {rows.map((a, i) => (
                  <li key={`${a.occurred_at}-${i}`} className="flex items-start gap-3 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <span className="font-medium">{a.was_me ? "You" : a.viewer_name}</span>
                      {!a.was_me && <span className="text-xs text-stone-500"> · {a.viewer_position}</span>}
                      {a.purpose && !a.was_me && <div className="text-xs text-stone-600">Reason given: “{a.purpose}”</div>}
                    </div>
                    <time dateTime={a.occurred_at} title={formatDate(a.occurred_at)} className="shrink-0 text-xs text-stone-400">
                      {timeAgo(a.occurred_at)}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
          <p className="mt-3 text-xs text-stone-500">
            Only the CEO and HR can open these details, and they must give a reason each time.
          </p>
        </Card>

        <Card title="Changes to my account" icon={<History className="size-4" />}>
          <QueryState query={changes} isEmpty={(d) => d.length === 0} empty="No changes yet.">
            {(rows) => (
              <ul className="-my-2 divide-y divide-stone-100">
                {rows.map((r) => (
                  <li key={r.id} className="py-2.5 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{requestTypeLabel[r.request_type]}</span>
                      <Badge tone={r.status === "approved" ? "green" : r.status === "rejected" ? "red" : "stone"}>
                        {requestStatusLabel[r.status]}
                      </Badge>
                    </div>
                    <div className="text-xs text-stone-500">
                      {r.decided_at && formatDate(r.decided_at)}
                      {r.decided_by_name && ` · ${r.decided_by_name}`}
                      {r.decision_note && ` · “${r.decision_note}”`}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
        </Card>
      </div>
    </div>
  );
}
