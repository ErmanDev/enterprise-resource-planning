import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { cached } from "../lib/cached";
import { save, waiting, type Op } from "../lib/outbox";
import type { Outlet } from "../lib/outlets";
import { attachPhoto } from "../lib/photo";
import { peso } from "../lib/report";
import { core } from "../lib/supabase";
import { lastDays, shortDate, todayManila } from "../lib/time";
import { Button, Card, color, ErrorText, Field } from "../ui";

type Category = "salary" | "other";
interface Deduction {
  id: string;
  ref_no: string;
  deduct_on: string;
  category: Category;
  amount: number;
  description: string;
  attachment_path: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled";
  decided_by: string | null;
  decision_note: string | null;
}

const categoryLabel: Record<Category, string> = { salary: "Salaries", other: "Others" };
const statusLabel = { pending: "Waiting for approval", approved: "Approved", rejected: "Not approved", cancelled: "Cancelled" } as const;

/** Vendors and kiosk attendants: salaries and other costs to take off the day's remittance once management approves. */
export default function DeductionsCard({ outlets, refreshKey }: { outlets: Outlet[]; refreshKey: number }) {
  const [rows, setRows] = useState<Deduction[]>([]);
  const [queued, setQueued] = useState<Op[]>([]); // entered offline, not sent yet
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const ids = outlets.map((o) => o.id).join(",");

  const load = useCallback(async () => {
    // Before the server read, which takes several seconds to give up without internet.
    setQueued(await waiting("core.submit_deduction"));
    // The latest five; what each day comes to is under "My remittance".
    const d = await cached("deductions", () =>
      core()
        .from("v_deductions")
        .select("id,ref_no,deduct_on,category,amount,description,attachment_path,status,decided_by,decision_note")
        .in("location_id", ids.split(","))
        .neq("status", "cancelled")
        .order("created_at", { ascending: false })
        .limit(5),
    );
    setError(d.error ? d.error.message : null);
    if (d.data) setRows(d.data as Deduction[]);
  }, [ids]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load, refreshKey]);

  async function cancel(d: Deduction) {
    setBusy(d.id);
    setDone(null);
    const { error } = await core().rpc("cancel_deduction", { p_deduction_id: d.id });
    await load();
    if (error) setError(error.message);
    setBusy(null);
  }

  async function photo(d: Deduction, from: "camera" | "library") {
    setBusy(d.id);
    setDone(null);
    const r = await attachPhoto(d.id, from);
    await load();
    if (r.error) setError(r.error);
    else if (r.attached) setDone(`Photo added to ${d.ref_no}.`);
    setBusy(null);
  }

  return (
    <Card title="Deductions">
      {error && <ErrorText>{error}</ErrorText>}
      {done && !open && <Text style={s.done}>{done}</Text>}
      {open ? (
        <DeductionForm
          outlets={outlets}
          onClose={async (msg) => {
            setOpen(false);
            setDone(msg);
            await load();
          }}
        />
      ) : (
        <>
          <Text style={s.small}>Salaries and other costs you paid from your sales. They come off what you remit once management approves them.</Text>
          <Button
            label="Add a deduction"
            onPress={() => {
              setOpen(true);
              setDone(null);
            }}
          />
        </>
      )}
      {queued.map((o) => (
        <View key={o.id} style={s.row}>
          <Text style={s.name}>
            {peso(Number(o.args.p_amount))} · {categoryLabel[o.args.p_category as Category]}
          </Text>
          <Text style={s.detail}>{String(o.args.p_description)}</Text>
          <Text style={s.waiting}>Saved on this phone · waiting to send</Text>
        </View>
      ))}
      {rows.map((d) => (
        <View key={d.id} style={s.row}>
          <Text style={s.name}>
            {peso(Number(d.amount))} · {categoryLabel[d.category]}
          </Text>
          <Text style={s.detail}>{d.description}</Text>
          <Text style={[s.small, d.status === "approved" && s.ok, d.status === "rejected" && s.danger]}>
            {statusLabel[d.status]}
            {d.decided_by ? ` by ${d.decided_by}` : ""}
            {d.decision_note ? `: ${d.decision_note}` : ""}
          </Text>
          <Text style={s.small}>
            {d.ref_no} · for {shortDate(d.deduct_on)}
            {d.attachment_path ? " · photo attached" : ""}
          </Text>
          {d.status === "pending" && (
            <View style={s.actions}>
              {!d.attachment_path && (
                <>
                  <Button label="Take photo" disabled={busy !== null} onPress={() => void photo(d, "camera")} />
                  <Button label="Choose photo" disabled={busy !== null} onPress={() => void photo(d, "library")} />
                </>
              )}
              <Button label="Cancel it" busy={busy === d.id} disabled={busy !== null} onPress={() => void cancel(d)} />
            </View>
          )}
        </View>
      ))}
    </Card>
  );
}

