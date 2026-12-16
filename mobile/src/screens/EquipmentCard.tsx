import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { cached } from "../lib/cached";
import { useDraft } from "../lib/drafts";
import { save, waiting, type Op } from "../lib/outbox";
import { core } from "../lib/supabase";
import { shortDate, todayManila } from "../lib/time";
import { Button, Card, color, ErrorText, Field } from "../ui";

type Kind = "damaged" | "missing" | "defective" | "insufficient";
type Request = "none" | "repair" | "replacement" | "supplies";
interface Item {
  item: "equipment" | "supply";
  id: string;
  label: string;
}
interface Report {
  id: string;
  ref_no: string;
  kind: Kind;
  request: Request;
  status: "open" | "approved" | "rejected" | "resolved";
  description: string;
  equipment_name: string | null;
  supply_name: string | null;
  reported_at: string;
  decided_by_name: string | null;
  decision_note: string | null;
  resolution_note: string | null;
}

const kindLabel: Record<Kind, string> = { damaged: "Damaged", missing: "Missing", defective: "Defective", insufficient: "Not enough" };
const requestLabel: Record<Request, string> = { none: "Just reporting", repair: "Repair", replacement: "Replacement", supplies: "More supplies" };
const statusLabel = { open: "Waiting", approved: "Approved", rejected: "Turned down", resolved: "Done" } as const;

/** Report broken, missing or short equipment and supplies, and follow what happens to the report. */
export default function EquipmentCard({ refreshKey }: { refreshKey: number }) {
  const [items, setItems] = useState<Item[]>([]);
  const [mine, setMine] = useState<Report[]>([]);
  const [open, setOpen] = useDraft("equipment:open", false);
  const [picked, setPicked] = useDraft<Item | null>("equipment:item", null);
  const [kind, setKind] = useDraft<Kind>("equipment:kind", "damaged");
  const [request, setRequest] = useDraft<Request>("equipment:request", "repair");
  const [details, setDetails] = useDraft("equipment:details", "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [queued, setQueued] = useState<Op[]>([]); // reported offline, not sent yet

  const load = useCallback(async () => {
    const [i, r, q] = await Promise.all([
      cached("report-items", () => core().rpc("my_report_items")),
      // My three latest reports; the rest are on the desktop app.
      cached("equipment-reports", () =>
        core()
          .from("v_equipment_reports")
          .select("id,ref_no,kind,request,status,description,equipment_name,supply_name,reported_at,decided_by_name,decision_note,resolution_note")
          .eq("is_mine", true)
          .order("reported_at", { ascending: false })
          .limit(3),
      ),
      waiting("core.report_equipment_problem"),
    ]);
    const err = i.error ?? r.error;
    setError(err ? err.message : null);
    if (i.data) setItems(i.data as Item[]);
    if (r.data) setMine(r.data as Report[]);
    setQueued(q);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load, refreshKey]);

  async function send() {
    setBusy(true);
    const { data, error, queued } = await save<{ ref_no: string }>(
      "core.report_equipment_problem",
      {
        p_kind: kind,
        p_request: request,
        p_equipment_id: picked?.item === "equipment" ? picked.id : null,
        p_supply_id: picked?.item === "supply" ? picked.id : null,
        p_description: details,
      },
      `Equipment problem: ${picked?.label ?? "Other"}`,
    );
    setError(error ? error.message : null);
    if (!error) {
      setSent(queued || !data ? "Saved on this phone. It goes to your manager when you're back online." : `${data.ref_no} sent to your manager.`);
      setOpen(false);
      setPicked(null);
      setDetails("");
      await load();
    }
    setBusy(false);
  }

  const chip = <T extends string>(value: T, current: T, label: string, set: (v: T) => void) => (
    <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: value === current }} onPress={() => set(value)} style={[s.chip, value === current && s.chipOn]}>
      <Text style={s.chipText}>{label}</Text>
    </Pressable>
  );

  return (
    <Card title="Equipment problems">
      {error && <ErrorText>{error}</ErrorText>}
      {sent && !open && <Text style={s.done}>{sent}</Text>}
      {open ? (
        <>
          <Text style={s.label}>What is it?</Text>
          <View style={s.chips}>
            {items.map((i) => (
              <Pressable key={i.id} accessibilityRole="button" accessibilityState={{ selected: picked?.id === i.id }} onPress={() => setPicked(i)} style={[s.chip, picked?.id === i.id && s.chipOn]}>
                <Text style={s.chipText}>{i.label}</Text>
              </Pressable>
            ))}
            <Pressable accessibilityRole="button" accessibilityState={{ selected: picked === null }} onPress={() => setPicked(null)} style={[s.chip, picked === null && s.chipOn]}>
              <Text style={s.chipText}>Something else</Text>
            </Pressable>
          </View>
          <Text style={s.label}>{"What's wrong?"}</Text>
          <View style={s.chips}>{(Object.keys(kindLabel) as Kind[]).map((k) => chip(k, kind, kindLabel[k], setKind))}</View>
          <Text style={s.label}>What do you need?</Text>
          <View style={s.chips}>{(Object.keys(requestLabel) as Request[]).map((k) => chip(k, request, requestLabel[k], setRequest))}</View>
          <Field label="Details" placeholder="e.g. The lid doesn't close" value={details} onChangeText={setDetails} multiline />
          <View style={s.actions}>
            <View style={s.flex}>
              <Button label="Cancel" onPress={() => setOpen(false)} />
            </View>
            <View style={s.flex}>
              <Button label="Send to manager" variant="primary" busy={busy} disabled={busy || !details.trim()} onPress={() => void send()} />
            </View>
          </View>
        </>
      ) : (
        <Button
          label="Report a problem"
          onPress={() => {
            setSent(null);
            setOpen(true);
          }}
        />
      )}
      {queued.map((o) => (
        <View key={o.id} style={s.item}>
          <Text style={s.title}>{o.label.replace("Equipment problem: ", "")}</Text>
          <Text style={s.waiting}>Saved on this phone · waiting to send</Text>
        </View>
      ))}
      {mine.map((r) => (
        <View key={r.id} style={s.item}>
          <Text style={s.title}>
            {r.equipment_name ?? r.supply_name ?? "Other"} · {kindLabel[r.kind]}
          </Text>
          <Text style={[s.small, r.status === "rejected" && s.bad, r.status === "resolved" && s.good]}>
            {[statusLabel[r.status], r.request !== "none" ? requestLabel[r.request] : null, shortDate(todayManila(new Date(r.reported_at))), r.ref_no].filter(Boolean).join(" · ")}
          </Text>
          {(r.decision_note || r.resolution_note) && <Text style={s.body}>{r.resolution_note ?? `${r.decided_by_name ?? "Management"}: ${r.decision_note}`}</Text>}
        </View>
      ))}
    </Card>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 14, fontWeight: "600", color: color.text },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 40, justifyContent: "center", paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: color.border },
  chipOn: { borderColor: color.brand, backgroundColor: color.brandSoft },
  chipText: { fontSize: 14, color: color.text },
  actions: { flexDirection: "row", gap: 8 },
  flex: { flex: 1 },
  item: { gap: 4, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
  title: { fontSize: 15, fontWeight: "600", color: color.text },
  small: { fontSize: 13, color: color.muted },
  body: { fontSize: 14, color: color.text },
  bad: { color: color.danger, fontWeight: "600" },
  good: { color: color.success, fontWeight: "600" },
  done: { fontSize: 14, color: color.success },
  waiting: { fontSize: 13, color: color.warn, fontWeight: "600" },
});
