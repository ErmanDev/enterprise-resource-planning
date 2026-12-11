import { Plus, Send, Users } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import {
  CONVERSATIONS_PAGE,
  useColleagues,
  useConversations,
  useMarkRead,
  useMessages,
  useSendMessage,
  useStartConversation,
  type ConversationRow,
} from "../../lib/comms";
import { timeAgo } from "../../lib/format";
import { Button, Field, Input, Textarea } from "../form";
import { Pager } from "../Pager";
import { Badge, Empty, ErrorNote, QueryState } from "../ui";

const THREAD = 30;

/** Direct and group messages: conversations on the left, the open one on the right. */
export default function Messages() {
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | "new" | null>(null);
  const list = useConversations(page);
  const current = list.data?.rows.find((c) => c.id === open) ?? null;

  return (
    <div className="grid grid-cols-[20rem_1fr] gap-4">
      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <header className="flex items-center border-b border-stone-100 px-3 py-2">
          <h2 className="flex-1 text-sm font-semibold">Conversations</h2>
          <Button variant="primary" onClick={() => setOpen("new")}>
            <Plus className="size-4" /> New
          </Button>
        </header>
        <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No messages yet.">
          {({ rows, total }) => (
            <>
              <ul className="divide-y divide-stone-100">
                {rows.map((c) => (
                  <li key={c.id}>
                    <button
                      onClick={() => setOpen(c.id)}
                      aria-current={open === c.id || undefined}
                      className={`block w-full px-3 py-2 text-left hover:bg-stone-50 ${open === c.id ? "bg-brand-50" : ""}`}
                    >
                      <span className="flex items-center gap-2">
                        {c.is_group && <Users className="size-3.5 shrink-0 text-stone-500" />}
                        <span className={`flex-1 truncate text-sm ${c.unread ? "font-semibold" : "font-medium"}`}>{c.title}</span>
                        {c.unread > 0 && <Badge tone="amber">{c.unread}</Badge>}
                      </span>
                      <span className="block truncate text-xs text-stone-500">
                        {c.last_is_mine ? "You: " : c.is_group && c.last_sender_name ? `${c.last_sender_name.split(" ")[0]}: ` : ""}
                        {c.last_body} · {timeAgo(c.last_message_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <Pager page={page} total={total} size={CONVERSATIONS_PAGE} onPage={setPage} className="border-t border-stone-100 px-3 py-2" />
            </>
          )}
        </QueryState>
      </section>
      <section className="flex h-[30rem] min-w-0 flex-col rounded-xl border border-stone-200 bg-white shadow-sm">
        {open === "new" ? (
          <NewConversation
            onStarted={(id) => {
              setPage(0);
              setOpen(id);
            }}
          />
        ) : current ? (
          <Thread key={current.id} c={current} />
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <Empty>Pick a conversation, or start a new one.</Empty>
          </div>
        )}
      </section>
    </div>
  );
}

function Thread({ c }: { c: ConversationRow }) {
  const [limit, setLimit] = useState(THREAD);
  const q = useMessages(c.id, limit);
  const send = useSendMessage();
  const markRead = useMarkRead();
  const [body, setBody] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const marked = useRef("");

  // Reading the conversation marks it read (once per new message).
  const { mutate: markAsRead } = markRead;
  useEffect(() => {
    if (c.unread > 0 && marked.current !== c.last_message_at) {
      marked.current = c.last_message_at;
      markAsRead(c.id);
    }
  }, [c.id, c.unread, c.last_message_at, markAsRead]);
  // Newest message in view when it arrives (not when loading older ones).
  const rows = q.data?.rows ?? [];
  const last = rows[rows.length - 1]?.id;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [last]);

  async function onSend(x: FormEvent) {
    x.preventDefault();
    await send.mutateAsync({ conversationId: c.id, body });
    setBody("");
  }

  return (
    <>
      <header className="border-b border-stone-100 px-4 py-2">
        <h2 className="text-sm font-semibold">{c.title}</h2>
        {c.is_group && <p className="text-xs text-stone-500">{c.member_count} people</p>}
      </header>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {q.data?.more && (
          <div className="text-center">
            <Button variant="ghost" onClick={() => setLimit((n) => n + THREAD)}>
              Show older messages
            </Button>
          </div>
        )}
        {q.data?.rows.map((m) => (
          <div key={m.id} className={`flex ${m.is_mine ? "justify-end" : ""}`}>
            <div className={`max-w-[75%] rounded-xl px-3 py-1.5 text-sm ${m.is_mine ? "bg-brand-600 text-white" : "bg-stone-100"}`}>
              {!m.is_mine && c.is_group && <p className="text-xs font-semibold text-stone-600">{m.sender_name}</p>}
              <p className="whitespace-pre-line">{m.body}</p>
              <p className={`text-[11px] ${m.is_mine ? "text-brand-100" : "text-stone-500"}`}>{timeAgo(m.created_at)}</p>
            </div>
          </div>
        ))}
        {q.error && <ErrorNote error={q.error} />}
        <div ref={bottom} aria-hidden />
      </div>
      <form onSubmit={(x) => void onSend(x).catch(() => undefined)} aria-label="Send message" className="flex items-end gap-2 border-t border-stone-100 p-3">
        <Textarea
          aria-label="Message"
          rows={2}
          required
          maxLength={4000}
          placeholder="Write a message"
          value={body}
          onChange={(x) => setBody(x.target.value)}
          onKeyDown={(x) => {
            if (x.key === "Enter" && !x.shiftKey) {
              x.preventDefault();
              x.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <Button type="submit" variant="primary" busy={send.isPending} aria-label="Send">
          <Send className="size-4" />
        </Button>
      </form>
      {send.error && <ErrorNote error={send.error} />}
    </>
  );
}

/** onStarted gets the conversation, or null when it was kept offline (it appears once sent). */
function NewConversation({ onStarted }: { onStarted: (id: string | null) => void }) {
  const { profile, can } = useAuth();
  const canGroup = can("comms.announce");
  const people = (useColleagues().data ?? []).filter((p) => p.id !== profile?.employee_id);
  const start = useStartConversation();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const shown = people.filter((p) => `${p.full_name} ${p.position_title ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const group = picked.length > 1;

  function toggle(id: string) {
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : canGroup ? [...cur, id] : [id]));
  }

  async function onSubmit(x: FormEvent) {
    x.preventDefault();
    onStarted(await start.mutateAsync({ memberIds: picked, body, title: group ? title : null }));
  }

  return (
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label="New message" className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <h2 className="text-sm font-semibold">New message {canGroup && <span className="font-normal text-stone-500">(pick several people for a group)</span>}</h2>
      <Input aria-label="Find a colleague" placeholder="Find a colleague" value={search} onChange={(x) => setSearch(x.target.value)} />
      <ul className="min-h-0 flex-1 divide-y divide-stone-100 overflow-y-auto rounded-lg border border-stone-200">
        {shown.map((p) => (
          <li key={p.id}>
            <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-stone-50">
              <input type={canGroup ? "checkbox" : "radio"} name="to" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
              <span className="flex-1">{p.full_name}</span>
              <span className="text-xs text-stone-500">{p.position_title}</span>
            </label>
          </li>
        ))}
      </ul>
      {group && (
        <Field label="Group name" required>
          <Input required placeholder="e.g. Valencia team" value={title} onChange={(x) => setTitle(x.target.value)} />
        </Field>
      )}
      <Textarea aria-label="Message" required rows={2} maxLength={4000} placeholder="Write a message" value={body} onChange={(x) => setBody(x.target.value)} />
      {start.error && <ErrorNote error={start.error} />}
      <div>
        <Button type="submit" variant="primary" disabled={picked.length === 0} busy={start.isPending}>
          <Send className="size-4" /> Send
        </Button>
      </div>
    </form>
  );
}
