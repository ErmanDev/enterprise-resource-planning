import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { fetchAll } from "./export";
import { core, supabase } from "./supabase";
import { save } from "./outbox";
import { isOnline } from "./net";
import { formatPeso } from "./format";
import { PAGE_SIZE } from "./paging";

export type ExpenseStatus = "pending" | "approved" | "rejected" | "cancelled";
export const expenseLabel: Record<ExpenseStatus, string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled" };
export const expenseTone = { pending: "amber", approved: "green", rejected: "red", cancelled: "stone" } as const;
export type PaidWith = "cash" | "gcash" | "bank";
export const paidWithLabel: Record<PaidWith, string> = { cash: "Cash", gcash: "GCash", bank: "Bank" };

export interface ExpenseRow {
  id: string;
  ref_no: string;
  spent_on: string;
  category_id: string;
  category_name: string;
  branch_id: string | null;
  branch_name: string;
  amount: number;
  description: string;
  payee: string | null;
  paid_with: PaidWith;
  receipt_path: string | null;
  no_receipt_reason: string | null;
  status: ExpenseStatus;
  recorded_by: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  is_mine: boolean;
  can_decide: boolean;
}

export interface CategoryRow {
  id: string;
  name: string;
  is_active: boolean;
}

export interface ExpenseTotalRow {
  branch_id: string | null;
  branch_name: string;
  category_name: string;
  approved: number;
  pending: number;
  pending_count: number;
}


export type ExpenseView = { mode: "decide" } | { mode: "list"; status: ExpenseStatus | ""; from: string; to: string };

function check<T>(res: { data: unknown; error: { message: string; code?: string } | null }): T {
  if (res.error) throw new Error(res.error.code === "23505" ? "That category already exists." : res.error.message);
  return res.data as T;
}

const expenseQuery = (view: ExpenseView) => {
  let q = core().from("v_expenses").select("*", { count: "exact" });
  if (view.mode === "decide") return q.eq("can_decide", true).order("spent_on").order("ref_no", { ascending: false });
  q = q.gte("spent_on", view.from).lte("spent_on", view.to);
  if (view.status) q = q.eq("status", view.status);
  return q.order("spent_on", { ascending: false }).order("ref_no", { ascending: false });
};

export const useExpenses = (view: ExpenseView, page: number) =>
  useQuery({
    queryKey: ["expenses", "list", view, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await expenseQuery(view).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as ExpenseRow[], total: res.count ?? 0 };
    },
  });

export const allExpenses = (view: ExpenseView) => fetchAll<ExpenseRow>((from, to) => expenseQuery(view).range(from, to));

export const useExpenseTotals = (from: string, to: string) =>
  useQuery({
    queryKey: ["expenses", "totals", from, to],
    queryFn: async () => check<ExpenseTotalRow[]>(await core().rpc("expense_totals", { p_from: from, p_to: to })),
  });

/** A short fixed list (about fifteen categories). */
export const useCategories = () =>
  useQuery({
    queryKey: ["expenses", "categories"],
    queryFn: async () => check<CategoryRow[]>(await core().from("expense_categories").select("id, name, is_active").order("name")),
  });

function useExpenseMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => void qc.invalidateQueries({ queryKey: ["expenses"] }) });
}

/** Upload into receipts/<expense id>/ and attach it to the expense. */
async function uploadReceipt(expenseId: string, file: File) {
  const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "receipt";
  const path = `${expenseId}/${Date.now()}-${safe}`;
  const up = await supabase.storage.from("receipts").upload(path, file, { contentType: file.type || undefined });
  if (up.error) throw new Error(`The expense was saved but the receipt didn't upload: ${up.error.message}. Try "Attach receipt" again.`);
  return check<ExpenseRow>(await core().rpc("attach_receipt", { p_expense_id: expenseId, p_path: path }));
}

export const useSubmitExpense = () =>
  useExpenseMutation(
    async (v: {
      day: string;
      categoryId: string;
      branchId: string | null;
      amount: number;
      description: string;
      payee: string | null;
      paidWith: PaidWith;
      noReceiptReason: string | null;
      file: File | null;
    }) => {
      // The receipt photo is uploaded right after, so it needs the connection now.
      if (v.file && !isOnline()) throw new Error("Attaching a receipt photo needs internet. Try again when you're back online.");
      const e = check<{ id: string; ref_no: string } | null>(
        await save(
          "core.submit_expense",
          {
            p_spent_on: v.day,
            p_category_id: v.categoryId,
            p_branch_id: v.branchId,
            p_amount: v.amount,
            p_description: v.description,
            p_payee: v.payee,
            p_paid_with: v.paidWith,
            p_no_receipt_reason: v.file ? null : v.noReceiptReason,
          },
          `Expense ${formatPeso(v.amount)}`,
        ),
      );
      if (v.file && e) await uploadReceipt(e.id, v.file);
      return e;
    },
  );

export const useAttachReceipt = () => useExpenseMutation(async (v: { id: string; file: File }) => uploadReceipt(v.id, v.file));

export const useDecideExpense = () =>
  useExpenseMutation(async (v: { id: string; approve: boolean; note: string | null }) =>
    check<{ ref_no: string }>(await core().rpc("decide_expense", { p_expense_id: v.id, p_approve: v.approve, p_note: v.note })),
  );

export const useCancelExpense = () => useExpenseMutation(async (id: string) => check(await core().rpc("cancel_expense", { p_expense_id: id })));

export const useAddCategory = () => useExpenseMutation(async (name: string) => check(await core().from("expense_categories").insert({ name })));

export const useSetCategoryActive = () =>
  useExpenseMutation(async (v: { id: string; active: boolean }) => check(await core().from("expense_categories").update({ is_active: v.active }).eq("id", v.id)));

/** Opens an uploaded file in the browser (or the system viewer in the desktop app) with a link that works for 5 minutes. */
export async function openFile(bucket: "receipts" | "deduction-photos" | "message-files", path: string) {
  const res = await supabase.storage.from(bucket).createSignedUrl(path, 300);
  if (res.error) throw new Error(res.error.message);
  if ("__TAURI_INTERNALS__" in window) await openUrl(res.data.signedUrl);
  else window.open(res.data.signedUrl, "_blank", "noopener");
}
export const openReceipt = (path: string) => openFile("receipts", path);

export interface BudgetRow {
  branch_id: string | null;
  branch_name: string;
  category_id: string;
  category_name: string;
  budget: number | null;
  spent: number;
  pending: number;
}

/** Budget vs actual for one month: one row per branch × category with a budget or spending (a few dozen at most). */
export const useBudgets = (month: string) =>
  useQuery({
    queryKey: ["expenses", "budgets", month],
    queryFn: async () => check<BudgetRow[]>(await core().rpc("budget_vs_actual", { p_month: `${month}-01` })),
  });

export const useSetBudget = () =>
  useExpenseMutation(async (v: { month: string; branchId: string | null; categoryId: string; amount: number }) =>
    check(await core().rpc("set_budget", { p_month: `${v.month}-01`, p_branch_id: v.branchId, p_category_id: v.categoryId, p_amount: v.amount })),
  );

export const useCopyBudgets = () => useExpenseMutation(async (month: string) => check<number>(await core().rpc("copy_budgets", { p_month: `${month}-01` })));
