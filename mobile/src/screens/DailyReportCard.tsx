import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { emptyDraft, newId, peso, shouldRetry, soldOf, totals, toOutgoing, type DayRow, type Draft, type LineInput, type Outgoing } from "../lib/report";
import { activeRoleId, refreshStatus, sendOnce } from "../lib/outbox";
import type { Outlet } from "../lib/outlets";
import { flushSales } from "../lib/saleOutbox";
import { core } from "../lib/supabase";
import { clockTime, shortDate, todayManila } from "../lib/time";
import { Button, Card, color, ErrorText, Field } from "../ui";

interface SentLine {
  product: string;
  sold: number;
  ending: number;
  damaged: number;
  returned: number;
}

interface SentReport {
  ref_no: string;
  accounted_value: number;
  cash_sales: number;
  gcash_sales: number;
  difference: number;
  created_at: string;
  lines: SentLine[] | null;
}

// Everything is kept per person on the phone, so a shared phone never mixes vendors.
const read = async <T,>(k: string): Promise<T | null> => {
  const v = await AsyncStorage.getItem(k);
  return v ? (JSON.parse(v) as T) : null;
};
// Recounts the sync status too: the waiting reports are part of it.
const write = (k: string, v: unknown) => AsyncStorage.setItem(k, JSON.stringify(v)).then(refreshStatus);

/**
 * The vendor's end-of-day report. Works offline: the day's stock is kept from
 * the last time the phone was online, the form is saved as it is typed, and a
 * finished report waits on the phone until it can be sent. Hidden in roles
 * that have no own stock (`kinds` empty), but still sends what is waiting.
 */
