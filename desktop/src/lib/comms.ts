import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { core } from "./supabase";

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

export const useAcknowledge = () => useCommsMutation(async (id: string) => check(await core().rpc("acknowledge_announcement", { p_id: id })));
