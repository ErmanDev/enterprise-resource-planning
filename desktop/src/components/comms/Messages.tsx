import { ArrowLeft, Check, CheckCheck, FileText, ImagePlus, Paperclip, Plus, Send, Users, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import {
  MESSAGE_FILE_ACCEPT,
  MESSAGE_FILE_MAX,
  useColleagues,
  useConversations,
  useMarkRead,
  useMessageFileUrl,
  useMessages,
  useSendAttachment,
  useSendMessage,
  useStartConversation,
  type ConversationRow,
  type MessageRow,
} from "../../lib/comms";
import { openFile } from "../../lib/expenses";
import { timeAgo } from "../../lib/format";
import { onSyncStatus, syncStatus, waiting } from "../../lib/outbox";
import { Button, Field, Input, Textarea } from "../form";
import { Pager } from "../Pager";
import { ErrorNote, QueryState, Spinner } from "../ui";
import { PAGE_SIZE } from "../../lib/paging";

const THREAD = 30;

/** Direct and group messages: the conversation list, or one conversation (Back returns to the list). */
export default function Messages() {
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<ConversationRow | "new" | null>(null);
  const list = useConversations(page);
  void list.dataUpdatedAt; // reading it re-renders on every check, so "now" becomes "2 minutes ago"
  const openId = open && open !== "new" ? open.id : null;
  // New messages reorder the list: the open conversation stays open even when it moves to another page.
  const current = list.data?.rows.find((c) => c.id === openId) ?? (open === "new" ? null : open);

  if (open === "new") {
    return (
      <NewConversation
        onBack={() => setOpen(null)}
        onStarted={(c) => {
          setPage(0);
          setOpen(c);
        }}
      />
    );
  }
  if (current) return <Thread key={current.id} c={current} onBack={() => setOpen(null)} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center border-b border-stone-100 px-3 py-2">
        <h3 className="flex-1 text-sm font-semibold">Conversations</h3>
        <Button variant="primary" className="cursor-pointer" onClick={() => setOpen("new")}>
          <Plus className="size-4" /> New
        </Button>
      </div>
      <QueryState query={list} isEmpty={(d) => d.rows.length === 0} empty="No messages yet.">
        {({ rows, total }) => (
          <>
            <ul key={page} className="min-h-0 flex-1 divide-y divide-stone-100 overflow-y-auto">
              {rows.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => setOpen(c)}
                    className={`block w-full cursor-pointer px-3 py-2.5 text-left hover:bg-stone-50 ${c.unread ? "bg-red-50/60" : ""}`}
                  >
                    <span className="flex items-center gap-2">
                      {c.is_group && <Users className="size-3.5 shrink-0 text-stone-500" />}
                      <span className={`flex-1 truncate text-sm ${c.unread ? "font-semibold" : "font-medium"}`}>{c.title}</span>
                      <span className="shrink-0 text-[11px] text-stone-500">{timeAgo(c.last_message_at)}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <span className={`min-w-0 flex-1 truncate text-xs ${c.unread ? "font-medium text-stone-800" : "text-stone-500"}`}>
                        {c.last_is_mine ? "You: " : c.is_group && c.last_sender_name ? `${c.last_sender_name.split(" ")[0]}: ` : ""}
                        {c.last_body}
                      </span>
                      {c.unread > 0 ? (
                        <span className="num min-w-5 rounded-full bg-red-600 px-1.5 text-center text-xs font-semibold leading-5 text-white" aria-label={`${c.unread} unread`}>
                          {c.unread}
                        </span>
                      ) : (
                        <span className="text-[11px] text-stone-500">Read</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} className="border-t border-stone-100 px-3 py-2" />
          </>
        )}
      </QueryState>
    </div>
  );
}

/** Back to the conversation list. */
function BackButton({ onBack, label }: { onBack: () => void; label: string }) {
  return (
    <Button type="button" variant="ghost" className="cursor-pointer p-1.5!" aria-label={label} onClick={onBack}>
      <ArrowLeft className="size-4" />
    </Button>
  );
}

function Thread({ c, onBack }: { c: ConversationRow; onBack: () => void }) {
  const [limit, setLimit] = useState(THREAD);
  const q = useMessages(c.id, limit);
  void q.dataUpdatedAt; // same as the list: keeps the times right
  const send = useSendMessage();
  const attach = useSendAttachment();
  const markRead = useMarkRead();
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Where "New messages" starts: worked out once, from the unread count when the conversation was opened.
  const [firstUnread, setFirstUnread] = useState<number | null | undefined>(undefined);
  const [sending, setSending] = useState<{ key: number; body: string; after: number }[]>([]);
  const bottom = useRef<HTMLDivElement>(null);
  const marked = useRef<number | null>(null);
  const { online } = useSyncExternalStore(onSyncStatus, syncStatus); // also re-renders when a waiting message is sent

  const rows = q.data?.rows ?? [];
  const newest = rows[rows.length - 1];
  const last = newest?.id;
  // Reading the conversation marks it read: when opened with unread messages, then for each new one.
  const { mutate: markAsRead } = markRead;
  const unreadFromOthers = newest !== undefined && !newest.is_mine;
  useEffect(() => {
    if (firstUnread !== undefined || !q.data) return;
    const fromOthers = q.data.rows.filter((m) => !m.is_mine);
    setFirstUnread(c.unread > 0 ? (fromOthers[Math.max(0, fromOthers.length - c.unread)]?.id ?? null) : null);
  }, [q.data, c.unread, firstUnread]);
  useEffect(() => {
    if (last === undefined || marked.current === last) return;
    const opened = marked.current === null;
    marked.current = last;
    if (unreadFromOthers && (!opened || c.unread > 0)) markAsRead(c.id);
  }, [c.id, c.unread, last, unreadFromOthers, markAsRead]);

  // Written here but not in the loaded messages yet: shown at once, under the others.
  const queued = waiting("core.send_message").filter((o) => o.args.p_conversation_id === c.id);
  const pending = [
    ...queued.map((o) => ({ key: o.id, body: String(o.args.p_body) })),
    ...sending.filter((m) => !queued.some((o) => o.args.p_body === m.body) && !rows.some((r) => r.is_mine && r.id > m.after && r.body === m.body)),
  ];
  // Newest message in view when it arrives (not when loading older ones).
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [last, pending.length, uploading]);

  function addFiles(list: FileList | File[] | null) {
    const picked = Array.from(list ?? []);
    const tooBig = picked.filter((f) => f.size > MESSAGE_FILE_MAX);
    setFileError(tooBig.length ? `Over 10 MB, not added: ${tooBig.map((f) => f.name).join(", ")}` : null);
    setFiles((cur) => [...cur, ...picked.filter((f) => f.size <= MESSAGE_FILE_MAX)]);
  }

  async function onSend(x: FormEvent) {
    x.preventDefault();
    const text = body.trim();
    if (files.length) return sendFiles(text);
    if (!text) return;
    const key = Date.now();
    setSending((cur) => [...cur, { key, body: text, after: last ?? 0 }]);
    setBody("");
    try {
      await send.mutateAsync({ conversationId: c.id, body: text });
    } catch (e) {
      setBody((cur) => cur || text); // refused: give the text back
      throw e;
    } finally {
      setSending((cur) => cur.filter((m) => m.key !== key));
    }
  }

  // Photos and files go one per message, the text with the first. What didn't send stays in the box.
  async function sendFiles(text: string) {
    setFileError(null);
    let rest = [...files];
    try {
      for (const [i, file] of files.entries()) {
        setUploading(file.name);
        await attach.mutateAsync({ conversationId: c.id, file, body: i === 0 && text ? text : null });
        rest = rest.slice(1);
        if (i === 0) setBody("");
      }
    } catch (e) {
      setFileError((e as Error).message);
    } finally {
      setFiles(rest);
      setUploading(null);
    }
  }

  return (
    <>
      <header className="flex items-center gap-1 border-b border-stone-100 px-2 py-2">
        <BackButton onBack={onBack} label="Back to conversations" />
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">{c.title}</h3>
          {c.is_group && <p className="text-xs text-stone-500">{c.member_count} people</p>}
        </div>
      </header>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {q.data?.more && (
          <div className="text-center">
            <Button variant="ghost" onClick={() => setLimit((n) => n + THREAD)}>
              Show older messages
            </Button>
          </div>
        )}
        {q.data?.rows.map((m) => (
          <div key={m.id}>
            {m.id === firstUnread && (
              <div className="my-2 flex items-center gap-2 text-xs font-medium text-red-600" role="separator">
                <span className="h-px flex-1 bg-red-200" /> New messages <span className="h-px flex-1 bg-red-200" />
              </div>
            )}
            <div className={`flex ${m.is_mine ? "justify-end" : ""}`}>
              <div className={`max-w-[85%] rounded-xl px-3 py-1.5 text-sm ${m.is_mine ? "bg-brand-600 text-white" : "bg-stone-100"}`}>
                {!m.is_mine && c.is_group && <p className="text-xs font-semibold text-stone-600">{m.sender_name}</p>}
                {m.attachment_path && <Attachment m={m} />}
                {m.message_text.trim() && <p className="whitespace-pre-line">{m.message_text}</p>}
                <p className={`flex items-center justify-end gap-1 text-[11px] ${m.is_mine ? "text-brand-100" : "text-stone-500"}`}>
                  {timeAgo(m.created_at)}
                  {m.is_mine && <ReadMark m={m} group={c.is_group} />}
                </p>
              </div>
            </div>
          </div>
        ))}
        {pending.map((m) => (
          <div key={m.key} className="flex justify-end">
            <div className="max-w-[85%] rounded-xl bg-brand-600 px-3 py-1.5 text-sm text-white opacity-80">
              <p className="whitespace-pre-line">{m.body}</p>
              <p className="text-[11px]">{online ? "Sending…" : "Waiting to send"}</p>
            </div>
          </div>
        ))}
        {uploading && (
          <div className="flex justify-end">
            <div className="flex max-w-[85%] items-center gap-2 rounded-xl bg-brand-600 px-3 py-1.5 text-sm text-white opacity-80">
              <Spinner className="text-white" /> Sending {uploading}…
            </div>
          </div>
        )}
        {q.error && <ErrorNote error={q.error} />}
        <div ref={bottom} aria-hidden />
      </div>
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2 border-t border-stone-100 px-3 pt-2" aria-label="Photos and files to send">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex max-w-56 items-center gap-1.5 rounded-lg bg-stone-100 py-1 pr-1 pl-2 text-xs">
              {f.type.startsWith("image/") ? <ImagePlus className="size-3.5 shrink-0 text-stone-500" /> : <FileText className="size-3.5 shrink-0 text-stone-500" />}
              <span className="truncate">{f.name}</span>
              <span className="shrink-0 text-stone-500">{fileSize(f.size)}</span>
              <button
                type="button"
                disabled={!!uploading}
                onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
                aria-label={`Remove ${f.name}`}
                className="cursor-pointer rounded p-0.5 text-stone-500 hover:bg-stone-200 hover:text-stone-800"
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(x) => void onSend(x).catch(() => undefined)} aria-label="Send message" className="flex items-end gap-2 border-t border-stone-100 p-3">
        <input ref={photoInput} type="file" accept="image/*" multiple hidden onChange={(x) => { addFiles(x.target.files); x.target.value = ""; }} />
        <input ref={fileInput} type="file" accept={MESSAGE_FILE_ACCEPT} multiple hidden onChange={(x) => { addFiles(x.target.files); x.target.value = ""; }} />
        <div className="flex flex-col gap-1">
          <Button type="button" variant="ghost" className="cursor-pointer px-2! py-1.5!" title="Add a photo" aria-label="Add a photo" disabled={!!uploading} onClick={() => photoInput.current?.click()}>
            <ImagePlus className="size-4" />
          </Button>
          <Button type="button" variant="ghost" className="cursor-pointer px-2! py-1.5!" title="Attach a file" aria-label="Attach a file" disabled={!!uploading} onClick={() => fileInput.current?.click()}>
            <Paperclip className="size-4" />
          </Button>
        </div>
        <Textarea
          aria-label="Message"
          autoFocus // opening a conversation puts the cursor here, ready to reply
          rows={2}
          required={files.length === 0}
          maxLength={4000}
          placeholder="Write a message"
          value={body}
          onChange={(x) => setBody(x.target.value)}
          onPaste={(x) => {
            if (x.clipboardData.files.length) {
              x.preventDefault();
              addFiles(x.clipboardData.files);
            }
          }}
          onKeyDown={(x) => {
            if (x.key === "Enter" && !x.shiftKey) {
              x.preventDefault();
              x.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <Button type="submit" variant="primary" aria-label="Send" busy={!!uploading} className="cursor-pointer">
          {!uploading && <Send className="size-4" />}
        </Button>
      </form>
      {send.error && <ErrorNote error={send.error} />}
      {fileError && <ErrorNote error={new Error(fileError)} />}
    </>
  );
}

const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** A photo shows in the thread; any other file is a card. Either opens full size. */
function Attachment({ m }: { m: MessageRow }) {
  const isImage = m.attachment_type?.startsWith("image/") ?? false;
  const url = useMessageFileUrl(isImage ? m.attachment_path : null);
  const [error, setError] = useState<string | null>(null);
  const open = () => void openFile("message-files", m.attachment_path!).catch((x: Error) => setError(x.message));
  return (
    <div className="my-1">
      {isImage ? (
        <button type="button" onClick={open} title={`Open ${m.attachment_name}`} className="block cursor-pointer">
          {url.data ? (
            <img src={url.data} alt={m.attachment_name ?? "Photo"} className="max-h-60 max-w-full rounded-lg object-cover" />
          ) : (
            <span className="flex h-32 w-48 items-center justify-center rounded-lg bg-black/10">{url.isError ? "Photo unavailable" : <Spinner />}</span>
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={open}
          title={`Open ${m.attachment_name}`}
          className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left ${m.is_mine ? "bg-white/15 hover:bg-white/25" : "bg-white hover:bg-stone-50"}`}
        >
          <FileText className="size-5 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate font-medium">{m.attachment_name}</span>
            {m.attachment_size != null && <span className="text-[11px] opacity-75">{fileSize(m.attachment_size)}</span>}
          </span>
        </button>
      )}
      {error && <p className="text-xs text-red-200">{error}</p>}
    </div>
  );
}

/** My message: sent, or read (by everyone, or by how many in a group). */
function ReadMark({ m, group }: { m: MessageRow; group: boolean }) {
  const read = m.read_count ?? 0;
  const all = m.others_count ?? 0;
  if (all > 0 && read >= all) return <span className="flex items-center gap-0.5 font-medium text-white"><CheckCheck className="size-3.5" /> Read</span>;
  if (group && read > 0) return <span className="flex items-center gap-0.5"><CheckCheck className="size-3.5" /> Read by {read} of {all}</span>;
  return <span className="flex items-center gap-0.5"><Check className="size-3.5" /> Sent</span>;
}

/** onStarted gets the conversation, or null when it was kept offline (it appears once sent). */
function NewConversation({ onStarted, onBack }: { onStarted: (c: ConversationRow | null) => void; onBack: () => void }) {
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
    const id = await start.mutateAsync({ memberIds: picked, body, title: group ? title : null });
    const name = group ? title : (people.find((p) => p.id === picked[0])?.full_name ?? null);
    onStarted(
      id ? { id, is_group: group, title: name, member_count: picked.length + 1, unread: 0, last_message_at: new Date().toISOString(), last_body: body, last_sender_name: null, last_is_mine: true } : null,
    );
  }

  return (
    <form onSubmit={(x) => void onSubmit(x).catch(() => undefined)} aria-label="New message" className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      <header className="-mx-1 flex items-center gap-1">
        <BackButton onBack={onBack} label="Back to conversations" />
        <h3 className="text-sm font-semibold">
          New message {canGroup && <span className="font-normal text-stone-500">(pick several for a group)</span>}
        </h3>
      </header>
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
