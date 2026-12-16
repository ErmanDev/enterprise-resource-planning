import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, BackHandler, FlatList, Image, Keyboard, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cached } from "../lib/cached";
import { useDraft } from "../lib/drafts";
import { onNewMessage } from "../lib/live";
import { isOnline } from "../lib/net";
import { onSyncStatus, save, waiting, type Op } from "../lib/outbox";
import { core, hr } from "../lib/supabase";
import { clockTime, lastDays, shortDate, todayManila } from "../lib/time";
import { color, ErrorText } from "../ui";

interface Conversation {
  id: string;
  is_group: boolean;
  title: string | null;
  last_message_at: string;
  last_body: string | null;
  last_sender_name: string | null;
  last_is_mine: boolean;
  unread: number;
  member_count: number;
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
/** An open conversation, or one about to start with `personId` (no id until the first message is sent). */
interface Chat {
  id: string | null;
  personId: string | null;
  title: string;
  isGroup: boolean;
  members: number;
  unread: boolean;
}

const LIST_STEP = 15;
const THREAD_STEP = 30;

/** "Today", "Yesterday" or "Dec 4", in Manila. */
function dayLabel(iso: string): string {
  const day = todayManila(new Date(iso));
  const [today, yesterday] = lastDays(2);
  return day === today ? "Today" : day === yesterday ? "Yesterday" : shortDate(day);
}
const listTime = (iso: string) => (dayLabel(iso) === "Today" ? clockTime(iso) : dayLabel(iso));
const firstName = (name: string | null) => name?.split(" ")[0] ?? "";

/** Loads now, whenever a message arrives, and every 15 seconds in case a weak connection missed one. */
function useFresh(load: () => Promise<void>) {
  useEffect(() => {
    void load();
    const off = onNewMessage(() => void load());
    const timer = setInterval(() => void load(), 15_000);
    return () => {
      off();
      clearInterval(timer);
    };
  }, [load]);
}

/** The messages section, full screen: the conversations, an open one, or picking who to write to. */
export default function Messages({ me, refreshKey, header }: { me: string; refreshKey: number; header: ReactNode }) {
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<Conversation[] | null>(null);
  const [limit, setLimit] = useState(LIST_STEP);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState<Op[]>([]); // first messages written offline, not sent yet
  const [view, setView] = useState<Chat | "new" | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await cached("conversations", () =>
      core()
        .from("v_conversations")
        .select("id,is_group,title,last_message_at,last_body,last_sender_name,last_is_mine,unread,member_count")
        .order("last_message_at", { ascending: false })
        .order("id")
        .limit(limit + 1),
    );
    setError(error ? error.message : null);
    const rows = data as Conversation[] | null;
    setList((cur) => rows?.slice(0, limit) ?? cur ?? []);
    if (rows) setMore(rows.length > limit);
    setStarting(await waiting("core.start_conversation"));
  }, [limit]);
  useFresh(load);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    if (refreshKey) void load();
  }, [load, refreshKey]);

  // Android back goes to the conversations first.
  const onList = view === null;
  useEffect(() => {
    if (onList) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setView(null);
      return true;
    });
    return () => sub.remove();
  }, [onList]);

  const back = () => {
    setView(null);
    void load();
  };

  return (
    <>
      {/* Kept while a conversation is open, so going back is instant and at the same place. */}
      <View style={[s.flex, !onList && s.hidden]}>
        <View style={s.top}>
          {header}
          {error && <ErrorText>{error}</ErrorText>}
        </View>
        <FlatList
          data={list ?? []}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ paddingBottom: insets.bottom + 88 }}
          onEndReached={() => more && setLimit((n) => n + LIST_STEP)}
          ListHeaderComponent={
            <>
              {starting.map((o) => {
                const name = o.label.replace("Message to ", "");
                const chat: Chat = { id: null, personId: (o.args.p_member_ids as string[])[0], title: name, isGroup: false, members: 2, unread: false };
                return <Row key={o.id} title={name} isGroup={false} preview={`You: ${String(o.args.p_body)}`} time="Waiting to send" unread={0} onPress={() => setView(chat)} />;
              })}
            </>
          }
          renderItem={({ item: c }) => (
            <Row
              title={c.title ?? "Conversation"}
              isGroup={c.is_group}
              preview={`${c.last_is_mine ? "You: " : c.is_group && c.last_sender_name ? `${firstName(c.last_sender_name)}: ` : ""}${c.last_body ?? ""}`}
              time={listTime(c.last_message_at)}
              unread={c.unread}
              onPress={() => setView({ id: c.id, personId: null, title: c.title ?? "Conversation", isGroup: c.is_group, members: c.member_count, unread: c.unread > 0 })}
            />
          )}
          ListEmptyComponent={
            starting.length ? undefined : list === null ? (
              <Text style={s.empty}>Loading…</Text>
            ) : (
              <View style={s.emptyBox}>
                <Text style={s.emptyTitle}>No messages yet</Text>
                <Text style={s.empty}>Write to a colleague or your manager. Their answer shows up here.</Text>
              </View>
            )
          }
        />
        <Pressable accessibilityRole="button" onPress={() => setView("new")} style={({ pressed }) => [s.fab, { bottom: insets.bottom + 16 }, pressed && s.pressed]}>
          <Image source={require("../../assets/square-pen.png")} style={[s.icon, s.onBrand]} />
          <Text style={s.fabText}>New message</Text>
        </Pressable>
      </View>
      {view === "new" ? <PickPerson me={me} onBack={back} onPick={setView} /> : view ? <Thread key={view.id ?? view.personId} me={me} chat={view} onBack={back} /> : null}
    </>
  );
}

