import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { peso } from "../lib/report";
import { cached } from "../lib/cached";
import { save, waiting, type Op } from "../lib/outbox";
import { core } from "../lib/supabase";
import { clockTime, shortDate } from "../lib/time";
import { Button, Card, color, ErrorText, Field } from "../ui";

interface Delivery {
  id: string;
  ref_no: string;
  planned_on: string;
  status: "assigned" | "dispatched" | "received";
  from_name: string;
  to_name: string;
  plate_no: string | null;
  /** When the driver said it was handed over, and any problem they reported. */
  done_at: string | null;
  driver_note: string | null;
  lines: { product_name: string; qty: number }[];
}
interface OpenReport {
  report_id: string;
  ref_no: string;
  report_date: string;
  location_name: string;
  open: number;
}
interface Pickup {
  ref_no: string;
  location_name: string;
  cash: number;
  gcash: number;
  turned_over: boolean;
}
interface Day {
  is_driver: boolean;
  deliveries?: Delivery[];
  open_reports?: OpenReport[];
  collections?: Pickup[];
}

const statusLabel = { assigned: "To load", dispatched: "On the road", received: "Received" } as const;

/** Delivery drivers only: today's deliveries and money picked up from vendors and kiosks. */
export default function DriverCard({ refreshKey }: { refreshKey: number }) {
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<Op[]>([]); // pickups saved offline, not sent yet
  const [dropoffs, setDropoffs] = useState<string[]>([]); // deliveries confirmed offline, not sent yet

  const load = useCallback(async () => {
    // Before the server read, which takes several seconds to give up without internet.
    setQueued(await waiting("core.record_driver_collection"));
    setDropoffs((await waiting("core.confirm_dropoff")).map((o) => o.args.p_dispatch_id as string));
    const { data, error } = await cached("driver-day", () => core().rpc("driver_day"));
    setError(error ? error.message : null);
    if (data) setDay(data as Day);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load, refreshKey]);

  if (!day?.is_driver) return error ? <ErrorText>{error}</ErrorText> : null;
  const deliveries = day.deliveries ?? [];
  const pickups = day.collections ?? [];

  return (
    <>
      <Card title={`My deliveries${deliveries.length ? ` (${deliveries.length})` : ""}`}>
        {error && <ErrorText>{error}</ErrorText>}
        {deliveries.length === 0 ? (
          <Text style={s.muted}>No deliveries for you right now.</Text>
        ) : (
          deliveries.map((d) => (
            <View key={d.id} style={s.row}>
              <Text style={s.name}>
                {d.from_name} → {d.to_name}
              </Text>
              <Text style={s.detail}>{d.lines.map((l) => `${l.qty} ${l.product_name}`).join(", ")}</Text>
              <Text style={s.small}>
                {statusLabel[d.status]} · {d.ref_no} · {shortDate(d.planned_on)}
                {d.plate_no ? ` · ${d.plate_no}` : ""}
              </Text>
              {d.done_at ? (
                <Text style={s.small}>
                  You handed it over at {clockTime(d.done_at)}
                  {d.driver_note ? `. Problem: ${d.driver_note}` : ""}
                </Text>
              ) : dropoffs.includes(d.id) ? (
                <Text style={s.waiting}>Handed over · saved on this phone, waiting to send</Text>
              ) : (
                d.status !== "assigned" && <DropoffForm d={d} onDone={load} />
              )}
            </View>
          ))
        )}
        <Text style={s.small}>Tap Handed over when the goods are with the receiver. They still count them in on their side.</Text>
      </Card>

      <Card title="Money picked up">
        <CollectForm reports={day.open_reports ?? []} onDone={load} />
        {queued.map((o) => (
          <View key={o.id} style={s.row}>
            <Text style={s.name}>{peso(Number(o.args.p_cash) + Number(o.args.p_gcash))} picked up</Text>
            <Text style={s.waiting}>Saved on this phone · waiting to send</Text>
          </View>
        ))}
        {pickups.map((p) => (
          <View key={p.ref_no} style={s.row}>
            <Text style={s.name}>
              {peso(Number(p.cash) + Number(p.gcash))} from {p.location_name}
            </Text>
            <Text style={s.small}>
              {p.ref_no} · {p.turned_over ? "Handed over to finance" : "With you, hand it to finance"}
            </Text>
          </View>
        ))}
      </Card>
    </>
  );
}

