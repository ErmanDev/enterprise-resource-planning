import { ChevronLeft, ChevronRight, KeyRound, Search, UserPlus, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import StatusBadge from "../components/employees/StatusBadge";
import { Select } from "../components/form";
import { Empty, ErrorNote, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import { PAGE_SIZE, useEmployees, useOptions } from "../lib/employees";
import { formatInt, statusLabel } from "../lib/format";
import type { EmployeeStatus } from "../lib/types";

export default function Employees() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const options = useOptions();

  const search = params.get("q") ?? "";
  const branch = params.get("branch") ?? "";
  const status = (params.get("status") ?? "") as EmployeeStatus | "";
  const page = Number(params.get("page") ?? 0);

  // Debounce typing so we query once the user pauses.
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

  const q = useEmployees({ search, branch, status, page });
  const total = q.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto max-w-[1400px] space-y-4 p-6">
      <header className="flex flex-wrap items-center gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Users className="size-6 text-stone-500" /> Employees
          </h1>
          <p className="text-sm text-stone-500">
            {q.data ? `${formatInt(total)} ${total === 1 ? "person" : "people"}` : " "}
          </p>
        </div>
        {can("hr.employee.create") && (
          <Link
            to="/employees/new"
            className="ml-auto inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            <UserPlus className="size-4" /> Register employee
          </Link>
        )}
      </header>

      <div className="flex flex-wrap gap-2 rounded-xl border border-stone-200 bg-white p-3 shadow-sm">
        <label className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-stone-500" />
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search name, EMP number, mobile or position"
            aria-label="Search employees"
            className="w-full rounded-lg border border-stone-300 py-2 pr-3 pl-9 text-sm outline-none focus:border-brand-600 focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <Select
          aria-label="Branch"
          value={branch}
          onChange={(e) => update({ branch: e.target.value, page: "" })}
          className="w-auto!"
        >
          <option value="">All branches</option>
          <option value="head-office">Head office</option>
          {options.data?.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => update({ status: e.target.value, page: "" })}
          className="w-auto!"
        >
          <option value="">Any status</option>
          {Object.entries(statusLabel).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </div>

      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
        {q.error ? (
          <div className="p-4">
            <ErrorNote error={q.error} />
          </div>
        ) : q.isPending ? (
          <div className="flex justify-center py-10">
            <Spinner />
          </div>
        ) : q.data.rows.length === 0 ? (
          <Empty>No employees match these filters.</Empty>
        ) : (
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs font-medium text-stone-500">
              <tr>
                <th className="px-4 py-2.5">Employee</th>
                <th className="px-4 py-2.5">Position</th>
                <th className="px-4 py-2.5">Branch</th>
                <th className="px-4 py-2.5">Roles</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className={`divide-y divide-stone-100 ${q.isFetching ? "opacity-60" : ""}`}>
              {q.data.rows.map((e) => (
                <tr
                  key={e.id}
                  onClick={() => navigate(`/employees/${e.id}`)}
                  className="cursor-pointer hover:bg-brand-50/50"
                >
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2 font-medium">
                      <Link to={`/employees/${e.id}`} onClick={(ev) => ev.stopPropagation()} className="hover:underline">
                        {e.full_name}
                      </Link>
                      {e.status === "active" && !e.has_login && (
                        <span title="No login yet">
                          <KeyRound className="size-3.5 text-brand-500" />
                        </span>
                      )}
                    </div>
                    <div className="num text-xs text-stone-500">
                      {e.ref_no} · {e.mobile}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-stone-700">{e.position_title}</td>
                  <td className="px-4 py-2.5 text-stone-700">{e.branch_name}</td>
                  <td className="px-4 py-2.5 text-xs text-stone-600">{e.roles.join(", ") || "—"}</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={e.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {total > PAGE_SIZE && (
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