function DeductionForm({ outlets, onClose }: { outlets: Outlet[]; onClose: (msg: string | null) => Promise<void> }) {
  const [outletId, setOutletId] = useState(outlets[0].id);
  const [category, setCategory] = useState<Category>("salary");
  const [day, setDay] = useState(todayManila());
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const value = Number(amount || 0);
    if (!(value > 0)) return setError("Enter an amount more than zero.");
    if (!reason.trim()) return setError("Say what the deduction is for.");
    setBusy(true);
    setError(null);
    const { data, error, queued } = await save<{ ref_no: string }>(
      "core.submit_deduction",
      { p_location_id: outletId, p_day: day, p_category: category, p_amount: value, p_description: reason.trim() },
      `Deduction: ${peso(value)}`,
    );
    setBusy(false);
    if (error) return setError(error.message);
    await onClose(queued || !data ? null : `${data.ref_no} sent for approval. You can add a photo below.`);
  }

  const chip = (key: string, label: string, on: boolean, pick: () => void) => (
    <Pressable key={key} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={pick} style={[s.chip, on && s.chipOn]}>
      <Text style={s.chipText}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={s.gap}>
      {outlets.length > 1 && (
        <>
          <Text style={s.label}>Where?</Text>
          <View style={s.chips}>{outlets.map((o) => chip(o.id, o.name, o.id === outletId, () => setOutletId(o.id)))}</View>
        </>
      )}
      <Text style={s.label}>What kind?</Text>
      <View style={s.chips}>{(["salary", "other"] as const).map((c) => chip(c, categoryLabel[c], c === category, () => setCategory(c)))}</View>
      <Text style={s.label}>{"Which day's sales does it come from?"}</Text>
      <View style={s.chips}>{lastDays(7).map((d, i) => chip(d, i === 0 ? "Today" : shortDate(d), d === day, () => setDay(d)))}</View>
      <Field label="Amount (₱)" keyboardType="decimal-pad" value={amount} onChangeText={(v) => setAmount(v.replace(/[^0-9.]/g, ""))} />
      <Field label="Description or reason" placeholder={category === "salary" ? "e.g. Helper, one day" : "e.g. Salt and vinegar"} value={reason} onChangeText={setReason} />
      {error && <ErrorText>{error}</ErrorText>}
      <Button label="Send for approval" variant="primary" busy={busy} onPress={() => void submit()} />
      <Button label="Close" disabled={busy} onPress={() => void onClose(null)} />
    </View>
  );
}

const s = StyleSheet.create({
  gap: { gap: 10 },
  row: { gap: 2, paddingTop: 10, borderTopWidth: 1, borderTopColor: color.line },
  name: { fontSize: 16, fontWeight: "600", color: color.text },
  detail: { fontSize: 15, color: color.text },
  small: { fontSize: 13, color: color.muted },
  ok: { color: color.success, fontWeight: "600" },
  danger: { color: color.danger, fontWeight: "600" },
  done: { fontSize: 14, color: color.success, fontWeight: "600" },
  waiting: { fontSize: 13, color: color.warn, fontWeight: "600" },
  label: { fontSize: 14, fontWeight: "600", color: color.text },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 6 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 22, borderWidth: 1, borderColor: color.border },
  chipOn: { borderColor: color.brand, backgroundColor: color.brandSoft },
  chipText: { fontSize: 14, color: color.text },
});
