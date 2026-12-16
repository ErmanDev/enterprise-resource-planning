import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { cached } from "../lib/cached";
import { useDraft } from "../lib/drafts";
import { save, waiting, type Op } from "../lib/outbox";
import { core } from "../lib/supabase";
import { shortDate, todayManila } from "../lib/time";
import { Button, Card, color, ErrorText, Field } from "../ui";

type Kind = "concern" | "question" | "suggestion" | "feedback";
interface Concern {
  id: string;
  ref_no: string;
  kind: Kind;
  subject: string;
  status: "open" | "in_review" | "resolved";
  is_confidential: boolean;
  last_activity_at: string;
  resolution_note: string | null;
  resolved_by_name: string | null;
  reply_count: number;
}
interface Reply {
  id: number;
  body: string;
  author_name: string | null;
  is_mine: boolean;
}

const kindLabel: Record<Kind, string> = { concern: "Concern", question: "Question", suggestion: "Suggestion", feedback: "Feedback" };
const statusLabel = { open: "Waiting", in_review: "Being looked at", resolved: "Resolved" } as const;

/** My concerns, questions, suggestions and feedback to management, and their answers. */
export default function ConcernsCard({ refreshKey }: { refreshKey: number }) {
  const [mine, setMine] = useState<Concern[]>([]);
  const [queued, setQueued] = useState<Op[]>([]); // raised or answered offline, not sent yet
  const [raising, setRaising] = useDraft("concern:raising", false);
  const [kind, setKind] = useDraft<Kind>("concern:kind", "concern");
  const [subject, setSubject] = useDraft("concern:subject", "");
  const [body, setBody] = useDraft("concern:body", "");
  const [confidential, setConfidential] = useDraft("concern:confidential", false);
  const [open, setOpen] = useDraft<string | null>("concern:open", null);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [answer, setAnswer] = useDraft("concern:answer", "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    // My three latest; the rest are on the desktop app.
    const { data, error } = await cached("concerns", () =>
      core()
        .from("v_concerns")
        .select("id,ref_no,kind,subject,status,is_confidential,last_activity_at,resolution_note,resolved_by_name,reply_count")
        .eq("is_mine", true)
        .order("last_activity_at", { ascending: false })
        .limit(3),
    );
    setError(error ? error.message : null);
    if (data) setMine(data as Concern[]);
    setQueued([...(await waiting("core.submit_concern")), ...(await waiting("core.reply_to_concern"))]);
  }, []);

  const loadReplies = useCallback(async (id: string) => {
    const { data, error } = await cached(`concern-replies:${id}`, () =>
      core().from("v_concern_replies").select("id,body,author_name,is_mine").eq("concern_id", id).order("id").limit(100),
    );
    setError(error ? error.message : null);
    setReplies((data as Reply[] | null) ?? []);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loadReplies() only sets state after its await
    if (open) void loadReplies(open);
  }, [open, loadReplies]);

  async function raise() {
    setBusy(true);
    const { error } = await save("core.submit_concern", { p_kind: kind, p_subject: subject, p_body: body, p_confidential: confidential }, `Concern: ${subject.trim()}`);
    setError(error ? error.message : null);
    if (!error) {
      setRaising(false);
      setSubject("");
      setBody("");
      setConfidential(false);
      await load();
    }
    setBusy(false);
  }

  function toggle(id: string) {
    setAnswer("");
    setReplies([]);
    setOpen(open === id ? null : id);
  }

  async function reply(id: string) {
    setBusy(true);
    const { error } = await save("core.reply_to_concern", { p_id: id, p_body: answer }, "Answer to a concern");
    setError(error ? error.message : null);
    if (!error) {
      setAnswer("");
      await Promise.all([loadReplies(id), load()]);
    }
    setBusy(false);
  }

  const chip = (on: boolean, label: string, onPress: () => void) => (
    <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={[s.chip, on && s.chipOn]}>
      <Text style={s.chipText}>{label}</Text>
    </Pressable>
  );

  return (
    <Card title="My concerns & feedback">
      {error && <ErrorText>{error}</ErrorText>}
      {raising ? (
        <>
          <View style={s.chips}>{(Object.keys(kindLabel) as Kind[]).map((k) => chip(kind === k, kindLabel[k], () => setKind(k)))}</View>
          <Field label="Subject" placeholder="e.g. Eggs arrive late" value={subject} onChangeText={setSubject} />
          <Field label="Details" value={body} onChangeText={setBody} multiline />
          <View style={s.chips}>{chip(confidential, "Confidential (only the CEO, COO and HR see it)", () => setConfidential((v) => !v))}</View>
          <View style={s.actions}>
            <View style={s.flex}>
              <Button label="Cancel" onPress={() => setRaising(false)} />
            </View>
            <View style={s.flex}>
              <Button label="Send to management" variant="primary" busy={busy} disabled={busy || !subject.trim() || !body.trim()} onPress={() => void raise()} />
            </View>
          </View>
        </>
      ) : (
        <Button label="Raise a concern or feedback" onPress={() => setRaising(true)} />
      )}
      {queued
        .filter((o) => o.fn === "core.submit_concern")
        .map((o) => (
          <View key={o.id} style={s.item}>
            <Text style={s.title}>{String(o.args.p_subject)}</Text>
            <Text style={s.waiting}>Saved on this phone · waiting to send</Text>
          </View>
        ))}
      {mine.map((c) => (
        <View key={c.id} style={s.item}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${c.subject}, ${statusLabel[c.status]}`} onPress={() => toggle(c.id)}>
            <Text style={s.title}>{c.subject}</Text>
            <Text style={[s.small, c.status === "resolved" && s.good]}>
              {[statusLabel[c.status], kindLabel[c.kind], c.is_confidential ? "Confidential" : null, `${c.reply_count} ${c.reply_count === 1 ? "answer" : "answers"}`, shortDate(todayManila(new Date(c.last_activity_at)))]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Pressable>
          {c.status === "resolved" && <Text style={s.body}>{`${c.resolved_by_name ?? "Management"}: ${c.resolution_note}`}</Text>}
          {open === c.id && (
            <>
              {replies.map((r) => (
                <Text key={r.id} style={[s.reply, r.is_mine && s.replyMine]}>
                  <Text style={s.strong}>{r.is_mine ? "You" : r.author_name}: </Text>
                  {r.body}
                </Text>
              ))}
              {queued
                .filter((o) => o.fn === "core.reply_to_concern" && o.args.p_id === c.id)
                .map((o) => (
                  <Text key={o.id} style={[s.reply, s.replyMine]}>
                    <Text style={s.strong}>You (waiting to send): </Text>
                    {String(o.args.p_body)}
                  </Text>
                ))}
              <Field label={c.status === "resolved" ? "Not sorted? Answer to open it again" : "Your answer"} value={answer} onChangeText={setAnswer} multiline />
              <Button label="Send answer" busy={busy} disabled={busy || !answer.trim()} onPress={() => void reply(c.id)} />
            </>
          )}
        </View>
      ))}
    </Card>
  );
}

const s = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 40, justifyContent: "center", paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: color.border },
  chipOn: { borderColor: color.brand, backgroundColor: color.brandSoft },
  chipText: { fontSize: 14, color: color.text },
  actions: { flexDirection: "row", gap: 8 },
  flex: { flex: 1 },
  item: { gap: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
  title: { fontSize: 15, fontWeight: "600", color: color.text },
  small: { fontSize: 13, color: color.muted },
  good: { color: color.success, fontWeight: "600" },
  waiting: { fontSize: 13, color: color.warn, fontWeight: "600" },
  body: { fontSize: 14, color: color.text },
  strong: { fontWeight: "700" },
  reply: { fontSize: 14, color: color.text, backgroundColor: color.page, padding: 8, borderRadius: 8 },
  replyMine: { backgroundColor: color.brandSoft },
});