export default function DailyReportCard({ me, kinds, refreshKey }: { me: string; kinds: Outlet["kind"][]; refreshKey: number }) {
  const day = todayManila();
  const k = (...parts: string[]) => `ibms:${me}:${parts.join(":")}`;
  const [outlets, setOutlets] = useState<Outlet[] | null>(null);
  const [picked, setPicked] = useState(0);
  const [rows, setRows] = useState<DayRow[] | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [sent, setSent] = useState<SentReport | null>(null);
  const [draft, setDraftState] = useState<Draft>(emptyDraft());
  const [outbox, setOutbox] = useState<Outgoing[]>([]);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const outlet = outlets?.[picked] ?? outlets?.[0];

  /** Sends whatever is waiting. Stops at the first connection problem. */
  const flush = useCallback(async () => {
    // Sales rung up on the phone go first: the server only takes a sale made before the day's report if it arrives first.
    const sales = await flushSales(me);
    const box = (await read<Outgoing[]>(`ibms:${me}:outbox`)) ?? [];
    if (sales.left.length) {
      setOffline(true);
      setOutbox(box);
      return;
    }
    const left: Outgoing[] = [];
    let stop = false;
    for (const item of box) {
      if (stop) {
        left.push(item);
        continue;
      }
      const { error: err } = await sendOnce(
        item.client_id,
        "core.submit_vendor_report",
        {
          p_client_id: item.client_id,
          p_location_id: item.location_id,
          p_report_date: item.report_date,
          p_lines: item.lines,
          p_cash: item.cash,
          p_gcash: item.gcash,
          p_concerns: item.concerns,
        },
        item.role_id,
      );
      if (err && shouldRetry(err)) {
        setOffline(true);
        stop = true;
        left.push(item);
      } else if (err) {
        // Refused: the form comes back with what they typed, to fix and send again.
        setError(`Your report for ${shortDate(item.report_date)} wasn't accepted: ${err.message}`);
      } else {
        await AsyncStorage.removeItem(`ibms:${me}:draft:${item.location_id}:${item.report_date}`);
      }
    }
    await write(`ibms:${me}:outbox`, left);
    setOutbox(left);
  }, [me]);

  /** The person's vendor stock or kiosks: the server's list, or the saved one when offline. */
  const load = useCallback(async () => {
    if (!kinds.length) {
      setOutlets([]);
      return [];
    }
    const cached = ((await read<Outlet[]>(`ibms:${me}:outlets`)) ?? []).filter((x) => kinds.includes(x.kind));
    const o = await core()
      .from("v_inventory_locations")
      .select("id,name,kind")
      .eq("is_active", true)
      .in("kind", kinds)
      .or(`employee_id.eq.${me},attendant_id.eq.${me}`)
      .order("name");
    if (o.error) {
      if (!shouldRetry(o.error)) setError(o.error.message);
      setOffline(true);
      setOutlets(cached);
      return cached;
    }
    const list = o.data as Outlet[];
    await write(`ibms:${me}:outlets`, list);
    setOutlets(list);
    return list;
  }, [me, kinds]);

  const loadDay = useCallback(
    async (loc: Outlet) => {
      const key = (...parts: string[]) => `ibms:${me}:${parts.join(":")}`;
      const today = todayManila();
      setDraftState((await read<Draft>(key("draft", loc.id, today))) ?? emptyDraft());
      const cached = await read<{ rows: DayRow[]; at: string }>(key("day", loc.id, today));
      setRows(cached?.rows ?? null);
      setFetchedAt(cached?.at ?? null);
      setSent(await read<SentReport>(key("sent", loc.id, today)));
      const [d, r] = await Promise.all([
        core().rpc("vendor_day", { p_location_id: loc.id, p_day: today }),
        core()
          .from("v_vendor_reports")
          .select("ref_no,accounted_value,cash_sales,gcash_sales,difference,created_at,lines")
          .eq("location_id", loc.id)
          .eq("report_date", today)
          .maybeSingle(),
      ]);
      const err = d.error ?? r.error;
      if (err) {
        if (!shouldRetry(err)) setError(err.message);
        setOffline(true);
        return;
      }
      setOffline(false);
      const at = new Date().toISOString();
      setRows(d.data as DayRow[]);
      setFetchedAt(at);
      await write(key("day", loc.id, today), { rows: d.data, at });
      setSent(r.data as SentReport | null);
      if (r.data) await write(key("sent", loc.id, today), r.data);
    },
    [me],
  );

  const refresh = useCallback(async () => {
    setError(null);
    await flush();
    const list = await load();
    const loc = list[picked] ?? list[0];
    if (loc) await loadDay(loc);
  }, [flush, load, loadDay, picked]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refresh() only sets state after its awaits
    void refresh();
  }, [refresh, refreshKey]);

  // Try again when the app comes back to the front, and every 30 s while something waits.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && void refresh());
    const timer = outbox.length ? setInterval(() => void refresh(), 30_000) : null;
    return () => {
      sub.remove();
      if (timer) clearInterval(timer);
    };
  }, [refresh, outbox.length]);

  if (!outlets || outlets.length === 0 || !outlet) return null;

  const setDraft = (next: Draft) => {
    setDraftState(next);
    void write(k("draft", outlet.id, day), next);
  };
  const setLine = (id: string, patch: Partial<LineInput>) =>
    setDraft({ ...draft, lines: { ...draft.lines, [id]: { ...(draft.lines[id] ?? { ending: "", damaged: "", returned: "" }), ...patch } } });

  async function send() {
    if (!outlet || !rows) return;
    setBusy(true);
    const box = [...((await read<Outgoing[]>(k("outbox"))) ?? []), { ...toOutgoing(newId(), outlet.id, day, rows, draft), role_id: activeRoleId() }];
    await write(k("outbox"), box);
    setOutbox(box);
    await refresh();
    setBusy(false);
  }

  const waiting = outbox.find((o) => o.location_id === outlet.id && o.report_date === day);
  const t = rows ? totals(rows, draft) : null;
  const digits = (v: string) => v.replace(/[^0-9]/g, "");
  const money = (v: string) => v.replace(/[^0-9.]/g, "");

  return (
    <Card title={`Today's report · ${outlet.name}`}>
      {outlets.length > 1 && (
        <View style={s.chips}>
          {outlets.map((o, i) => (
            <Pressable key={o.id} accessibilityRole="button" accessibilityState={{ selected: o.id === outlet.id }} onPress={() => setPicked(i)} style={[s.chip, o.id === outlet.id && s.chipOn]}>
              <Text style={s.chipText}>{o.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {error && <ErrorText>{error}</ErrorText>}

      {waiting ? (
        <>
          <Text style={s.body}>{"Saved on this phone. It will send by itself when you're back online."}</Text>
          <Button label="Try sending now" busy={busy} onPress={() => void refresh()} />
        </>
      ) : sent ? (
        <>
          <Text style={s.body}>
            Sent at <Text style={s.strong}>{clockTime(sent.created_at)}</Text> · {sent.ref_no}
          </Text>
          {(sent.lines ?? []).map((l) => (
            <Text key={l.product} style={s.small}>
              {l.product}: sold {l.sold} ({l.ending} left, {l.damaged} damaged, {l.returned} returned)
            </Text>
          ))}
          <Text style={s.body}>
            Accounted sales <Text style={s.strong}>{peso(Number(sent.accounted_value))}</Text> · your money {peso(Number(sent.cash_sales) + Number(sent.gcash_sales))}
          </Text>
          <Difference value={Number(sent.difference)} />
        </>
      ) : !rows ? (
        <Text style={s.muted}>{offline ? "Connect to the internet once today to load your stock." : "Loading…"}</Text>
      ) : (
        <>
          {rows.length === 0 && <Text style={s.muted}>No stock today. You can still send your money and concerns.</Text>}
          {rows.map((r) => {
            const sold = soldOf(r, draft.lines[r.product_id]);
            const line = draft.lines[r.product_id];
            return (
              <View key={r.product_id} style={s.product}>
                <Text style={s.productName}>
                  {r.product_name}
                  {r.unit_price !== null ? ` · ${peso(Number(r.unit_price))}` : ""}
                </Text>
                <Text style={s.small}>
                  Had today: {r.expected_end} ({r.opening} opening + {r.received} received
                  {r.other_changes ? `, ${r.other_changes > 0 ? "+" : "−"}${Math.abs(r.other_changes)} other` : ""})
                </Text>
                <View style={s.row}>
                  {(["ending", "damaged", "returned"] as const).map((f) => (
                    <View key={f} style={{ flex: 1 }}>
                      <Field
                        label={{ ending: "Left", damaged: "Damaged", returned: "Returned" }[f]}
                        accessibilityLabel={`${{ ending: "Left", damaged: "Damaged", returned: "Returned" }[f]}, ${r.product_name}`}
                        keyboardType="number-pad"
                        placeholder={f === "ending" ? "" : "0"}
                        value={line?.[f] ?? ""}
                        onChangeText={(v) => setLine(r.product_id, { [f]: digits(v) })}
                      />
                    </View>
                  ))}
                </View>
                <Text style={sold !== null && sold < 0 ? s.danger : s.small}>
                  {sold === null ? "Fill in how many are left" : sold < 0 ? `That's more than the ${r.expected_end} you had` : `Sold ${sold}${r.unit_price !== null ? ` · ${peso(sold * Number(r.unit_price))}` : ""}`}
                </Text>
              </View>
            );
          })}
          <View style={s.product}>
            <Text style={s.body}>
              Accounted sales <Text style={s.strong}>{peso(t?.accounted ?? 0)}</Text>
            </Text>
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Field label="Cash" keyboardType="decimal-pad" placeholder="0" value={draft.cash} onChangeText={(v) => setDraft({ ...draft, cash: money(v) })} />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="GCash" keyboardType="decimal-pad" placeholder="0" value={draft.gcash} onChangeText={(v) => setDraft({ ...draft, gcash: money(v) })} />
              </View>
            </View>
            {outlet.kind === "kiosk" && <Text style={s.small}>{"Only money from sales you didn't ring up. Sales rung up on the phone are already counted."}</Text>}
            <Text style={s.small}>{"Deductions you paid from your sales aren't taken off here. Add them under Deductions."}</Text>
            {t?.ready && <Difference value={t.difference} />}
            <Field label="Concerns (optional)" multiline value={draft.concerns} onChangeText={(v) => setDraft({ ...draft, concerns: v })} />
          </View>
          {offline && fetchedAt && (
            <Text style={s.small}>{`You're offline. Stock as of ${clockTime(fetchedAt)}. You can still fill in and send; it goes when you're back online.`}</Text>
          )}
          <Button label="Send report" variant="primary" busy={busy} disabled={!t?.ready} onPress={() => void send()} />
        </>
      )}
    </Card>
  );
}

function Difference({ value }: { value: number }) {
  if (Math.abs(value) < 0.005) return <Text style={s.ok}>Your money matches the accounted sales.</Text>;
  return value < 0 ? <Text style={s.danger}>{peso(-value)} short of the accounted sales</Text> : <Text style={s.body}>{peso(value)} more than the accounted sales</Text>;
}

const s = StyleSheet.create({
  body: { fontSize: 16, color: color.text, lineHeight: 24 },
  strong: { fontWeight: "700" },
  muted: { fontSize: 15, color: color.muted },
  small: { fontSize: 13, color: color.muted },
  danger: { fontSize: 14, color: color.danger, fontWeight: "600" },
  ok: { fontSize: 14, color: color.success, fontWeight: "600" },
  product: { gap: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
  productName: { fontSize: 16, fontWeight: "600", color: color.text },
  row: { flexDirection: "row", gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 40, justifyContent: "center", paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: color.border },
  chipOn: { borderColor: color.brand, backgroundColor: color.brandSoft },
  chipText: { fontSize: 14, color: color.text },
});
