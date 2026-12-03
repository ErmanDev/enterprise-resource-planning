import { ClipboardCheck, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, useSearchParams } from "react-router";
import PendingQueue from "../components/approvals/PendingQueue";
import RequestTable from "../components/approvals/RequestTable";
import { Select } from "../components/form";
import { ErrorNote, Spinner } from "../components/ui";
import { usePendingCount, useRequestQueue, type QueueTab } from "../lib/approvals";
import { useAuth } from "../lib/auth";
import { useOptions } from "../lib/employees";
import { requestStatusLabel, requestTypeLabel } from "../lib/format";
import type { RequestStatus, RequestType } from "../lib/types";

export default function Approvals() {
  const { can, profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const options = useOptions();

  const canSeeAll = can("hr.request.approve") || can("hr.request.view");
  const canSubmit = can("hr.request.submit");
  const tabs: { key: QueueTab; label: string; show: boolean }[] = [
    { key: "pending", label: can("hr.request.approve") ? "Waiting for decision" : "Pending", show: canSeeAll },
    { key: "mine", label: "My requests", show: canSubmit },
    { key: "history", label: "History", show: canSeeAll },
  ];
  const visibleTabs = tabs.filter((t) => t.show);

  const tab = (visibleTabs.find((t) => t.key === params.get("tab"))?.key ?? visibleTabs[0]?.key) as QueueTab;
  const type = (params.get("type") ?? "") as RequestType | "";
  const branch = params.get("branch") ?? "";
  const status = (params.get("status") ?? "") as RequestStatus | "";
  const search = params.get("q") ?? "";
  const page = Number(params.get("page") ?? 0);

  const [draft, setDraft] = useState(search);
  useEffect(() => setDraft(search), [search]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (draft !== search) update({ q: draft, page: "" });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  function update(next: Record<string, string>) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p, { replace: true });
  }

  const pendingCount = usePendingCount(canSeeAll);
  const q = useRequestQueue({ tab, type, branch, status, search, page, me: profile?.employee_id });

  if (visibleTabs.length === 0) return <Navigate to="/" replace />;

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <ClipboardCheck className="size-6 text-stone-400" /> Approvals
        </h1>
        <p className="text-sm text-stone-500">
          {can("hr.request.approve")
            ? "New accounts, roles, transfers, suspensions and deactivations waiting for your decision."
            : can("hr.request.view")
              ? "All HR requests and their decisions. The CEO approves or rejects them."
              : "Requests you filed and their decisions."}
        </p>
      </header>

      <nav className="flex gap-1 border-b border-stone-200" role="tablist">
        {visibleTabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setParams({ tab: t.key }, { replace: true })}
            className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm ${
              tab === t.key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-stone-600 hover:text-stone-900"
            }`}
          >
            {t.label}
            {t.key === "pending" && (pendingCount.data ?? 0) > 0 && (
              <span className="num rounded-full bg-amber-100 px-1.5 text-xs font-medium text-amber-800">
                {pendingCount.data}
              </span>
            )}
          </button>
        ))}
      </nav>

      <div className="flex flex-wrap gap-2 rounded-xl border border-stone-200 bg-white p-3 shadow-sm">
        <label className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-stone-400" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search employee, EMP or REQ number"
            aria-label="Search requests"
            className="w-full rounded-lg border border-stone-300 py-2 pr-3 pl-9 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
          />
        </label>
        <Select aria-label="Request type" value={type} onChange={(e) => update({ type: e.target.value, page: "" })} className="w-auto!">
          <option value="">All request types</option>
          {Object.entries(requestTypeLabel).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Select aria-label="Branch" value={branch} onChange={(e) => update({ branch: e.target.value, page: "" })} className="w-auto!">
          <option value="">All branches</option>
          <option value="head-office">Head office</option>
          {options.data?.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        {tab !== "pending" && (
          <Select aria-label="Status" value={status} onChange={(e) => update({ status: e.target.value, page: "" })} className="w-auto!">
            <option value="">{tab === "history" ? "Any decision" : "Any status"}</option>
            {Object.entries(requestStatusLabel)
              .filter(([k]) => tab === "mine" || k !== "pending")
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </Select>
        )}
      </div>

      {q.error ? (
        <ErrorNote error={q.error} />
      ) : q.isPending ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : tab === "pending" ? (
        <PendingQueue rows={q.data.rows} />
      ) : (
        <RequestTable
          rows={q.data.rows}
          total={q.data.total}
          page={page}
          mine={tab === "mine"}
          onPage={(p) => update({ page: p > 0 ? String(p) : "" })}
        />
      )}
    </div>
  );
}