function Avatar({ name, isGroup, size = 44 }: { name: string; isGroup: boolean; size?: number }) {
  const words = name.split(" ").filter(Boolean);
  const initials = `${words[0]?.[0] ?? ""}${words.length > 1 ? words[words.length - 1][0] : ""}`.toUpperCase();
  return (
    <View style={[s.avatar, { width: size, height: size, borderRadius: size / 2 }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {isGroup ? <Image source={require("../../assets/users.png")} style={[s.icon, s.brand]} /> : <Text style={s.initials}>{initials}</Text>}
    </View>
  );
}

function Row({ title, isGroup, preview, time, unread, onPress }: { title: string; isGroup: boolean; preview: string; time: string; unread: number; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}${unread ? `, ${unread} new` : ""}. ${preview}. ${time}`}
      onPress={onPress}
      style={({ pressed }) => [s.row, pressed && s.rowPressed]}
    >
      <Avatar name={title} isGroup={isGroup} />
      <View style={s.rowText}>
        <View style={s.line}>
          <Text style={[s.rowTitle, unread > 0 && s.bold]} numberOfLines={1}>
            {title}
          </Text>
          <Text style={[s.small, unread > 0 && s.unreadTime]}>{time}</Text>
        </View>
        <View style={s.line}>
          <Text style={[s.preview, unread > 0 && s.unreadPreview]} numberOfLines={1}>
            {preview}
          </Text>
          {unread > 0 && (
            <View style={s.badge}>
              <Text style={s.badgeText}>{unread}</Text>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}

function Bar({ title, detail, avatar, onBack }: { title: string; detail?: string; avatar?: ReactNode; onBack: () => void }) {
  return (
    <View style={s.bar}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to messages" onPress={onBack} style={({ pressed }) => [s.round, pressed && s.rowPressed]}>
        <Image source={require("../../assets/arrow-left.png")} style={[s.icon, s.dark]} />
      </Pressable>
      {avatar}
      <View style={s.flex}>
        <Text style={s.barTitle} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        {detail && <Text style={s.small}>{detail}</Text>}
      </View>
    </View>
  );
}

/** Colleagues by name; picking one opens the conversation with them, old or new. */
function PickPerson({ me, onBack, onPick }: { me: string; onBack: () => void; onPick: (c: Chat) => void }) {
  const insets = useSafeAreaInsets();
  const [people, setPeople] = useState<Colleague[] | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void cached("staff-names", () => hr().from("v_staff_names").select("id,full_name,position_title").order("full_name").limit(500)).then(({ data, error }) => {
      if (!active) return;
      setError(error ? error.message : null);
      setPeople(((data as Colleague[] | null) ?? []).filter((p) => p.id !== me));
    });
    return () => {
      active = false;
    };
  }, [me]);

  const find = search.trim().toLowerCase();
  const shown = (people ?? []).filter((p) => `${p.full_name} ${p.position_title ?? ""}`.toLowerCase().includes(find));

  return (
    <KeyboardAvoidingView behavior="padding" style={s.flex}>
      <Bar title="New message" onBack={onBack} />
      <View style={s.searchBox}>
        <TextInput accessibilityLabel="Find a colleague" placeholder="Find a colleague" placeholderTextColor={color.muted} value={search} onChangeText={setSearch} autoCorrect={false} style={s.input} />
      </View>
      {error && <ErrorText>{error}</ErrorText>}
      <FlatList
        data={shown}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
        renderItem={({ item: p }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => onPick({ id: null, personId: p.id, title: p.full_name, isGroup: false, members: 2, unread: true })}
            style={({ pressed }) => [s.row, pressed && s.rowPressed]}
          >
            <Avatar name={p.full_name} isGroup={false} />
            <View style={s.rowText}>
              <Text style={s.rowTitle}>{p.full_name}</Text>
              {p.position_title && <Text style={s.small}>{p.position_title}</Text>}
            </View>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={s.empty}>{people === null ? "Loading…" : "No colleague with that name."}</Text>}
      />
    </KeyboardAvoidingView>
  );
}

/** The conversation I already have with this person, if any. */
async function findDirect(me: string, personId: string): Promise<string | null> {
  const key = [me, personId].sort().join(":"); // same key as core.start_conversation
  const { data } = await cached(`direct:${personId}`, () => core().from("conversations").select("id").eq("direct_key", key).limit(1));
  return (data as { id: string }[] | null)?.[0]?.id ?? null;
}

interface Bubble {
  key: string;
  body: string;
  at: string | null; // null = not sent yet
  mine: boolean;
  sender: string | null;
}

function Thread({ me, chat, onBack }: { me: string; chat: Chat; onBack: () => void }) {
  const insets = useSafeAreaInsets();
  const [id, setId] = useState(chat.id);
  const [rows, setRows] = useState<Message[] | null>(null); // newest first
  const [limit, setLimit] = useState(THREAD_STEP);
  const [more, setMore] = useState(false);
  const [queued, setQueued] = useState<Op[]>([]); // written on this phone, not on the server yet
  const [sending, setSending] = useState<{ key: number; body: string; after: number }[]>([]);
  const [body, setBody] = useDraft(`message:${chat.id ?? chat.personId}`, "");
  const [error, setError] = useState<string | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const marked = useRef<number | null>(null);
  const run = useRef(0);
  const { personId, unread } = chat;

  const load = useCallback(async () => {
    const mine = ++run.current;
    const conversation = id ?? (personId ? await findDirect(me, personId) : null);
    if (!conversation) {
      if (mine === run.current) setRows([]);
      return;
    }
    const { data, error, offline } = await cached(`messages:${conversation}`, () =>
      core()
        .from("v_messages")
        .select("id,body,created_at,sender_name,is_mine")
        .eq("conversation_id", conversation)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit + 1),
    );
    if (mine !== run.current) return; // a newer load is on its way
    setId(conversation);
    setError(error ? error.message : null);
    const got = data as Message[] | null;
    setRows((cur) => got?.slice(0, limit) ?? cur ?? []);
    if (!got) return;
    setMore(got.length > limit);
    if (offline) return;
    // Seen: mark it read when opened with unread messages, then for each new one.
    const newest = got[0];
    if (newest && newest.id !== marked.current) {
      const opened = marked.current === null;
      marked.current = newest.id;
      if (!newest.is_mine && (!opened || unread)) void save("core.mark_conversation_read", { p_conversation_id: conversation }, "Read messages");
    }
  }, [id, personId, unread, me, limit]);
  useFresh(load);

  useEffect(() => {
    let active = true;
    const read = async () => {
      const ops = [...(await waiting("core.start_conversation")), ...(await waiting("core.send_message"))];
      if (active) setQueued(ops.filter((o) => (o.fn === "core.send_message" ? o.args.p_conversation_id === id : personId !== null && (o.args.p_member_ids as string[])[0] === personId)));
    };
    void read();
    const off = onSyncStatus(() => void read());
    return () => {
      active = false;
      off();
    };
  }, [id, personId]);

  useEffect(() => {
    const on = Keyboard.addListener("keyboardDidShow", () => setKeyboard(true));
    const off = Keyboard.addListener("keyboardDidHide", () => setKeyboard(false));
    return () => {
      on.remove();
      off.remove();
    };
  }, []);

  async function send() {
    const text = body.trim();
    if (!text) return;
    const key = Date.now();
    setSending((cur) => [...cur, { key, body: text, after: rows?.[0]?.id ?? 0 }]);
    setBody("");
    const label = `Message to ${chat.title}`;
    const { error } = id
      ? await save("core.send_message", { p_conversation_id: id, p_body: text }, label)
      : await save("core.start_conversation", { p_member_ids: [personId], p_body: text, p_title: null }, label);
    if (!error) await load();
    setSending((cur) => cur.filter((m) => m.key !== key));
    if (error) {
      setError(error.message);
      setBody((cur) => cur || text); // refused: give the text back
    }
  }

  // Newest first, because the list is drawn from the bottom up.
  const landed = rows ?? [];
  const unsent: Bubble[] = [
    ...queued.map((o) => ({ key: o.id, body: String(o.args.p_body) })),
    ...sending.filter((m) => !queued.some((o) => o.args.p_body === m.body) && !landed.some((r) => r.is_mine && r.id > m.after && r.body === m.body)).map((m) => ({ key: String(m.key), body: m.body })),
  ]
    .reverse()
    .map((m) => ({ ...m, at: null, mine: true, sender: null }));
  const bubbles: Bubble[] = [...unsent, ...landed.map((m) => ({ key: String(m.id), body: m.body, at: m.created_at, mine: m.is_mine, sender: m.sender_name }))];

  return (
    <KeyboardAvoidingView behavior="padding" style={s.flex}>
      <Bar title={chat.title} detail={chat.isGroup ? `${chat.members} people` : undefined} avatar={<Avatar name={chat.title} isGroup={chat.isGroup} size={36} />} onBack={onBack} />
      {rows === null || bubbles.length === 0 ? (
        <View style={[s.flex, s.middle]}>
          <Text style={s.empty}>{rows === null ? "Loading…" : `Write your first message to ${firstName(chat.title)}.`}</Text>
        </View>
      ) : (
        <FlatList
          inverted
          data={bubbles}
          keyExtractor={(m) => m.key}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={s.thread}
          onEndReached={() => more && setLimit((n) => n + THREAD_STEP)}
          ListFooterComponent={more ? <ActivityIndicator color={color.brand} style={s.older} /> : undefined}
          renderItem={({ item: m, index }) => {
            const above = bubbles[index + 1];
            const day = m.at ? dayLabel(m.at) : "Today";
            const newDay = !above || (above.at ? dayLabel(above.at) : "Today") !== day;
            const sameSender = !newDay && above.mine === m.mine && above.sender === (m.at ? m.sender : above.sender);
            return (
              <View>
                {newDay && <Text style={s.day}>{day}</Text>}
                <View style={[s.bubble, m.mine ? s.mine : s.theirs, !sameSender && !newDay && s.apart, !m.at && s.unsent]}>
                  {chat.isGroup && !m.mine && !sameSender && <Text style={s.sender}>{m.sender}</Text>}
                  <Text style={[s.body, m.mine && s.mineText]}>{m.body}</Text>
                  <Text style={[s.time, m.mine && s.mineTime]}>{m.at ? clockTime(m.at) : isOnline() ? "Sending…" : "Waiting to send"}</Text>
                </View>
              </View>
            );
          }}
        />
      )}
      {error && <ErrorText>{error}</ErrorText>}
      {/* The keyboard already covers the phone's bottom bar. */}
      <View style={[s.composer, { paddingBottom: 8 + (keyboard ? 0 : insets.bottom) }]}>
        <TextInput
          accessibilityLabel="Message"
          placeholder="Write a message"
          placeholderTextColor={color.muted}
          value={body}
          onChangeText={setBody}
          multiline
          maxLength={4000}
          style={[s.input, s.messageInput]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: !body.trim() }}
          disabled={!body.trim()}
          onPress={() => void send()}
          style={({ pressed }) => [s.round, s.send, !body.trim() && s.off, pressed && s.pressed]}
        >
          <Image source={require("../../assets/send-horizontal.png")} style={[s.icon, s.onBrand]} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: "none" },
  middle: { justifyContent: "center" },
  top: { padding: 16, paddingBottom: 8, gap: 16 },
  icon: { width: 22, height: 22 },
  onBrand: { tintColor: color.white },
  brand: { tintColor: color.brand },
  dark: { tintColor: color.text },
  pressed: { opacity: 0.85 },
  off: { opacity: 0.4 },

  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 72 },
  rowPressed: { backgroundColor: color.line },
  rowText: { flex: 1, gap: 2 },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  rowTitle: { flex: 1, fontSize: 16, fontWeight: "500", color: color.text },
  bold: { fontWeight: "700" },
  preview: { flex: 1, fontSize: 15, lineHeight: 21, color: color.muted },
  unreadPreview: { color: color.text, fontWeight: "600" },
  small: { fontSize: 13, color: color.muted },
  unreadTime: { color: color.brand, fontWeight: "700" },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: color.brand, alignItems: "center", justifyContent: "center" },
  badgeText: { color: color.white, fontSize: 12, fontWeight: "700" },
  avatar: { backgroundColor: "#dfe7f3", alignItems: "center", justifyContent: "center" },
  initials: { fontSize: 15, fontWeight: "700", color: color.brand },
  emptyBox: { paddingTop: 48 },
  emptyTitle: { fontSize: 17, fontWeight: "700", color: color.text, textAlign: "center" },
  empty: { fontSize: 15, lineHeight: 22, color: color.muted, textAlign: "center", paddingHorizontal: 32, paddingVertical: 8 },
  fab: { position: "absolute", right: 16, height: 56, borderRadius: 16, paddingHorizontal: 20, flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: color.brand, elevation: 3, boxShadow: "0 3px 8px rgba(12, 18, 32, 0.25)" },
  fabText: { color: color.white, fontSize: 16, fontWeight: "600" },

  bar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, paddingRight: 16, minHeight: 60, backgroundColor: color.white, borderBottomWidth: 1, borderBottomColor: color.line },
  round: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  barTitle: { fontSize: 18, fontWeight: "700", color: color.text },
  searchBox: { paddingHorizontal: 16, paddingVertical: 12 },
  input: { minHeight: 48, borderWidth: 1, borderColor: color.border, borderRadius: 24, paddingHorizontal: 18, fontSize: 16, color: color.text, backgroundColor: color.white },

  thread: { paddingHorizontal: 12, paddingVertical: 12 },
  older: { paddingVertical: 12 },
  day: { alignSelf: "center", fontSize: 13, fontWeight: "600", color: color.muted, marginTop: 16, marginBottom: 8 },
  bubble: { maxWidth: "82%", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, marginTop: 3 },
  apart: { marginTop: 12 },
  mine: { alignSelf: "flex-end", backgroundColor: color.brand, borderBottomRightRadius: 6 },
  theirs: { alignSelf: "flex-start", backgroundColor: color.white, borderWidth: 1, borderColor: color.line, borderBottomLeftRadius: 6 },
  unsent: { opacity: 0.7 },
  sender: { fontSize: 13, fontWeight: "700", color: color.brand, marginBottom: 2 },
  body: { fontSize: 16, lineHeight: 22, color: color.text },
  mineText: { color: color.white },
  time: { fontSize: 12, color: color.muted, alignSelf: "flex-end", marginTop: 2 },
  mineTime: { color: "#d3deef" },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 12, paddingTop: 8, backgroundColor: color.white, borderTopWidth: 1, borderTopColor: color.line },
  messageInput: { flex: 1, maxHeight: 132, paddingVertical: 12 },
  send: { backgroundColor: color.brand },
});