/** The driver confirms the hand-over, with a problem if there was one. The receiver still counts the goods. */
function DropoffForm({ d, onDone }: { d: Delivery; onDone: () => Promise<void> }) {
  const [problem, setProblem] = useState<string | null>(null); // null = no problem to report
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (problem !== null && !problem.trim()) return setError("Say what was wrong, or tap No problem.");
    setBusy(true);
    setError(null);
    const { error } = await save("core.confirm_dropoff", { p_dispatch_id: d.id, p_problem: problem?.trim() || null }, `Handed over ${d.ref_no}`);
    setBusy(false);
    if (error) return setError(error.message);
    await onDone();
  }

  return (
    <View style={[s.gap, { marginTop: 6 }]}>
      {problem !== null && <Field label="What was wrong?" placeholder="e.g. 5 eggs cracked, 10 pieces missing" value={problem} onChangeText={setProblem} />}
      {error && <ErrorText>{error}</ErrorText>}
      <View style={s.actions}>
        <View style={s.flex}>
          <Button label="Handed over" variant="primary" busy={busy} onPress={() => void confirm()} />
        </View>
        <View style={s.flex}>
          <Button
            label={problem === null ? "Report problem" : "No problem"}
            disabled={busy}
            onPress={() => {
              setProblem(problem === null ? "" : null);
              setError(null);
            }}
          />
        </View>
      </View>
    </View>
  );
}

function CollectForm({ reports, onDone }: { reports: OpenReport[]; onDone: () => Promise<void> }) {
  const [pick, setPick] = useState<string | null>(null);
  const [cash, setCash] = useState("");
  const [gcash, setGcash] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const report = reports.find((r) => r.report_id === pick);

  if (reports.length === 0) return <Text style={s.muted}>No vendor or kiosk owes money right now.</Text>;

  async function submit() {
    if (!report) return;
    const c = Number(cash || 0);
    const g = Number(gcash || 0);
    if (!(c >= 0 && g >= 0) || c + g <= 0) return setError("Enter the cash or GCash you received.");
    if (c + g > Number(report.open) + 0.005) return setError(`Only ${peso(Number(report.open))} is still owed.`);
    setBusy(true);
    setError(null);
    const { error } = await save(
      "core.record_driver_collection",
      { p_report_id: report.report_id, p_cash: c, p_gcash: g, p_note: note.trim() || null },
      `Pickup from ${report.location_name}`,
    );
    setBusy(false);
    if (error) return setError(error.message);
    setPick(null);
    setCash("");
    setGcash("");
    setNote("");
    await onDone();
  }

  return (
    <View style={s.gap}>
      <Text style={s.small}>Who paid you?</Text>
      {reports.map((r) => (
        <Pressable
          key={r.report_id}
          accessibilityRole="radio"
          accessibilityState={{ selected: pick === r.report_id }}
          onPress={() => {
            setPick(r.report_id);
            setCash(String(Number(r.open)));
            setError(null);
          }}
          style={[s.choice, pick === r.report_id && s.chosen]}
        >
          <Text style={s.detail}>{r.location_name}</Text>
          <Text style={s.small}>
            owes {peso(Number(r.open))} · {r.ref_no} · {shortDate(r.report_date)}
          </Text>
        </Pressable>
      ))}
      {report && (
        <>
          <View style={s.actions}>
            <View style={s.flex}>
              <Field label="Cash" keyboardType="decimal-pad" value={cash} onChangeText={setCash} />
            </View>
            <View style={s.flex}>
              <Field label="GCash" keyboardType="decimal-pad" value={gcash} onChangeText={setGcash} />
            </View>
          </View>
          <Field label="Note (optional)" value={note} onChangeText={setNote} />
          {error && <ErrorText>{error}</ErrorText>}
          <Button label="Save pickup" variant="primary" busy={busy} onPress={() => void submit()} />
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  row: { gap: 2, paddingTop: 10, borderTopWidth: 1, borderTopColor: color.line },
  name: { fontSize: 16, fontWeight: "600", color: color.text },
  detail: { fontSize: 15, color: color.text },
  muted: { fontSize: 14, color: color.muted },
  small: { fontSize: 13, color: color.muted },
  waiting: { fontSize: 13, color: color.warn, fontWeight: "600" },
  gap: { gap: 8 },
  actions: { flexDirection: "row", gap: 8 },
  flex: { flex: 1 },
  choice: { padding: 10, borderRadius: 10, borderWidth: 1, borderColor: color.line },
  chosen: { borderColor: color.brand, backgroundColor: color.brandSoft },
});
