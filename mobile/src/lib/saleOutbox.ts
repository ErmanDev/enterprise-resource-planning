import AsyncStorage from "@react-native-async-storage/async-storage";
import { shouldRetry } from "./report";
import type { OutgoingSale } from "./sale";
import { activeRoleId, refreshStatus, sendOnce } from "./outbox";

// Kept per person, so a shared phone never mixes attendants.
const key = (me: string) => `ibms:${me}:sales-outbox`;

export async function waitingSales(me: string): Promise<OutgoingSale[]> {
  const v = await AsyncStorage.getItem(key(me));
  return v ? (JSON.parse(v) as OutgoingSale[]) : [];
}

export async function queueSale(me: string, sale: OutgoingSale) {
  await AsyncStorage.setItem(key(me), JSON.stringify([...(await waitingSales(me)), { ...sale, role_id: activeRoleId() }]));
  refreshStatus();
}

/**
 * Sends waiting sales in the order they were made, stopping at the first
 * connection problem. A sale the server refuses is taken off the phone and
 * reported. The list is read again before saving, so a sale queued meanwhile
 * (or by another card flushing at the same time) is never lost.
 */
export async function flushSales(me: string): Promise<{ left: OutgoingSale[]; refused: string[]; offline: boolean }> {
  const done = new Set<string>();
  const refused: string[] = [];
  let offline = false;
  for (const s of await waitingSales(me)) {
    const { error } = await sendOnce(
      s.client_id,
      "core.record_sale",
      { p_client_id: s.client_id, p_location_id: s.location_id, p_lines: s.lines, p_cash: s.cash, p_gcash: s.gcash, p_sold_at: s.sold_at },
      s.role_id,
    );
    if (error && shouldRetry(error)) {
      offline = true;
      break;
    }
    if (error) refused.push(`A sale of ₱${s.total.toFixed(2)} wasn't accepted: ${error.message}`);
    done.add(s.client_id);
  }
  const left = (await waitingSales(me)).filter((s) => !done.has(s.client_id));
  await AsyncStorage.setItem(key(me), JSON.stringify(left));
  refreshStatus();
  return { left, refused, offline };
}
