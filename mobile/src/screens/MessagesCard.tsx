import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { hr, core } from "../lib/supabase";
import { clockTime, shortDate, todayManila } from "../lib/time";
import { Button, Card, color, ErrorText, Field } from "../ui";

interface Conversation {
  id: string;
  is_group: boolean;
  title: string | null;
  last_message_at: string;
  last_body: string | null;
  last_is_mine: boolean;
  unread: number;
}
interface Message {
  id: number;
  body: string;
  created_at: string;
  sender_name: string | null;
  is_mine: boolean;
}
interface Colleague {
  id: string;
  full_name: string;
  position_title: string | null;
}

const when = (iso: string) => (todayManila(new Date(iso)) === todayManila() ? clockTime(iso) : shortDate(todayManila(new Date(iso))));

/** Messages with colleagues and management: the latest conversations, one open at a time. */
export default function MessagesCard({ me, refreshKey }: { me: string; refreshKey: number }) {
  const [list, setList] = useState<Conversation[]>([]);
  const [open, setOpen] = useState<Conversation | null>(null);
  const [thread, setThread] = useState<Message[]>([]);
  const [composing, setComposing] = useState(false);
  const [people, setPeople] = useState<Colleague[]>([]);
  const [search, setSearch] = useState("");
  const [to, setTo] = useState<Colleague | null>(null);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    // The five latest conversations; older ones are on the desktop app.
    const { data, error } = await core().from("v_conversations").select("id,is_group,title,last_message_at,last_body,last_is_mine,unread").order("last_message_at", { ascending: false }).limit(5);
    setError(error ? error.message : null);
    if (!error) setList(data as Conversation[]);
  }, []);

  const loadThread = useCallback(async (c: Conversation) => {
    // The latest 15 messages; the full history is on the desktop app.
    const { data, error } = await core().from("v_messages").select("id,body,created_at,sender_name,is_mine").eq("conversation_id", c.id).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(15);
    setError(error ? error.message : null);
    if (!error) setThread((data as Message[]).reverse());
    if (c.unread > 0) await core().rpc("mark_conversation_read", { p_conversation_id: c.id });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load, refreshKey]);

  async function openConversation(c: Conversation) {
    setComposing(false);
    setOpen(c);
    setBody("");
    await loadThread(c);
    await load();
  }

  async function startComposing() {
    setOpen(null);
    setComposing(true);
    setTo(null);
    setBody("");
    if (people.length === 0) {
      const { data, error } = await hr().from("v_staff_names").select("id,full_name,position_title").order("full_name").limit(500);
      setError(error ? error.message : null);
      if (!error) setPeople((data as Colleague[]).filter((p) => p.id !== me));
    }
  }

  async function send() {
    setBusy(true);
    if (open) {
      const { error } = await core().rpc("send_message", { p_conversation_id: open.id, p_body: body });
      setError(error ? error.message : null);
      if (!error) {
        setBody("");
        await loadThread(open);
        await load();
      }
    } else if (to) {
      const { data, error } = await core().rpc("start_conversation", { p_member_ids: [to.id], p_body: body, p_title: null });
      setError(error ? error.message : null);
      if (!error) {
        await load();
        await openConversation({ id: data as string, is_group: false, title: to.full_name, last_message_at: new Date().toISOString(), last_body: body, last_is_mine: true, unread: 0 });
      }
    }
    setBusy(false);
  }

  const unread = list.reduce((n, c) => n + c.unread, 0);
  const matches = search.trim() ? people.filter((p) => p.full_name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 6) : [];

  return (
    <Card title={unread ? `Messages (${unread} new)` : "Messages"}>
      {error && <ErrorText>{error}</ErrorText>}
      {open ? (
        <>
          <Text style={s.title}>{open.title}</Text>
          {thread.map((m) => (
            <View key={m.id} style={[s.bubble, m.is_mine ? s.mine : s.theirs]}>
              {!m.is_mine && open.is_group && <Text style={s.small}>{m.sender_name}</Text>}
              <Text style={[s.body, m.is_mine && s.mineText]}>{m.body}</Text>
              <Text style={[s.small, m.is_mine && s.mineText]}>{when(m.created_at)}</Text>
            </View>
          ))}
          <Field label="Message" value={body} onChangeText={setBody} multiline maxLength={4000} />
          <View style={s.actions}>
            <View style={s.flex}>
              <Button label="All messages" onPress={() => setOpen(null)} />
            </View>
            <View style={s.flex}>
              <Button label="Send" variant="primary" busy={busy} disabled={busy || !body.trim()} onPress={() => void send()} />
            </View>
          </View>
        </>
      ) : composing ? (
        <>
          {to ? (
            <Text style={s.title}>To {to.full_name}</Text>
          ) : (
            <>
              <Field label="To" placeholder="Type a name" value={search} onChangeText={setSearch} />
              {matches.map((p) => (
                <Pressable key={p.id} accessibilityRole="button" onPress={() => setTo(p)} style={s.row}>
                  <Text style={s.body}>{p.full_name}</Text>
                  <Text style={s.small}>{p.position_title}</Text>
                </Pressable>
              ))}
            </>
          )}
          <Field label="Message" value={body} onChangeText={setBody} multiline maxLength={4000} />
          <View style={s.actions}>
            <View style={s.flex}>
              <Button label="Cancel" onPress={() => setComposing(false)} />
            </View>
            <View style={s.flex}>
              <Button label="Send" variant="primary" busy={busy} disabled={busy || !to || !body.trim()} onPress={() => void send()} />
            </View>
          </View>
        </>
      ) : (
        <>
          {list.length === 0 && <Text style={s.small}>No messages yet.</Text>}
          {list.map((c) => (
            <Pressable key={c.id} accessibilityRole="button" accessibilityLabel={`Open conversation with ${c.title}`} onPress={() => void openConversation(c)} style={s.row}>
              <Text style={[s.body, c.unread > 0 && s.strong]}>
                {c.title}
                {c.unread > 0 ? ` · ${c.unread} new` : ""}
              </Text>
              <Text style={s.small} numberOfLines={1}>
                {c.last_is_mine ? "You: " : ""}
                {c.last_body} · {when(c.last_message_at)}
              </Text>
            </Pressable>
          ))}
          <Button label="New message" onPress={() => void startComposing()} />
        </>
      )}
    </Card>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 16, fontWeight: "700", color: color.text },
  row: { gap: 2, paddingVertical: 10, borderTopWidth: 1, borderTopColor: color.line, minHeight: 48, justifyContent: "center" },
  body: { fontSize: 15, color: color.text },
  strong: { fontWeight: "700" },
  small: { fontSize: 13, color: color.muted },
  bubble: { maxWidth: "85%", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, gap: 2 },
  mine: { alignSelf: "flex-end", backgroundColor: color.brand },
  theirs: { alignSelf: "flex-start", backgroundColor: color.line },
  mineText: { color: color.white },
  actions: { flexDirection: "row", gap: 8 },
  flex: { flex: 1 },
});
