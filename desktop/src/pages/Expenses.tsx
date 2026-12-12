import { Paperclip, Plus, Receipt } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { blankToNull, Button, Field, Input, Select } from "../components/form";
import { ExportButton } from "../components/ExportButton";
import { Pager } from "../components/Pager";
import { Tabs, useTab } from "../components/Tabs";
import { Badge, ErrorNote, QueryState } from "../components/ui";
import { useAuth } from "../lib/auth";
import {
  allExpenses,
  EXPENSES_PAGE,
  expenseLabel,
  expenseTone,
  openReceipt,
  paidWithLabel,
  useAddCategory,
  useAttachReceipt,
  useCancelExpense,
  useBudgets,
  useCategories,
  useCopyBudgets,
  useDecideExpense,
  useExpenses,
  useExpenseTotals,
  useSetBudget,
  useSetCategoryActive,
  useSubmitExpense,
  type ExpenseRow,
  type ExpenseStatus,
  type ExpenseView,
  type PaidWith,
} from "../lib/expenses";
import { formatDate, formatPeso, monthRange, todayIso } from "../lib/format";
import { useBranches } from "../lib/setup";

const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

/** Money spent, with its receipt, waiting for approval or approved. */
export default function Expenses() {
  const { can, canGlobally } = useAuth();
  const tabs = [
    ...(can("expense.approve") ? [{ key: "decide", label: "To approve" }] : []),
    { key: "list", label: "Expenses" },
    ...(can("expense.view") || can("expense.approve") ? [{ key: "budget", label: "Budget" }] : []),
    ...(canGlobally("expense.approve") ? [{ key: "categories", label: "Categories" }] : []),
  ];
  const [tab, setTab] = useTab(tabs);
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [status, setStatus] = useState<ExpenseStatus | "">("");
  const [recording, setRecording] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const { from, to } = monthRange(month);
  const view: ExpenseView = tab === "decide" ? { mode: "decide" } : { mode: "list", status, from, to };

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-6">
      <header className="flex flex-wrap items-end gap-3">
        <div className="flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <Receipt className="size-6 text-stone-500" /> Expenses
          </h1>
          <p className="text-sm text-stone-500">Every expense has a receipt or a reason why there is none, and someone other than the person who spent it approves it.</p>
        </div>
        {can("expense.record") && !recording && (
          <Button
            variant="primary"
            onClick={() => {
              setSaved(null);
              setRecording(true);
            }}
          >
            <Plus className="size-4" /> Record expense
          </Button>
        )}
      </header>
      {recording ? (
        <ExpenseForm
          onDone={(msg) => {
            setRecording(false);
            setSaved(msg);
          }}
        />
      ) : (
        <>
          <MonthTotals from={from} to={to} />
          <Tabs tabs={tabs} tab={tab} onTab={setTab} />
          {tab === "budget" ? (
            <Budget />
          ) : tab === "categories" ? (
            <Categories />
          ) : (
            <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
              <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
                <p className="flex-1 text-sm text-emerald-700">{saved}</p>
                {tab === "list" && (
                  <>
                    <Select aria-label="Status" className="w-40!" value={status} onChange={(e) => setStatus(e.target.value as ExpenseStatus | "")}>
                      <option value="">All</option>
                      {Object.entries(expenseLabel).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </Select>
                    <Input aria-label="Month" type="month" max={todayIso().slice(0, 7)} className="w-auto!" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
                    <ExportButton
                      name={`Expenses ${month}`}
                      rows={() => allExpenses(view)}
                      columns={[
                        ["Expense", (x) => x.ref_no],
                        ["Date", (x) => x.spent_on],
                        ["Branch", (x) => x.branch_name],
                        ["Category", (x) => x.category_name],
                        ["Amount", (x) => Number(x.amount)],
                        ["Description", (x) => x.description],
                        ["Paid to", (x) => x.payee],
                        ["Paid with", (x) => paidWithLabel[x.paid_with]],
                        ["Status", (x) => expenseLabel[x.status]],
                        ["Recorded by", (x) => x.recorded_by],
                        ["Decided by", (x) => x.decided_by],
                      ]}
                    />
                  </>
                )}
              </header>
              {/* Keyed so the list goes back to page 1 when the view changes. */}
              <ExpenseList key={JSON.stringify(view)} view={view} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

function MonthTotals({ from, to }: { from: string; to: string }) {
  const rows = useExpenseTotals(from, to).data;
  if (!rows) return null;
  const approved = rows.reduce((s, r) => s + Number(r.approved), 0);
  const pending = rows.reduce((s, r) => s + Number(r.pending), 0);
  const waiting = rows.reduce((s, r) => s + r.pending_count, 0);
  const top = Object.entries(
    rows.reduce<Record<string, number>>((m, r) => ({ ...m, [r.category_name]: (m[r.category_name] ?? 0) + Number(r.approved) }), {}),
  )
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  return (
    <div className="grid grid-cols-3 gap-3">
      <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm">
        <p className="text-xs text-stone-500">Approved in {new Date(`${from}T00:00:00`).toLocaleString("en-PH", { month: "long" })}</p>
        <p className="num text-xl font-semibold">{formatPeso(approved)}</p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm">
        <p className="text-xs text-stone-500">Waiting for approval</p>
        <p className={`num text-xl font-semibold ${waiting ? "text-amber-700" : ""}`}>{formatPeso(pending)}</p>
        <p className="text-xs text-stone-500">
          {waiting} {waiting === 1 ? "expense" : "expenses"}
        </p>
      </div>
      <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-sm">
        <p className="text-xs text-stone-500">Biggest categories</p>
        {top.length === 0 ? (
          <p className="text-sm text-stone-500">Nothing approved yet</p>
        ) : (
          top.map(([name, v]) => (
            <p key={name} className="flex justify-between text-sm">
              <span>{name}</span>
              <span className="num">{formatPeso(v)}</span>
            </p>
          ))
        )}
      </div>
    </div>
  );
}

function ExpenseList({ view }: { view: ExpenseView }) {
  const [page, setPage] = useState(0);
  const list = useExpenses(view, page);
  return (
    <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty={view.mode === "decide" ? "Nothing waiting for your approval." : "No expenses this month."}>
      {({ rows, total }) => (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr className="border-b border-stone-200">
                <th className="px-4 py-2">Expense</th>
                <th className="px-3 py-2">What for</th>
                <th className="px-3 py-2 text-right">Amount</th>
                <th className="px-3 py-2">Receipt</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((e) => (
                <ExpenseLine key={e.id} e={e} />
              ))}
            </tbody>
          </table>
          <Pager page={page} total={total} size={EXPENSES_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
        </div>
      )}
    </QueryState>
  );
}

function ExpenseLine({ e }: { e: ExpenseRow }) {
  const decide = useDecideExpense();
  const cancel = useCancelExpense();
  const attach = useAttachReceipt();
  const file = useRef<HTMLInputElement>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [openError, setOpenError] = useState<string | null>(null);
  const error = decide.error ?? cancel.error ?? attach.error;

  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        {e.ref_no}
        <span className="block text-xs text-stone-500">
          {formatDate(e.spent_on)} · {e.branch_name}
        </span>
      </td>
      <td className="px-3 py-2">
        <span className="font-medium">{e.category_name}</span>
        <span className="block">{e.description}</span>
        <span className="block text-xs text-stone-500">
          {e.payee && `Paid to ${e.payee} · `}by {e.recorded_by}
        </span>
      </td>
      <td className="num px-3 py-2 text-right font-medium">
        {formatPeso(Number(e.amount))}
        <span className="block text-xs font-normal text-stone-500">{paidWithLabel[e.paid_with]}</span>
      </td>
      <td className="px-3 py-2">
        {e.receipt_path ? (
          <Button variant="ghost" aria-label={`Receipt for ${e.ref_no}`} onClick={() => void openReceipt(e.receipt_path!).catch((x: Error) => setOpenError(x.message))}>
            <Paperclip className="size-4" /> View
          </Button>
        ) : e.no_receipt_reason ? (
          <span className="text-xs text-stone-500">No receipt: {e.no_receipt_reason}</span>
        ) : (
          <Badge tone="red">Missing</Badge>
        )}
        {e.is_mine && e.status === "pending" && !e.receipt_path && (
          <>
            <input
              ref={file}
              type="file"
              accept={ACCEPT}
              aria-label={`Receipt file for ${e.ref_no}`}
              className="hidden"
              onChange={(x) => {
                const f = x.target.files?.[0];
                if (f) attach.mutate({ id: e.id, file: f });
              }}
            />
            <Button variant="ghost" busy={attach.isPending} onClick={() => file.current?.click()}>
              Attach receipt
            </Button>
          </>
        )}
        {openError && <p className="text-xs text-red-700">{openError}</p>}
      </td>
      <td className="px-3 py-2">
        <Badge tone={expenseTone[e.status]}>{expenseLabel[e.status]}</Badge>
        {e.decided_by && (
          <span className="block text-xs text-stone-500">
            {e.decided_by}
            {e.decision_note && `: ${e.decision_note}`}
          </span>
        )}
      </td>
      <td className="px-4 py-2 text-right">
        {rejecting ? (
          <form
            aria-label={`Reject ${e.ref_no}`}
            className="flex items-center justify-end gap-2"
            onSubmit={(x) => {
              x.preventDefault();
              decide.mutate({ id: e.id, approve: false, note });
            }}
          >
            <Input aria-label="Reason" required placeholder="Why (the submitter sees it)" className="w-52!" value={note} onChange={(x) => setNote(x.target.value)} />
            <Button type="submit" variant="danger" busy={decide.isPending}>
              Reject
            </Button>
            <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
              Back
            </Button>
          </form>
        ) : (
          <div className="flex justify-end gap-1">
            {e.can_decide && (
              <>
                <Button variant="primary" aria-label={`Approve ${e.ref_no}`} busy={decide.isPending} onClick={() => decide.mutate({ id: e.id, approve: true, note: null })}>
                  Approve
                </Button>
                <Button variant="ghost" aria-label={`Reject ${e.ref_no}`} onClick={() => setRejecting(true)}>
                  Reject
                </Button>
              </>
            )}
            {e.is_mine && e.status === "pending" && (
              <Button variant="ghost" aria-label={`Cancel ${e.ref_no}`} busy={cancel.isPending} onClick={() => cancel.mutate(e.id)}>
                Cancel
              </Button>
            )}
          </div>
        )}
        {error && <ErrorNote error={error} />}
      </td>
    </tr>
  );
}

function ExpenseForm({ onDone }: { onDone: (msg: string | null) => void }) {
  const { branchesFor, canGlobally } = useAuth();
  const scope = branchesFor("expense.record");
  const branches = (useBranches().data ?? []).filter((b) => b.is_active && (scope === "all" || scope.includes(b.id)));
  const categories = (useCategories().data ?? []).filter((c) => c.is_active);
  const submit = useSubmitExpense();
  const headOffice = canGlobally("expense.record");
  const [branchId, setBranchId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [day, setDay] = useState(todayIso());
  const [amount, setAmount] = useState("");
  const [paidWith, setPaidWith] = useState<PaidWith>("cash");
  const [payee, setPayee] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [reason, setReason] = useState("");
  const branch = branchId ?? (headOffice ? "" : (branches[0]?.id ?? ""));
  const category = categoryId || categories[0]?.id || "";

  async function onSubmit(x: FormEvent) {
    x.preventDefault();
    const e = await submit.mutateAsync({
      day,
      categoryId: category,
      branchId: branch || null,
      amount: Number(amount),
      description,
      payee: blankToNull(payee),
      paidWith,
      noReceiptReason: blankToNull(reason),
      file,
    });
    onDone(e ? `${e.ref_no} recorded for ${formatPeso(Number(amount))}. It waits for approval.` : `${formatPeso(Number(amount))} saved on this computer. It sends when you're back online, then waits for approval.`);
  }

  return (
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label="Record expense" className="space-y-4 rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <h2 className="font-semibold">Record an expense</h2>
      <div className="grid grid-cols-4 gap-3">
        <Field label="Date" required>
          <Input type="date" required max={todayIso()} value={day} onChange={(x) => setDay(x.target.value)} />
        </Field>
        <Field label="For" required>
          <Select required value={branch} onChange={(x) => setBranchId(x.target.value)}>
            {headOffice && <option value="">Head office</option>}
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Category" required>
          <Select required value={category} onChange={(x) => setCategoryId(x.target.value)}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Amount (₱)" required>
          <Input type="number" required min={0.01} step="0.01" value={amount} onChange={(x) => setAmount(x.target.value)} />
        </Field>
        <Field label="What for" required className="col-span-2">
          <Input required placeholder="e.g. Firewood for the cooking pot" value={description} onChange={(x) => setDescription(x.target.value)} />
        </Field>
        <Field label="Paid to">
          <Input placeholder="e.g. Market stall, BUSECO" value={payee} onChange={(x) => setPayee(x.target.value)} />
        </Field>
        <Field label="Paid with" required>
          <Select value={paidWith} onChange={(x) => setPaidWith(x.target.value as PaidWith)}>
            {Object.entries(paidWithLabel).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Receipt (photo or PDF, up to 5 MB)" className="col-span-2">
          <Input type="file" accept={ACCEPT} onChange={(x) => setFile(x.target.files?.[0] ?? null)} />
        </Field>
        {!file && (
          <Field label="No receipt? Say why" required className="col-span-2">
            <Input required placeholder="e.g. Market vendor gives no receipts" value={reason} onChange={(x) => setReason(x.target.value)} />
          </Field>
        )}
      </div>
      {submit.error && <ErrorNote error={submit.error} />}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!category} busy={submit.isPending}>
          Record expense
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Back
        </Button>
      </div>
    </form>
  );
}

function Categories() {
  const q = useCategories();
  const add = useAddCategory();
  const setActive = useSetCategoryActive();
  const [name, setName] = useState("");
  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <form
        aria-label="Add category"
        className="flex items-center gap-2 border-b border-stone-100 px-4 py-2"
        onSubmit={(x) => {
          x.preventDefault();
          void add
            .mutateAsync(name.trim())
            .then(() => setName(""))
            .catch(() => undefined);
        }}
      >
        <Input aria-label="Category name" required placeholder="New category, e.g. Ice" className="w-64!" value={name} onChange={(x) => setName(x.target.value)} />
        <Button type="submit" variant="primary" busy={add.isPending}>
          <Plus className="size-4" /> Add
        </Button>
        {(add.error || setActive.error) && <ErrorNote error={add.error ?? setActive.error} />}
      </form>
      <QueryState query={q} isEmpty={(d) => d.length === 0} empty="No categories.">
        {(rows) => (
          <ul className="grid grid-cols-3 gap-x-6 px-4 py-2 text-sm">
            {rows.map((c) => (
              <li key={c.id} className={`flex items-center justify-between py-1 ${c.is_active ? "" : "text-stone-400"}`}>
                <span>
                  {c.name} {!c.is_active && <Badge>Not used</Badge>}
                </span>
                <Button variant="ghost" onClick={() => setActive.mutate({ id: c.id, active: !c.is_active })}>
                  {c.is_active ? "Stop using" : "Use again"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}

const BUDGET_PAGE = 10;

/** Budget vs actual for a month; finance sets the budgets. */
function Budget() {
  const { canGlobally } = useAuth();
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [branch, setBranch] = useState("all");
  const [page, setPage] = useState(0);
  const q = useBudgets(month);
  const copy = useCopyBudgets();
  const [copied, setCopied] = useState<string | null>(null);
  const manage = canGlobally("expense.approve");
  const rows = (q.data ?? []).filter((r) => branch === "all" || (r.branch_id ?? "") === branch);
  const branchNames = [...new Map((q.data ?? []).map((r) => [r.branch_id ?? "", r.branch_name])).entries()];
  const budget = rows.reduce((s, r) => s + Number(r.budget ?? 0), 0);
  const spent = rows.reduce((s, r) => s + Number(r.spent), 0);

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b border-stone-100 px-4 py-2">
        <p className="flex-1 text-sm">
          Budget <span className="num font-semibold">{formatPeso(budget)}</span> · spent <span className="num font-semibold">{formatPeso(spent)}</span>
          {copied && <span className="ml-3 text-emerald-700">{copied}</span>}
        </p>
        <Select
          aria-label="Branch"
          className="w-44!"
          value={branch}
          onChange={(e) => {
            setBranch(e.target.value);
            setPage(0);
          }}
        >
          <option value="all">All branches</option>
          {branchNames.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        <Input
          aria-label="Budget month"
          type="month"
          className="w-auto!"
          value={month}
          onChange={(e) => {
            if (!e.target.value) return;
            setMonth(e.target.value);
            setPage(0);
            setCopied(null);
          }}
        />
        {manage && (
          <Button
            busy={copy.isPending}
            onClick={() =>
              void copy
                .mutateAsync(month)
                .then((n) => setCopied(n ? `Copied ${n} from last month.` : "Nothing new to copy from last month."))
                .catch(() => undefined)
            }
          >
            Copy last month
          </Button>
        )}
      </header>
      {manage && <BudgetForm month={month} />}
      {copy.error && <ErrorNote error={copy.error} />}
      <QueryState query={q} isEmpty={() => rows.length === 0} empty="No budget or spending this month.">
        {() => (
          <>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-stone-500">
                <tr className="border-b border-stone-200">
                  <th className="px-4 py-2">For</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2 text-right">Budget</th>
                  <th className="px-3 py-2 text-right">Spent</th>
                  <th className="px-3 py-2 text-right">Waiting</th>
                  <th className="px-3 py-2 text-right">Left</th>
                  <th className="px-4 py-2 text-right">Used</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {rows.slice(page * BUDGET_PAGE, page * BUDGET_PAGE + BUDGET_PAGE).map((r) => {
                  const b = r.budget === null ? null : Number(r.budget);
                  const left = b === null ? null : b - Number(r.spent);
                  const used = b ? Math.round((Number(r.spent) / b) * 100) : null;
                  return (
                    <tr key={`${r.branch_id}-${r.category_id}`}>
                      <td className="px-4 py-2">{r.branch_name}</td>
                      <td className="px-3 py-2">{r.category_name}</td>
                      <td className="num px-3 py-2 text-right">{b === null ? <span className="text-stone-400">None</span> : formatPeso(b)}</td>
                      <td className="num px-3 py-2 text-right">{formatPeso(Number(r.spent))}</td>
                      <td className="num px-3 py-2 text-right text-stone-500">{Number(r.pending) ? formatPeso(Number(r.pending)) : "–"}</td>
                      <td className={`num px-3 py-2 text-right ${left !== null && left < 0 ? "font-medium text-red-700" : ""}`}>
                        {left === null ? "–" : left < 0 ? `${formatPeso(-left)} over` : formatPeso(left)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {used === null ? (
                          b === null && Number(r.spent) > 0 ? <Badge tone="amber">No budget</Badge> : "–"
                        ) : (
                          <Badge tone={used > 100 ? "red" : used >= 90 ? "amber" : "green"}>{used}%</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager page={page} total={rows.length} size={BUDGET_PAGE} onPage={setPage} className="border-t border-stone-100 px-4 py-2" />
          </>
        )}
      </QueryState>
    </section>
  );
}

function BudgetForm({ month }: { month: string }) {
  const branches = (useBranches().data ?? []).filter((b) => b.is_active);
  const categories = (useCategories().data ?? []).filter((c) => c.is_active);
  const set = useSetBudget();
  const [branchId, setBranchId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const category = categoryId || categories[0]?.id || "";
  return (
    <form
      aria-label="Set budget"
      className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 py-2"
      onSubmit={(x) => {
        x.preventDefault();
        void set
          .mutateAsync({ month, branchId: branchId || null, categoryId: category, amount: Number(amount) })
          .then(() => setAmount(""))
          .catch(() => undefined);
      }}
    >
      <Select aria-label="Budget for" className="w-44!" value={branchId} onChange={(x) => setBranchId(x.target.value)}>
        <option value="">Head office</option>
        {branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </Select>
      <Select aria-label="Budget category" className="w-56!" value={category} onChange={(x) => setCategoryId(x.target.value)}>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
      <Input aria-label="Budget amount" type="number" required min={0} step="0.01" placeholder="Amount (₱)" className="w-36!" value={amount} onChange={(x) => setAmount(x.target.value)} />
      <Button type="submit" variant="primary" disabled={!category} busy={set.isPending}>
        Set budget
      </Button>
      {set.error && <ErrorNote error={set.error} />}
    </form>
  );
}
