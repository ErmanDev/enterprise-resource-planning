import { CalendarClock, ChevronLeft, ChevronRight, Globe, Plus, ScrollText, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import DecisionForm from "../components/decisions/DecisionForm";
import { Select } from "../components/form";
import { Badge, Empty, ErrorNote, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import {
  categoryLabel,
  DECISION_PAGE,
  decisionStatusLabel,
  decisionStatusTone,
  useDecisions,
  type DecisionCategory,
  type DecisionFilters,
} from "../lib/decisions";
import { formatDate } from "../lib/format";

const SHOW: { key: DecisionFilters["show"]; label: string }[] = [
  { key: "active", label: "Open & in progress" },
  { key: "done", label: "Done" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All" },
];

export default function Decisions() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const canRecord = can("decision.record");

  const show = (SHOW.find((s) => s.key === params.get("show"))?.key ?? "active") as DecisionFilters["show"];
  const category = (params.get("category") ?? "") as DecisionCategory | "";
  const search = params.get("q") ?? "";
  const page = Number(params.get("page") ?? 0);
  const recording = params.get("new") === "1";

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

  const q = useDecisions({ show, category, search, page });
  const total = q.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / DECISION_PAGE));

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <ScrollText className="size-6 text-stone-500" /> Decisions
          </h1>
          <p className="text-sm text-stone-500">
            The record of management decisions: what was decided, why, who carries it out and where it stands.
          </p>
        </div>
        {canRecord && !recording && (
          <button
            onClick={() => update({ new: "1" })}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            <Plus className="size-4" /> Record decision
          </button>
        )}
      </header>

      {recording && (
        <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold">Record a decision</h2>
          <DecisionForm onSaved={(id) => navigate(`/decisions/${id}`)} onCancel={() => update({ new: "" })} />
        </section>
      )}

      <nav className="flex gap-1 border-b border-stone-200" role="tablist">
        {SHOW.map((s) => (
          <button
            key={s.key}
            role="tab"
            aria-selected={show === s.key}
            onClick={() => update({ show: s.key === "active" ? "" : s.key, page: "" })}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm ${
              show === s.key ? "border-brand-600 font-medium text-brand-700" : "border-transparent text-stone-600 hover:text-stone-900"
            }`}
          >
            {s.label}
          </button>
        ))}
      </nav>

      <div className="flex flex-wrap gap-2 rounded-xl border border-stone-200 bg-white p-3 shadow-sm">
        <label className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-stone-500" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search title, text or DEC number"
            aria-label="Search decisions"
            className="w-full rounded-lg border border-stone-300 py-2 pr-3 pl-9 text-sm outline-none focus:border-brand-600 focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <Select aria-label="Category" value={category} onChange={(e) => update({ category: e.target.value, page: "" })} className="w-auto!">
          <option value="">All categories</option>
          {Object.entries(categoryLabel).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </div>

      {q.error ? (
        <ErrorNote error={q.error} />
      ) : q.isPending ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : q.data.rows.length === 0 ? (
        <div className="rounded-xl border border-stone-200 bg-white">
          <Empty>{show === "active" ? "No open decisions." : "No decisions match these filters."}</Empty>
        </div>
      ) : (
        <ul className={`space-y-3 ${q.isFetching ? "opacity-60" : ""}`}>
          {q.data.rows.map((d) => (
            <li key={d.id}>
              <Link
                to={`/decisions/${d.id}`}
                className="block rounded-xl border border-stone-200 bg-white p-4 shadow-sm hover:border-brand-200 hover:bg-brand-50/30"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{d.title}</span>
                  <Badge tone={decisionStatusTone[d.status]}>{decisionStatusLabel[d.status]}</Badge>
                  <Badge>{categoryLabel[d.category]}</Badge>
                  {d.visibility === "all_staff" && (
                    <span className="inline-flex items-center gap-1 text-xs text-sky-700">
                      <Globe className="size-3.5" /> All staff
                    </span>
                  )}
                  {d.overdue && <Badge tone="red">Overdue</Badge>}
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-stone-700">{d.decision}</p>
                <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500">
                  <span className="num">{d.ref_no}</span>
                  <span>
                    Decided {formatDate(d.decided_on)} by {d.decided_by_name ?? "—"}
                  </span>
                  <span>{d.branch_name}</span>
                  {d.owner_name && <span>Carried out by {d.owner_name}</span>}
                  {d.due_on && (
                    <span className={`inline-flex items-center gap-1 ${d.overdue ? "font-medium text-red-700" : ""}`}>
                      <CalendarClock className="size-3.5" /> Due {formatDate(d.due_on)}
                    </span>
                  )}
                  {d.note_count > 0 && <span>{d.note_count} update{d.note_count > 1 ? "s" : ""}</span>}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {total > DECISION_PAGE && (
        <div className="flex items-center justify-end gap-2 text-sm text-stone-600">
          <span className="num">
            Page {page + 1} of {pages}
          </span>
          <button
            aria-label="Previous page"
            disabled={page === 0}
            onClick={() => update({ page: page - 1 > 0 ? String(page - 1) : "" })}
            className="rounded-lg border border-stone-300 bg-white p-1.5 hover:bg-stone-50 disabled:opacity-40"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            aria-label="Next page"
            disabled={page + 1 >= pages}
            onClick={() => update({ page: String(page + 1) })}
            className="rounded-lg border border-stone-300 bg-white p-1.5 hover:bg-stone-50 disabled:opacity-40"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}
