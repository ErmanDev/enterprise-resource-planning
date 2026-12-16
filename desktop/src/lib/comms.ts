import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core, hr, supabase } from "./supabase";
import { isOnline } from "./net";
import { save } from "./outbox";
import { PAGE_SIZE } from "./paging";

export type AnnouncementKind = "announcement" | "instruction" | "recognition";
export const announcementKindLabel: Record<AnnouncementKind, string> = { announcement: "Announcement", instruction: "Instruction", recognition: "Recognition" };
export const announcementKindTone = { announcement: "stone", instruction: "blue", recognition: "green" } as const;

export interface AnnouncementRow {
  id: string;
  ref_no: string;
  kind: AnnouncementKind;
  title: string;
  body: string;
  branch_id: string | null;
  department_id: string | null;
  audience: string;
  requires_ack: boolean;
  posted_by_name: string | null;
  posted_at: string;
  acknowledged_at: string | null;
  for_me: boolean;
  can_follow: boolean;
  ack_count: number | null;
  taken_down_at: string | null;
  taken_down_by_name: string | null;
  can_take_down: boolean;
  audience_size: number | null;
}

export interface Attention {
  announcements_to_ack: number;
  equipment_reports_open: number;
  equipment_requests_to_decide: number;
  equipment_needing_repair: number;
  unread_messages: number;
  concerns_to_review: number;
  my_concerns_open: number;
}


function check<T>(res: { data: unknown; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

/** "mine" = addressed to me; "posted" = ones I follow (posted by me or that I may follow). */
export const useAnnouncements = (view: "mine" | "posted", page: number) =>
  useQuery({
    queryKey: ["comms", "announcements", view, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await core()
        .from("v_announcements")
        .select("*", { count: "exact" })
        .eq(view === "mine" ? "for_me" : "can_follow", true)
        .order("posted_at", { ascending: false })
        .order("id")
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as AnnouncementRow[], total: res.count ?? 0 };
    },
  });

export const useNotAcknowledged = (id: string, enabled: boolean) =>
  useQuery({
    queryKey: ["comms", "not-acked", id],
    enabled,
    queryFn: async () => check<{ employee_id: string; full_name: string; branch_name: string }[]>(await core().rpc("announcement_not_acknowledged", { p_id: id })),
  });

export const useAttention = () =>
  useQuery({
    queryKey: ["dashboard", "attention"],
    queryFn: async () => (check<Attention[]>(await core().rpc("my_attention")) ?? [])[0],
  });

function useCommsMutation<A, R>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // Done only once the screen shows the change.
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ["comms"] }), qc.invalidateQueries({ queryKey: ["dashboard", "attention"] })]),
  });
}

export const usePostAnnouncement = () =>
  useCommsMutation(async (v: { kind: AnnouncementKind; title: string; body: string; branchId: string | null; departmentId: string | null; requiresAck: boolean }) =>
    check<{ ref_no: string }>(
      await core().rpc("post_announcement", {
        p_kind: v.kind,
        p_title: v.title,
        p_body: v.body,
        p_branch_id: v.branchId,
        p_department_id: v.departmentId,
        p_requires_ack: v.requiresAck,
      }),
    ),
  );

export const useTakeDown = () => useCommsMutation(async (id: string) => check(await core().rpc("take_down_announcement", { p_id: id })));

export const useAcknowledge = () => useCommsMutation(async (id: string) => check(await save("core.acknowledge_announcement", { p_id: id }, "Acknowledge announcement")));

// ---- Concerns ---------------------------------------------------------------
export type ConcernKind = "concern" | "question" | "suggestion" | "feedback";
export const concernKindLabel: Record<ConcernKind, string> = { concern: "Concern", question: "Question", suggestion: "Suggestion", feedback: "Feedback" };
export type ConcernStatus = "open" | "in_review" | "resolved";
export const concernStatusLabel: Record<ConcernStatus, string> = { open: "Open", in_review: "Being looked at", resolved: "Resolved" };
export const concernStatusTone = { open: "amber", in_review: "blue", resolved: "green" } as const;

export interface ConcernRow {
  id: string;
  ref_no: string;
  kind: ConcernKind;
  subject: string;
  body: string;
  is_confidential: boolean;
  status: ConcernStatus;
  branch_name: string;
  submitted_by_name: string | null;
  submitted_at: string;
  last_activity_at: string;
  resolved_by_name: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  reply_count: number;
  is_mine: boolean;
  can_review: boolean;
}

export interface ReplyRow {
  id: number;
  body: string;
  created_at: string;
  author_name: string | null;
  is_mine: boolean;
}

export type ConcernView = "review" | "mine" | "all";

export const useConcerns = (view: ConcernView, page: number) =>
  useQuery({
    queryKey: ["comms", "concerns", view, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = core().from("v_concerns").select("*", { count: "exact" });
      if (view === "review") q = q.eq("can_review", true).neq("status", "resolved");
      if (view === "mine") q = q.eq("is_mine", true);
      const res = await q
        .order("last_activity_at", { ascending: false })
        .order("id")
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as ConcernRow[], total: res.count ?? 0 };
    },
  });

export const useConcern = (id: string | null) =>
  useQuery({
    queryKey: ["comms", "concern", id],
    enabled: !!id,
    queryFn: async () => {
      const [c, r] = await Promise.all([
        core().from("v_concerns").select("*").eq("id", id!).maybeSingle(),
        // One concern's thread: a handful of answers.
        core().from("v_concern_replies").select("*").eq("concern_id", id!).order("id").limit(200),
      ]);
      return { concern: check<ConcernRow | null>(c), replies: check<ReplyRow[]>(r) };
    },
  });

