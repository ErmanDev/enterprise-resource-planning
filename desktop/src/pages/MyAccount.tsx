import { CalendarClock, CircleAlert, FileText, History, KeyRound, Lock, ScrollText } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { IdCard } from "../components/employees/IdCard";
import RestrictedTab from "../components/employees/RestrictedTab";
import StatusBadge from "../components/employees/StatusBadge";
import { buttonClass } from "../components/form";
import { Pager } from "../components/Pager";
import { Badge, Card, ErrorNote, QueryState, Spinner } from "../components/ui";
import { useMyAccountChanges, useMyDataAccess, useMyDecisions, useOthersViewCount } from "../lib/account";
import { useAuth } from "../lib/auth";
import { decisionStatusLabel, decisionStatusTone, type DecisionRow } from "../lib/decisions";
import { useDocuments, useEmployee, useRoleAssignments } from "../lib/employees";
import { docTypeLabel, employmentTypeLabel, formatDate, requestStatusLabel, requestTypeLabel, timeAgo, todayIso } from "../lib/format";
import { isIdType } from "../lib/idPhotos";
import { PAGE_SIZE } from "../lib/paging";

const daysLeft = (iso: string) => Math.round((new Date(iso).getTime() - new Date(todayIso()).getTime()) / 86_400_000);
/** A document within this many days of expiring needs renewing. */
const RENEW_WITHIN = 30;

