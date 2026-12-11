import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core, hr } from "./supabase";
import { save } from "./outbox";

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

export const ANNOUNCEMENTS_PAGE = 5;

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
        .range(page * ANNOUNCEMENTS_PAGE, page * ANNOUNCEMENTS_PAGE + ANNOUNCEMENTS_PAGE - 1);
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
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["comms"] });
      void qc.invalidateQueries({ queryKey: ["dashboard", "attention"] });
    },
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

export const CONCERNS_PAGE = 7;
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
        .range(page * CONCERNS_PAGE, page * CONCERNS_PAGE + CONCERNS_PAGE - 1);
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
}

export const CONVERSATIONS_PAGE = 8;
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
        .range(page * CONVERSATIONS_PAGE, page * CONVERSATIONS_PAGE + CONVERSATIONS_PAGE - 1);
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
