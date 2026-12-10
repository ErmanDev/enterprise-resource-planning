import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { core } from "../lib/supabase";
import { shortDate, todayManila } from "../lib/time";
import { Button, Card, color, ErrorText } from "../ui";

interface Announcement {
  id: string;
  ref_no: string;
  kind: "announcement" | "instruction" | "recognition";
  title: string;
  body: string;
  audience: string;
  requires_ack: boolean;
  posted_by_name: string | null;
  posted_at: string;
  acknowledged_at: string | null;
}

const kindLabel = { announcement: "Announcement", instruction: "Instruction", recognition: "Recognition" } as const;

/** The latest announcements for this person; each one asking for it gets an Acknowledge button. */
export default function AnnouncementsCard({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<Announcement[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    // The five latest are enough on the phone; the desktop app has the full list.
    const { data, error } = await core()
      .from("v_announcements")
      .select("id,ref_no,kind,title,body,audience,requires_ack,posted_by_name,posted_at,acknowledged_at")
      .eq("for_me", true)
      .order("posted_at", { ascending: false })
      .limit(5);
    setError(error ? error.message : null);
    if (!error) setRows(data as Announcement[]);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load, refreshKey]);

  async function acknowledge(id: string) {
    setBusy(id);
    const { error } = await core().rpc("acknowledge_announcement", { p_id: id });
    setError(error ? error.message : null);
    await load();
    setBusy(null);
  }

  if (rows.length === 0) return error ? <ErrorText>{error}</ErrorText> : null;
  const waiting = rows.filter((a) => a.requires_ack && !a.acknowledged_at).length;

  return (
    <Card title={waiting ? `Announcements (${waiting} to acknowledge)` : "Announcements"}>
      {error && <ErrorText>{error}</ErrorText>}
      {rows.map((a) => (
        <View key={a.id} style={s.item}>
          <Text style={s.small}>
            {kindLabel[a.kind]} · {a.posted_by_name ?? "Management"} · {shortDate(todayManila(new Date(a.posted_at)))}
          </Text>
          <Text style={s.title}>{a.title}</Text>
          <Text style={s.body}>{a.body}</Text>
          {a.requires_ack && !a.acknowledged_at ? (
            <Button label="Acknowledge" variant="primary" busy={busy === a.id} disabled={busy !== null} onPress={() => void acknowledge(a.id)} />
          ) : a.acknowledged_at ? (
            <Text style={s.done}>Acknowledged</Text>
          ) : null}
        </View>
      ))}
    </Card>
  );
}

const s = StyleSheet.create({
  item: { gap: 4, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
  small: { fontSize: 13, color: color.muted },
  title: { fontSize: 16, fontWeight: "700", color: color.text },
  body: { fontSize: 15, color: color.text, lineHeight: 22 },
  done: { fontSize: 13, color: color.success, fontWeight: "600" },
});
