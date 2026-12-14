import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { cached } from "../lib/cached";
import { save, waiting } from "../lib/outbox";
import type { Outlet } from "../lib/outlets";
import { core } from "../lib/supabase";
import { Button, Card, color, ErrorText, Field } from "../ui";

interface Arriving {
  id: string;
  ref_no: string;
  from_name: string;
  to_name: string;
  driver_name: string | null;
  released_by: string | null;
  lines: { product_id: string; product_name: string; qty: number }[];
}

/** Goods on the way to the person's own vendor stock or kiosk: they count them in here. Hidden when nothing is coming. */
export default function ReceiveCard({ outlets, refreshKey, onReceived }: { outlets: Outlet[]; refreshKey: number; onReceived: () => void }) {
  const [rows, setRows] = useState<Arriving[]>([]);
  const [queued, setQueued] = useState<string[]>([]); // deliveries counted in or rejected offline, not sent yet
  const [error, setError] = useState<string | null>(null);
  const ids = outlets.map((o) => o.id).join(",");

  const load = useCallback(async () => {
    // Before the server read, which takes several seconds to give up without internet.
    const ops = [...(await waiting("core.receive_delivery")), ...(await waiting("core.reject_delivery"))];
    setQueued(ops.map((o) => o.args.p_dispatch_id as string));
    const d = await cached("arriving", () =>
      core()
        .from("v_dispatches")
        .select("id,ref_no,from_name,to_name,driver_name,released_by,lines")
        .eq("status", "dispatched")
        .in("to_location_id", ids.split(","))
        .eq("can_receive", true)
        .order("dispatched_at")
        .limit(20), // only what is on the road to one person
    );
    setError(d.error ? d.error.message : null);
    if (d.data) setRows(d.data as Arriving[]);
  }, [ids]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load, refreshKey]);

  if (rows.length === 0) return error ? <ErrorText>{error}</ErrorText> : null;
  return (
    <Card title={`Goods coming to you (${rows.length})`}>
      {error && <ErrorText>{error}</ErrorText>}
      {rows.map((d) => (
        <Delivery
          key={d.id}
          d={d}
          queued={queued.includes(d.id)}
          onDone={async () => {
            await load();
            onReceived();
          }}
        />
      ))}
    </Card>
  );
}

function Delivery({ d, queued, onDone }: { d: Arriving; queued: boolean; onDone: () => Promise<void> }) {
  const [got, setGot] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = (id: string) => got[id] ?? "";
  const over = d.lines.some((l) => Number(count(l.product_id)) > l.qty);
  const ready = !over && d.lines.every((l) => count(l.product_id) !== "");
  const short = ready ? d.lines.reduce((t, l) => t + l.qty - Number(count(l.product_id)), 0) : 0;

  async function confirm() {
    if (short > 0 && !note.trim()) return setError("Say what happened to the missing pieces.");
    setBusy(true);
    setError(null);
    const { error } = await save(
      "core.receive_delivery",
      { p_dispatch_id: d.id, p_lines: d.lines.map((l) => ({ product_id: l.product_id, received: Number(count(l.product_id)) })), p_note: note.trim() || null },
      `Received ${d.ref_no}`,
    );
    setBusy(false);
    if (error) return setError(error.message);
    await onDone();
  }

  async function reject() {
    setBusy(true);
    setError(null);
    const { error } = await save("core.reject_delivery", { p_dispatch_id: d.id, p_reason: note.trim() }, `Rejected ${d.ref_no}`);
    setBusy(false);
    if (error) return setError(error.message);
    await onDone();
  }

  return (
    <View style={s.row}>
      <Text style={s.name}>
        {d.from_name} → {d.to_name}
      </Text>
      <Text style={s.small}>
        {d.ref_no}
        {d.driver_name ? ` · driver ${d.driver_name}` : " · picked up"}
        {d.released_by ? ` · released by ${d.released_by}` : ""}
      </Text>
      {queued ? (
        <Text style={s.waiting}>Answered on this phone · waiting to send</Text>
      ) : rejecting ? (
        <>
          <Text style={s.small}>{`${d.lines.map((l) => `${l.qty} ${l.product_name}`).join(", ")} will go back to ${d.from_name}. Nothing is added to your stock.`}</Text>
          <Field label="Why are you rejecting it?" value={note} onChangeText={setNote} />
          {error && <ErrorText>{error}</ErrorText>}
          <View style={s.actions}>
            <View style={{ flex: 1 }}>
              <Button label="Go back" disabled={busy} onPress={() => setRejecting(false)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Reject all" variant="danger" busy={busy} disabled={!note.trim()} onPress={() => void reject()} />
            </View>
          </View>
        </>
      ) : (
        <>
          {d.lines.map((l) => (
            <Field
              key={l.product_id}
              label={`${l.product_name}: ${l.qty} sent, how many arrived?`}
              keyboardType="number-pad"
              value={count(l.product_id)}
              onChangeText={(v) => setGot({ ...got, [l.product_id]: v.replace(/[^0-9]/g, "") })}
            />
          ))}
          {over && <Text style={s.danger}>{"That's more than what was sent."}</Text>}
          {short > 0 && <Field label={`${short} missing. What happened?`} value={note} onChangeText={setNote} />}
          {error && <ErrorText>{error}</ErrorText>}
          <Button label="Confirm received" variant="primary" busy={busy} disabled={!ready} onPress={() => void confirm()} />
          <Button label="Reject the delivery" disabled={busy} onPress={() => setRejecting(true)} />
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  row: { gap: 8, paddingTop: 10, borderTopWidth: 1, borderTopColor: color.line },
  actions: { flexDirection: "row", gap: 8 },
  name: { fontSize: 16, fontWeight: "600", color: color.text },
  small: { fontSize: 13, color: color.muted },
  danger: { fontSize: 14, color: color.danger, fontWeight: "600" },
  waiting: { fontSize: 13, color: color.warn, fontWeight: "600" },
});