/** One labelled group in the details panel. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-stone-100 px-5 py-4 first:border-t-0">
      <h2 className="mb-2.5 text-xs font-semibold text-stone-500">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-3 py-1">
      <dt className="text-sm text-stone-500">{label}</dt>
      <dd className="min-w-0 text-sm break-words">{children || <span className="text-stone-500">Not on file</span>}</dd>
    </div>
  );
}

export default function MyAccount() {
  const { profile } = useAuth();
  const id = profile?.employee_id;
  const me = useEmployee(id);
  const roles = useRoleAssignments(id ?? "");
  const docs = useDocuments(id ?? "");
  const decisions = useMyDecisions(id);

  if (me.isPending) return <div className="flex justify-center p-10"><Spinner /></div>;
  if (me.error) return <div className="p-6"><ErrorNote error={me.error} /></div>;
  const e = me.data;
  if (!e) return null;

  const activeRoles = (roles.data ?? []).filter((r) => !r.revoked_at);
  const activeDocs = (docs.data ?? []).filter((d) => d.is_active);

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="flex flex-wrap items-center gap-4">
        <div aria-hidden className="flex size-16 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xl font-semibold text-white">
          {e.first_name[0]}
          {e.last_name[0]}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
            {e.full_name} <StatusBadge status={e.status} />
          </h1>
          <p className="text-sm text-stone-600">
            {e.position_title} · {e.branch_name}
          </p>
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[20rem_1fr]">
        {/* Who I am: read-only, from HR. */}
        <aside className="rounded-xl border border-stone-200 bg-white shadow-sm" aria-label="My details">
          <Group title="Signing in">
            <dl>
              <Row label="Login ID">
                <span className="num font-mono text-base font-semibold tracking-wide">{e.ref_no}</span>
              </Row>
            </dl>
            <Link to="/password" className={buttonClass("secondary", "mt-3 w-full")}>
              <KeyRound className="size-4" /> Change password
            </Link>
          </Group>

          <Group title="Job">
            <dl>
              <Row label="Employment">{employmentTypeLabel[e.employment_type]}</Row>
              <Row label="Department">{e.department_name}</Row>
              <Row label="Supervisor">{e.supervisor_name}</Row>
              <Row label="Date hired">{e.date_hired ? formatDate(e.date_hired) : null}</Row>
            </dl>
          </Group>

          <Group title="Contact">
            <dl>
              <Row label="Mobile">{e.mobile && <span className="num">{e.mobile}</span>}</Row>
              <Row label="Email">{e.email}</Row>
            </dl>
          </Group>

          <Group title="Roles">
            <QueryState query={roles} isEmpty={() => activeRoles.length === 0} empty="No roles yet.">
              {() => (
                <ul className="space-y-2">
                  {activeRoles.map((r) => (
                    <li key={r.id} className="text-sm">
                      <div className="font-medium">{r.role_name}</div>
                      <div className="text-xs text-stone-500">
                        {r.branch_name ?? "All branches"} · since {formatDate(r.granted_at)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </QueryState>
            <p className="mt-2.5 text-xs text-stone-500">Roles decide what you can see and do in the system.</p>
          </Group>

          <p className="border-t border-stone-100 bg-stone-50 px-5 py-3 text-xs text-stone-600 rounded-b-xl">
            Something wrong? Ask HR to correct it.
            {e.privacy_consent_at && (
              <span className="mt-1 block text-stone-500">
                Privacy notice v{e.privacy_consent_version} accepted {formatDate(e.privacy_consent_at)}.
              </span>
            )}
          </p>
        </aside>

        <div className="min-w-0 space-y-6">
          <Attention docs={activeDocs} decisions={decisions.data ?? []} />

          <Card title="Decisions I'm carrying out" icon={<ScrollText className="size-4" />}>
            <QueryState query={decisions} isEmpty={(d) => d.length === 0} empty="Nothing assigned to you.">
              {(rows) => (
                <ul className="-my-2 divide-y divide-stone-100">
                  {rows.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                      <Link to={`/decisions/${d.id}`} className="min-w-0 flex-1 text-sm font-medium text-brand-700 hover:underline">
                        {d.title}
                      </Link>
                      {d.due_on && (
                        <span className={`inline-flex items-center gap-1 text-xs ${d.overdue ? "font-medium text-red-700" : "text-stone-500"}`}>
                          <CalendarClock className="size-3.5" /> {d.overdue ? "Overdue since" : "Due"} {formatDate(d.due_on)}
                        </span>
                      )}
                      <Badge tone={decisionStatusTone[d.status]}>{decisionStatusLabel[d.status]}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </QueryState>
          </Card>

          <Card title="My documents" icon={<FileText className="size-4" />}>
            <QueryState query={docs} isEmpty={() => activeDocs.length === 0} empty="No documents on file.">
              {() => (
                <ul className="-my-2 divide-y divide-stone-100">
                  {activeDocs.map((d) => {
                    const left = d.expires_on ? daysLeft(d.expires_on) : null;
                    const status = left !== null && (
                      <Badge tone={left < 0 ? "red" : left <= RENEW_WITHIN ? "amber" : "green"}>
                        {left < 0 ? "Expired" : left <= RENEW_WITHIN ? `Renew within ${left} ${left === 1 ? "day" : "days"}` : "Valid"}
                      </Badge>
                    );
                    if (isIdType(d.doc_type)) return <IdCard key={d.id} doc={d} isSelf canOpen canAdd={false} status={status} />;
                    return (
                      <li key={d.id} className="flex items-center gap-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium">{docTypeLabel[d.doc_type]}</div>
                          <div className="text-xs text-stone-500">
                            {d.doc_number ? <span className="num">{d.doc_number}</span> : "No number"}
                            {d.expires_on && ` · expires ${formatDate(d.expires_on)}`}
                          </div>
                        </div>
                        {status}
                      </li>
                    );
                  })}
                </ul>
              )}
            </QueryState>
          </Card>

          <Privacy employee={e} />

          <AccountChanges employeeId={id} />
        </div>
      </div>
    </div>
  );
}

/** Expired or soon-expiring documents and overdue decisions, in one place. Hidden when there are none. */
function Attention({ docs, decisions }: { docs: { id: string; doc_type: string; expires_on: string | null }[]; decisions: DecisionRow[] }) {
  const items: { key: string; urgent: boolean; text: ReactNode }[] = [];
  for (const d of docs) {
    if (!d.expires_on) continue;
    const left = daysLeft(d.expires_on);
    const name = docTypeLabel[d.doc_type];
    if (left < 0) items.push({ key: d.id, urgent: true, text: <>Your {name.toLowerCase()} expired on {formatDate(d.expires_on)}. Renew it and give HR the new copy.</> });
    else if (left <= RENEW_WITHIN)
      items.push({
        key: d.id,
        urgent: false,
        text: <>Your {name.toLowerCase()} expires {left === 0 ? "today" : `in ${left} ${left === 1 ? "day" : "days"}`} ({formatDate(d.expires_on)}).</>,
      });
  }
  for (const d of decisions.filter((x) => x.overdue)) {
    items.push({
      key: d.id,
      urgent: true,
      text: (
        <>
          <Link to={`/decisions/${d.id}`} className="font-medium underline underline-offset-2">
            {d.title}
          </Link>{" "}
          was due {d.due_on ? formatDate(d.due_on) : "already"}.
        </>
      ),
    });
  }
  if (items.length === 0) return null;
  items.sort((a, b) => Number(b.urgent) - Number(a.urgent));

  return (
    <section aria-labelledby="attention" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
      <h2 id="attention" className="flex items-center gap-2 text-sm font-semibold text-amber-900">
        <CircleAlert className="size-4" /> Needs your attention
      </h2>
      <ul className="mt-2 space-y-1.5">
        {items.map((i) => (
          <li key={i.key} className={`flex items-start gap-2 text-sm ${i.urgent ? "text-red-800" : "text-amber-900"}`}>
            <span aria-hidden className={`mt-2 size-1.5 shrink-0 rounded-full ${i.urgent ? "bg-red-600" : "bg-amber-500"}`} />
            <span>{i.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** My restricted details and, under them, everyone who opened them. */
function Privacy({ employee }: { employee: Parameters<typeof RestrictedTab>[0]["employee"] }) {
  const [page, setPage] = useState(0);
  const access = useMyDataAccess(page);
  const others = useOthersViewCount();

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm" aria-labelledby="privacy">
      <header className="flex items-center gap-2 border-b border-stone-100 px-4 py-3">
        <Lock className="size-4 text-stone-500" />
        <h2 id="privacy" className="text-sm font-semibold text-stone-800">
          My restricted details
        </h2>
      </header>
      <div className="p-4">
        <RestrictedTab key={employee.id} employee={employee} />
      </div>

      <div className="border-t border-stone-100">
        <div className="flex flex-wrap items-baseline gap-x-2 px-4 pt-4">
          <h3 className="text-sm font-semibold text-stone-800">Who opened them</h3>
          {others.data !== undefined && (
            <span className="text-xs text-stone-500">
              {others.data === 0 ? "Nobody else so far" : `${others.data} ${others.data === 1 ? "time" : "times"} by someone else`}
            </span>
          )}
        </div>
        <p className="px-4 text-xs text-stone-500">Only the CEO and HR can open your restricted details, and they must give a reason each time.</p>
        <div className="px-4 pt-2 pb-3">
          <QueryState query={access} isEmpty={(d) => d.rows.length === 0} empty="Nobody has opened your restricted details.">
            {({ rows }) => (
              <ul className="divide-y divide-stone-100">
                {rows.map((a, i) => (
                  <li key={`${a.occurred_at}-${i}`} className="flex items-start gap-3 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <span className="font-medium">{a.was_me ? "You" : a.viewer_name}</span>
                      {!a.was_me && <span className="text-xs text-stone-500"> · {a.viewer_position}</span>}
                      {a.purpose && !a.was_me && <div className="text-xs text-stone-600">Reason given: “{a.purpose}”</div>}
                    </div>
                    <time dateTime={a.occurred_at} title={formatDate(a.occurred_at)} className="shrink-0 text-xs text-stone-500">
                      {timeAgo(a.occurred_at)}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </QueryState>
        </div>
        <Pager page={page} total={access.data?.total ?? 0} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
      </div>
    </section>
  );
}

/** Decided requests about my account: role changes, transfers, suspensions. */
function AccountChanges({ employeeId }: { employeeId: string | undefined }) {
  const [page, setPage] = useState(0);
  const changes = useMyAccountChanges(employeeId, page);
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex items-center gap-2 border-b border-stone-100 px-4 py-3">
        <History className="size-4 text-stone-500" />
        <h2 className="text-sm font-semibold text-stone-800">Changes to my account</h2>
      </header>
      <div className="px-4 py-2">
        <QueryState query={changes} isEmpty={(d) => d.rows.length === 0} empty="No changes yet.">
          {({ rows }) => (
            <ul className="divide-y divide-stone-100">
              {rows.map((r) => (
                <li key={r.id} className="py-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{requestTypeLabel[r.request_type]}</span>
                    <Badge tone={r.status === "approved" ? "green" : r.status === "rejected" ? "red" : "stone"}>{requestStatusLabel[r.status]}</Badge>
                    {r.decided_at && <span className="ml-auto text-xs text-stone-500">{formatDate(r.decided_at)}</span>}
                  </div>
                  {(r.decided_by_name || r.decision_note) && (
                    <div className="mt-0.5 text-xs text-stone-500">
                      {r.decided_by_name && `By ${r.decided_by_name}`}
                      {r.decided_by_name && r.decision_note && " · "}
                      {r.decision_note && `“${r.decision_note}”`}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </div>
      <Pager page={page} total={changes.data?.total ?? 0} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
    </section>
  );
}