export const useSubmitConcern = () =>
  useCommsMutation(async (v: { kind: ConcernKind; subject: string; body: string; confidential: boolean }) =>
    check<{ id: string; ref_no: string } | null>(
      await save("core.submit_concern", { p_kind: v.kind, p_subject: v.subject, p_body: v.body, p_confidential: v.confidential }, `Concern: ${v.subject}`),
    ),
  );

export const useReplyToConcern = () => useCommsMutation(async (v: { id: string; body: string }) => check(await save("core.reply_to_concern", { p_id: v.id, p_body: v.body }, "Reply to a concern")));

export const useResolveConcern = () => useCommsMutation(async (v: { id: string; note: string }) => check(await core().rpc("resolve_concern", { p_id: v.id, p_note: v.note })));

// ---- Messages ---------------------------------------------------------------
export interface ConversationRow {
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

export interface MessageRow {
  id: number;
  conversation_id: string;
  body: string;
  created_at: string;
  sender_name: string | null;
  is_mine: boolean;
  /** The text as written (`body` also names the file, for older phones). */
  message_text: string;
  attachment_path: string | null;
  attachment_name: string | null;
  attachment_type: string | null;
  attachment_size: number | null;
  /** My messages only: how many of the others have read it, out of how many. */
  read_count: number | null;
  others_count: number | null;
}

/** New messages arrive by themselves (lib/live.ts); this only catches what a weak connection missed. */
const POLL = 15_000;

export const useConversations = (page: number) =>
  useQuery({
    queryKey: ["comms", "conversations", page],
    placeholderData: keepPreviousData,
    refetchInterval: POLL,
    queryFn: async () => {
      const res = await core()
        .from("v_conversations")
        .select("*", { count: "exact" })
        .order("last_message_at", { ascending: false })
        .order("id")
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      if (res.error) throw new Error(res.error.message);
      return { rows: (res.data ?? []) as ConversationRow[], total: res.count ?? 0 };
    },
  });

/** The latest `limit` messages of a conversation, oldest first; `more` when older ones exist. */
export const useMessages = (conversationId: string | null, limit: number) =>
  useQuery({
    queryKey: ["comms", "messages", conversationId, limit],
    enabled: !!conversationId,
    placeholderData: keepPreviousData,
    refetchInterval: POLL,
    queryFn: async () => {
      const rows = check<MessageRow[]>(
        await core()
          .from("v_messages")
          .select("*")
          .eq("conversation_id", conversationId!)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(limit + 1),
      );
      return { rows: rows.slice(0, limit).reverse(), more: rows.length > limit };
    },
  });

/** Active colleagues to message: tens of staff, not thousands. */
export const useColleagues = () =>
  useQuery({
    queryKey: ["comms", "colleagues"],
    staleTime: 5 * 60_000,
    queryFn: async () => check<{ id: string; full_name: string; position_title: string | null }[]>(await hr().from("v_staff_names").select("id, full_name, position_title").order("full_name").limit(500)),
  });

export const useSendMessage = () => useCommsMutation(async (v: { conversationId: string; body: string }) => check(await save("core.send_message", { p_conversation_id: v.conversationId, p_body: v.body }, "Message")));

export const useStartConversation = () =>
  useCommsMutation(async (v: { memberIds: string[]; body: string; title: string | null }) =>
    check<string | null>(await save("core.start_conversation", { p_member_ids: v.memberIds, p_body: v.body, p_title: v.title }, v.title ? `New group: ${v.title}` : "New message")),
  );

export const useMarkRead = () => useCommsMutation(async (conversationId: string) => check(await save("core.mark_conversation_read", { p_conversation_id: conversationId }, "Mark messages read")));

// ---- Photos and files in messages ------------------------------------------
export const MESSAGE_FILE_MAX = 10 * 1024 * 1024;
/** What the message-files bucket accepts (see the message_attachments migration). */
export const MESSAGE_FILE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/heic,.pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx";

/** Uploads into message-files/<conversation id>/, then adds it to the conversation. Needs a connection. */
export const useSendAttachment = () =>
  useCommsMutation(async (v: { conversationId: string; file: File; body: string | null }) => {
    if (!isOnline()) throw new Error("Sending a photo or file needs internet. Try again when you're back online.");
    if (v.file.size > MESSAGE_FILE_MAX) throw new Error(`${v.file.name} is over 10 MB.`);
    const safe = v.file.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "file";
    const path = `${v.conversationId}/${crypto.randomUUID()}-${safe}`;
    const up = await supabase.storage.from("message-files").upload(path, v.file, { contentType: v.file.type || undefined });
    if (up.error) throw new Error(/mime|type/i.test(up.error.message) ? `${v.file.name}: this kind of file can't be sent. Send a photo, PDF, Word, Excel, PowerPoint or text file.` : up.error.message);
    return check<number>(await core().rpc("send_attachment", { p_conversation_id: v.conversationId, p_path: path, p_name: v.file.name, p_body: v.body }));
  });

/** A link to a message's file that works for an hour (for showing photos in the thread). */
export const useMessageFileUrl = (path: string | null) =>
  useQuery({
    queryKey: ["comms", "file-url", path],
    enabled: !!path,
    staleTime: 50 * 60_000,
    queryFn: async () => {
      const res = await supabase.storage.from("message-files").createSignedUrl(path!, 3600);
      if (res.error) throw new Error(res.error.message);
      return res.data.signedUrl;
    },
  });
