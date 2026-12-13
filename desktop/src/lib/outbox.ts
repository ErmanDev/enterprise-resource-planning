import { isNetworkError, isOnline, onOnlineChange } from "./net";
import { core } from "./supabase";

// Every day-to-day change goes through here. It is written to this computer
// first, then sent through core.run_once() (which applies it once even if it
// arrives twice). Without a connection it waits and is sent automatically,
// in order, as soon as the server is reachable again.

/** 'schema.function' names the server lets through core.run_once (see the offline_sync migration). */
export type OfflineFn =
  | "core.acknowledge_announcement" | "core.mark_conversation_read" | "core.send_message"
  | "core.start_conversation" | "core.submit_concern" | "core.reply_to_concern"
  | "core.report_equipment_problem" | "core.record_sale" | "core.record_return"
  | "core.submit_branch_report" | "core.record_stock" | "core.record_count" | "core.receive_delivery"
  | "core.reject_delivery" | "core.allocate_to_vendor"
  | "core.record_collection" | "core.record_branch_remittance" | "core.turn_over_collection" | "core.submit_expense"
  | "hr.clock_in" | "hr.clock_out" | "hr.record_attendance" | "hr.update_task";

export interface Op {
  id: string;
  fn: OfflineFn;
  args: Record<string, unknown>;
  /** What the person did, in their words: "Sale ₱120.00", "Clock in". */
  label: string;
  at: string;
  /** For people with several roles: the one this was done in. The server applies and records it under that role. */
  roleId?: string | null;
}
export interface FailedOp extends Op {
  error: string;
}
export interface SyncStatus {
  online: boolean;
  pending: number;
  failed: FailedOp[];
  syncing: boolean;
  /** Set for a few seconds after a change is kept on this computer. */
  justQueued: string | null;
}

type Outcome = { result: unknown } | { error: string };

let userId: string | null = null;
let roleId: string | null = null;
let canSend = false;
let chain: Promise<void> = Promise.resolve();
let syncing = false;
let justQueued: string | null = null;
let justQueuedTimer: ReturnType<typeof setTimeout> | null = null;
const outcomes = new Map<string, Outcome>();
const listeners = new Set<() => void>();
const syncedListeners = new Set<() => void>();

const storeKey = (what: "outbox" | "failed") => `ibms:${userId}:${what}`;
function read<T>(what: "outbox" | "failed"): T[] {
  if (!userId) return [];
  try {
    return JSON.parse(localStorage.getItem(storeKey(what)) ?? "[]") as T[];
  } catch {
    return [];
  }
}
const write = (what: "outbox" | "failed", rows: unknown[]) => userId && localStorage.setItem(storeKey(what), JSON.stringify(rows));

let snapshot: SyncStatus = { online: true, pending: 0, failed: [], syncing: false, justQueued: null };
function emit() {
  snapshot = { online: isOnline(), pending: read<Op>("outbox").length, failed: read<FailedOp>("failed"), syncing, justQueued };
  listeners.forEach((l) => l());
}

/** For useSyncExternalStore. */
export const syncStatus = () => snapshot;
export function onSyncStatus(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
/** Called after a sync run sent at least one change (to refresh what's on screen). */
export function onSynced(fn: () => void): () => void {
  syncedListeners.add(fn);
  return () => syncedListeners.delete(fn);
}

/**
 * Who is signed in, and whether there is a live login to send with. Offline
 * sign-in has none until the connection is back, so changes just wait.
 */
export function setOutboxUser(id: string | null, liveSession: boolean, role: string | null) {
  userId = id;
  roleId = role;
  canSend = Boolean(id) && liveSession;
  emit();
  if (canSend) void flush();
}

async function runFlush() {
  if (!userId || !canSend || !isOnline() || read<Op>("outbox").length === 0) return;
  syncing = true;
  emit();
  let sent = 0;
  for (const op of read<Op>("outbox")) {
    const res = await core().rpc("run_once", { p_op_id: op.id, p_fn: op.fn, p_args: op.args, ...(op.roleId && { p_role_id: op.roleId }) });
    if (res.error && isNetworkError(res.error)) break; // still offline: keep it and the rest, in order
    // Read again before writing: a change saved meanwhile must not be lost.
    write("outbox", read<Op>("outbox").filter((o) => o.id !== op.id));
    if (res.error) {
      write("failed", [...read<FailedOp>("failed"), { ...op, error: res.error.message }]);
      outcomes.set(op.id, { error: res.error.message });
    } else {
      outcomes.set(op.id, { result: (res.data as { result: unknown }).result });
    }
    sent++;
    emit();
  }
  syncing = false;
  emit();
  if (sent) syncedListeners.forEach((l) => l());
}

/** Sends whatever is waiting. Runs are queued one after another, never two at once. */
export function flush(): Promise<void> {
  chain = chain.then(runFlush, runFlush);
  return chain;
}

/**
 * Saves a change: right away when online, otherwise kept here and sent later.
 * Same shape as a Supabase call, plus `queued` (true = waiting on this computer;
 * `data` is then null). A change the server refuses comes back as `error`.
 */
export async function save<T = unknown>(
  fn: OfflineFn,
  args: Record<string, unknown>,
  label: string,
): Promise<{ data: T | null; error: { message: string } | null; queued: boolean }> {
  if (!userId) return { data: null, error: { message: "Not signed in" }, queued: false };
  const op: Op = { id: crypto.randomUUID(), fn, args, label, at: new Date().toISOString(), roleId };
  write("outbox", [...read<Op>("outbox"), op]);
  emit();
  await flush();
  const out = outcomes.get(op.id);
  outcomes.delete(op.id);
  if (!out) {
    justQueued = label;
    if (justQueuedTimer) clearTimeout(justQueuedTimer);
    justQueuedTimer = setTimeout(() => {
      justQueued = null;
      emit();
    }, 6_000);
    emit();
    return { data: null, error: null, queued: true };
  }
  if ("error" in out) {
    // Shown where the person is working, so it doesn't also need to sit in the "not saved" list.
    write("failed", read<FailedOp>("failed").filter((f) => f.id !== op.id));
    emit();
    return { data: null, error: { message: out.error }, queued: false };
  }
  return { data: out.result as T, error: null, queued: false };
}

/** Removes a refused change from the "not saved" list once the person has seen it. */
/** Changes of this kind still waiting on this computer (newest last). */
export const waiting = (fn: OfflineFn): Op[] => read<Op>("outbox").filter((o) => o.fn === fn);

export function dismissFailed(id: string) {
  write("failed", read<FailedOp>("failed").filter((f) => f.id !== id));
  emit();
}

onOnlineChange((on) => {
  emit();
  if (on) void flush();
});
