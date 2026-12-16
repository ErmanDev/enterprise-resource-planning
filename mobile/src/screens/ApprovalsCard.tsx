import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useDraft } from "../lib/drafts";
import { isNetworkError } from "../lib/net";
import { core, hr } from "../lib/supabase";
import { shortDate, todayManila } from "../lib/time";
import { Button, Card, color, ErrorText, Field } from "../ui";

type RequestType = "new_account" | "role_grant" | "role_revoke" | "branch_transfer" | "suspension" | "reactivation" | "deactivation";
const typeLabel: Record<RequestType, string> = {
  new_account: "New account",
  role_grant: "Grant role",
  role_revoke: "Remove role",
  branch_transfer: "Branch transfer",
  suspension: "Suspension",
  reactivation: "Reactivation",
  deactivation: "Deactivation",
};

interface PendingRequest {
  id: string;
  ref_no: string;
  request_type: RequestType;
  payload: Record<string, string | null>;
  reason: string | null;
  requested_at: string;
  employee_id: string;
  employee_name: string;
  position_title: string;
  branch_name: string | null;
  requested_by_name: string;
}

type Names = Map<string, string>;

/** One line saying what a request changes; same wording as the desktop (desktop/src/lib/requests.ts). */
function describe(r: PendingRequest, roles: Names, branches: Names): string | null {
  const branch = (id: string | null | undefined) => (id ? branches.get(id) ?? "branch" : null);
  switch (r.request_type) {
    case "role_grant": {
      const where = branch(r.payload.branch_id);
      return `Role: ${roles.get(r.payload.role_id ?? "") ?? "role"} ${where ? `at ${where}` : "for all branches"}`;
    }
    case "branch_transfer":
      return `${r.branch_name ?? "Head office"} → ${branch(r.payload.branch_id)}`;
    case "deactivation":
      return r.payload.date_separated ? `Last working day ${shortDate(r.payload.date_separated)}` : null;
    default:
      return null;
  }
}

/** Approvers only: requests waiting for a decision, approved or rejected right from the phone. */
export default function ApprovalsCard({ me, refreshKey }: { me: string; refreshKey: number }) {
  const [rows, setRows] = useState<PendingRequest[] | null>(null);
  const [names, setNames] = useState<{ roles: Names; branches: Names }>({ roles: new Map(), branches: new Map() });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [q, roles, branches] = await Promise.all([
      hr().from("v_pending_requests").select("*").order("requested_at", { ascending: true }).limit(50),
      hr().from("roles").select("id, name"),
      core().from("branches").select("id, name"),
    ]);
    const err = q.error ?? roles.error ?? branches.error;
    setError(err ? (isNetworkError(err) ? "Approvals need an internet connection." : err.message) : null);
    if (!q.error) setRows(q.data as PendingRequest[]);
    const toMap = (d: { id: string; name: string }[] | null) => new Map((d ?? []).map((x) => [x.id, x.name]));
    setNames({ roles: toMap(roles.data), branches: toMap(branches.data) });
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load, refreshKey]);

  return (
    <Card title={`Waiting for your approval${rows?.length ? ` (${rows.length})` : ""}`}>
      {error && <ErrorText>{error}</ErrorText>}
      {rows === null ? (
        <Text style={s.muted}>Loading…</Text>
      ) : rows.length === 0 ? (
        <Text style={s.muted}>Nothing waiting for approval.</Text>
      ) : (
        rows.map((r) => (
          <RequestRow key={r.id} r={r} detail={describe(r, names.roles, names.branches)} isMe={r.employee_id === me} onDone={load} />
        ))
      )}
    </Card>
  );
}

function RequestRow({
  r,
  detail,
  isMe,
  onDone,
}: {
  r: PendingRequest;
  detail: string | null;
  isMe: boolean;
  onDone: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useDraft(`reject:${r.id}`, "");
  // Shown in the row, next to the buttons: a card-level message can be off-screen on a long list.
  const [error, setError] = useState<string | null>(null);

  async function decide(approve: boolean) {
    setError(null);
    if (!approve && !reason.trim()) return setError("Give a reason for rejecting; the requester will see it.");
    setBusy(approve ? "approve" : "reject");
    const { error } = await hr().rpc("decide_request", { p_request_id: r.id, p_approve: approve, p_note: approve ? null : reason.trim() });
    await onDone();
    if (error) {
      setError(isNetworkError(error) ? "No connection. Approve or reject once you're back online." : error.message);
      setBusy(null);
    }
  }

  return (
    <View style={s.row}>
      <Text style={s.type}>{typeLabel[r.request_type]}</Text>
      <Text style={s.name}>{r.employee_name}</Text>
      <Text style={s.muted}>
        {r.position_title} · {r.branch_name ?? "Head office"}
      </Text>
      {detail && <Text style={s.detail}>{detail}</Text>}
      {r.reason && <Text style={s.reason}>“{r.reason}”</Text>}
      <Text style={s.small}>
        {r.ref_no} · by {r.requested_by_name} · {shortDate(todayManila(new Date(r.requested_at)))}
      </Text>

      {error && <ErrorText>{error}</ErrorText>}
      {isMe ? (
        <Text style={s.small}>About you — another approver must decide.</Text>
      ) : rejecting ? (
        <View style={s.gap}>
          <Field label="Reason for rejecting" placeholder="Shown to the requester" value={reason} onChangeText={setReason} autoFocus />
          <View style={s.actions}>
            <View style={s.flex}>
              <Button label="Cancel" disabled={busy !== null} onPress={() => setRejecting(false)} />
            </View>
            <View style={s.flex}>
              <Button label="Reject" variant="danger" busy={busy === "reject"} onPress={() => void decide(false)} />
            </View>
          </View>
        </View>
      ) : (
        <View style={s.actions}>
          <View style={s.flex}>
            <Button label="Reject" disabled={busy !== null} onPress={() => setRejecting(true)} />
          </View>
          <View style={s.flex}>
            <Button label="Approve" variant="success" busy={busy === "approve"} onPress={() => void decide(true)} />
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  row: { gap: 4, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
  type: { alignSelf: "flex-start", fontSize: 12, fontWeight: "700", color: color.brandDark, backgroundColor: color.brandSoft, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: "hidden" },
  name: { fontSize: 16, fontWeight: "600", color: color.text },
  detail: { fontSize: 15, color: color.text },
  reason: { fontSize: 14, color: color.muted, fontStyle: "italic" },
  muted: { fontSize: 14, color: color.muted },
  small: { fontSize: 13, color: color.muted },
  actions: { flexDirection: "row", gap: 8, marginTop: 6 },
  gap: { gap: 8, marginTop: 6 },
  flex: { flex: 1 },
});
