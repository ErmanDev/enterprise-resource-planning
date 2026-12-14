import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
import { isNetworkError, isOnline, onOnlineChange } from "./net";
import { setCacheOwner } from "./cached";
import { core } from "./supabase";

// Every change made on the phone goes through here (kiosk sales and the
// vendor report keep their own queues, which this counts too). It is written
// to the phone first, then sent through core.run_once() (applied once even if
// it arrives twice). Without a connection it waits and is sent automatically,
// in order, as soon as the server is reachable again.

/** 'schema.function' names the server lets through core.run_once (see the offline_sync migration). */
export type OfflineFn =
  | "core.acknowledge_announcement" | "core.mark_conversation_read" | "core.send_message"
  | "core.start_conversation" | "core.submit_concern" | "core.reply_to_concern"
  | "core.report_equipment_problem" | "core.record_driver_collection"
  | "core.submit_deduction" | "core.receive_delivery" | "core.reject_delivery" | "core.confirm_dropoff"
  | "hr.clock_in" | "hr.clock_out" | "hr.update_task";

export interface Op {
  id: string;
  fn: OfflineFn;
  args: Record<string, unknown>;
  /** What the person did, in their words: "Clock in", "Message". */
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
}

type Outcome = { result: unknown } | { error: string };

let userId: string | null = null;
let employeeId: string | null = null;
let roleId: string | null = null;
let canSend = false;
let chain: Promise<void> = Promise.resolve();
let syncing = false;
const outcomes = new Map<string, Outcome>();
const listeners = new Set<() => void>();
const syncedListeners = new Set<() => void>();

const storeKey = (what: "ops" | "failed") => `ibms:${userId}:${what}`;
async function read<T>(what: "ops" | "failed"): Promise<T[]> {
  if (!userId) return [];
  try {
    return JSON.parse((await AsyncStorage.getItem(storeKey(what))) ?? "[]") as T[];
  } catch {
    return [];
  }
}
const write = async (what: "ops" | "failed", rows: unknown[]) => {
  if (userId) await AsyncStorage.setItem(storeKey(what), JSON.stringify(rows));
};
const count = async (k: string) => ((JSON.parse((await AsyncStorage.getItem(k)) ?? "[]") as unknown[]) ?? []).length;

let snapshot: SyncStatus = { online: true, pending: 0, failed: [], syncing: false };
async function emit() {
  const [ops, failed, sales, reports] = await Promise.all([
    read<Op>("ops"),
    read<FailedOp>("failed"),
    employeeId ? count(`ibms:${employeeId}:sales-outbox`) : 0,
    employeeId ? count(`ibms:${employeeId}:outbox`) : 0,
  ]);
  snapshot = { online: isOnline(), pending: ops.length + sales + reports, failed, syncing };
  listeners.forEach((l) => l());
}

/** For useSyncExternalStore. */
export const syncStatus = () => snapshot;
export function onSyncStatus(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
/** Called after the connection comes back or a sync run sent something (to refresh the screens). */
export function onSynced(fn: () => void): () => void {
  syncedListeners.add(fn);
  return () => {
    syncedListeners.delete(fn);
  };
}
/** Counts again (e.g. after a kiosk sale or a report was queued or sent by its own card). */
export const refreshStatus = () => void emit();

/**
 * Who is signed in, and whether there is a live login to send with. Offline
 * sign-in has none until the connection is back, so changes just wait.
 */
export function setOutboxUser(id: string | null, employee: string | null, liveSession: boolean, role: string | null) {
  userId = id;
  employeeId = employee;
  roleId = role;
  setCacheOwner(id && role ? `${id}:${role}` : id);
  canSend = Boolean(id) && liveSession;
  void emit();
  if (canSend) void flush();
}

/** The active role, for people with several: kept with every change made on the phone. */
export const activeRoleId = () => roleId;

/** Applies one change on the server (once, even if it arrives twice), in the role it was made in. */
export const sendOnce = (id: string, fn: string, args: Record<string, unknown>, role?: string | null) =>
  core().rpc("run_once", { p_op_id: id, p_fn: fn, p_args: args, ...(role && { p_role_id: role }) });

async function runFlush() {
  if (!userId || !canSend || !isOnline() || (await read<Op>("ops")).length === 0) return;
  syncing = true;
  await emit();
  let sent = 0;
  for (const op of await read<Op>("ops")) {
    const res = await sendOnce(op.id, op.fn, op.args, op.roleId);
    if (res.error && isNetworkError(res.error)) break; // still offline: keep it and the rest, in order
    // Read again before writing: a change saved meanwhile must not be lost.
    await write("ops", (await read<Op>("ops")).filter((o) => o.id !== op.id));
    if (res.error) {
      await write("failed", [...(await read<FailedOp>("failed")), { ...op, error: res.error.message }]);
      outcomes.set(op.id, { error: res.error.message });
    } else {
      outcomes.set(op.id, { result: (res.data as { result: unknown }).result });
    }
    sent++;
  }
  syncing = false;
  await emit();
  if (sent) syncedListeners.forEach((l) => l());
}

/** Sends whatever is waiting. Runs are queued one after another, never two at once. */
export function flush(): Promise<void> {
  chain = chain.then(runFlush, runFlush);
  return chain;
}

/**
 * Saves a change: right away when online, otherwise kept on the phone and sent
 * later. Same shape as a Supabase call, plus `queued` (true = waiting on the
 * phone; `data` is then null). A change the server refuses comes back as `error`.
 */
export async function save<T = unknown>(
  fn: OfflineFn,
  args: Record<string, unknown>,
  label: string,
): Promise<{ data: T | null; error: { message: string } | null; queued: boolean }> {
  if (!userId) return { data: null, error: { message: "Not signed in" }, queued: false };
  const op: Op = { id: randomUUID(), fn, args, label, at: new Date().toISOString(), roleId };
  await write("ops", [...(await read<Op>("ops")), op]);
  await emit();
  await flush();
  const out = outcomes.get(op.id);
  outcomes.delete(op.id);
  if (!out) return { data: null, error: null, queued: true };
  if ("error" in out) {
    // Shown where the person is working, so it doesn't also need to sit in the "not saved" list.
    await write("failed", (await read<FailedOp>("failed")).filter((f) => f.id !== op.id));
    await emit();
    return { data: null, error: { message: out.error }, queued: false };
  }
  return { data: out.result as T, error: null, queued: false };
}

/** Changes of this kind still waiting on the phone (cards show them as "waiting to send"). */
export async function waiting(fn: OfflineFn): Promise<Op[]> {
  return (await read<Op>("ops")).filter((o) => o.fn === fn);
}

/** Removes a refused change from the "not saved" list once the person has seen it. */
export async function dismissFailed(id: string) {
  await write("failed", (await read<FailedOp>("failed")).filter((f) => f.id !== id));
  await emit();
}

onOnlineChange((on) => {
  void emit();
  if (!on) return;
  void flush();
  syncedListeners.forEach((l) => l()); // back online: screens reload by themselves
});
