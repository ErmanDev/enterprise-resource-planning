import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, BackHandler, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../lib/auth";
import { cached } from "../lib/cached";
import { createDrafts, DraftsContext } from "../lib/drafts";
import { onTaskChange } from "../lib/live";
import { myOutlets, outletKinds, type Outlet } from "../lib/outlets";
import { onSynced, save, waiting, type Op } from "../lib/outbox";
import { hr } from "../lib/supabase";
import { clockTime, shortDate, todayManila } from "../lib/time";
import { Button, Card, color, ErrorText } from "../ui";
import AnnouncementsCard from "./AnnouncementsCard";
import ConcernsCard from "./ConcernsCard";
import ApprovalsCard from "./ApprovalsCard";
import DailyReportCard from "./DailyReportCard";
import DeductionsCard from "./DeductionsCard";
import DriverCard from "./DriverCard";
import EquipmentCard from "./EquipmentCard";
import { Menu, MenuButton, sectionLabel, useMenuCounts, type Section } from "./Menu";
import Messages from "./Messages";
import ReceiveCard from "./ReceiveCard";
import RemittanceCard from "./RemittanceCard";
import SellCard from "./SellCard";
import SyncBanner from "./SyncBanner";

type AttendanceStatus = "present" | "late" | "half_day" | "absent" | "on_leave" | "day_off";
const attendanceLabel: Record<AttendanceStatus, string> = {
  present: "Present",
  late: "Late",
  half_day: "Half day",
  absent: "Absent",
  on_leave: "On leave",
  day_off: "Day off",
};

interface AttendanceRow {
  id: string;
  work_date: string;
  status: AttendanceStatus;
  time_in: string | null;
  time_out: string | null;
  source: "self" | "manager";
  recorded_by_name: string | null;
  /** Clocked in or out without internet: the time is the phone's. */
  offline: boolean;
}

interface TaskRow {
  id: string;
  ref_no: string;
  title: string;
  status: "todo" | "in_progress";
  priority: "low" | "normal" | "high" | "urgent";
  due_on: string | null;
  overdue: boolean;
  assigned_by_name: string | null;
  /** Started or finished offline, not sent yet. */
  waiting?: boolean;
}

/** Everything a staff member does on the phone: announcements, the vendor daily report, clock in/out, open tasks, messages, concerns and equipment problems. */
export default function Home() {
  const { profile, canApprove, roles, role, chooseRole, signOut } = useAuth();
  const kinds = outletKinds(role);
  const me = profile?.employee_id;
  const [attendance, setAttendance] = useState<AttendanceRow[]>([]);
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [outlets, setOutlets] = useState<Outlet[]>([]); // own vendor stock or kiosks
  const [clockOps, setClockOps] = useState<{ in?: Op; out?: Op }>({}); // clocked in/out offline, not sent yet
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [section, setSection] = useState<Section>("home");
  const [menuOpen, setMenuOpen] = useState(false);
  const [drafts] = useState(createDrafts);
  const counts = useMenuCounts(refreshKey);
  const taskRun = useRef(0);

  /** Loads my open tasks; returns the server's error, if any. */
  const loadTasks = useCallback(async () => {
    if (!me) return null;
    const run = ++taskRun.current;
    const [t, updates] = await Promise.all([
      cached("tasks", () =>
        hr()
          .from("v_tasks")
          .select("id,ref_no,title,status,priority,due_on,overdue,assigned_by_name")
          .eq("assigned_to", me)
          .in("status", ["todo", "in_progress"])
          .order("due_on", { ascending: true, nullsFirst: false })
          .limit(50),
      ),
      waiting("hr.update_task"),
    ]);
    // A newer load is on its way: an old answer must not bring back a task just marked done.
    if (run === taskRun.current && t.data) {
      // Show task changes made offline as if they were already sent.
      const last = new Map(updates.map((u) => [u.args.p_task_id as string, u.args.p_status as string]));
      setTasks(
        (t.data as TaskRow[])
          .filter((r) => last.get(r.id) !== "done")
          .map((r) => (last.has(r.id) ? { ...r, status: "in_progress" as const, waiting: true } : r)),
      );
    }
    return t.error;
  }, [me]);

  const load = useCallback(async () => {
    if (!me) return;
    const [a, taskError, ins, outs, o] = await Promise.all([
      // Two rows: an open night shift can belong to yesterday's date.
      cached("attendance", () =>
        hr().from("v_attendance").select("id,work_date,status,time_in,time_out,source,recorded_by_name,offline").eq("employee_id", me).order("work_date", { ascending: false }).limit(2),
      ),
      loadTasks(),
      waiting("hr.clock_in"),
      waiting("hr.clock_out"),
      myOutlets(me),
    ]);
    const err = a.error ?? taskError ?? o.error;
    setError(err ? err.message : null);
    if (o.data) setOutlets(o.data.filter((x) => kinds.includes(x.kind)));
    if (a.data) setAttendance(a.data as AttendanceRow[]);
    setClockOps({ in: ins.at(-1), out: outs.at(-1) });
    setLoading(false);
  }, [me, kinds, loadTasks]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load]);

  // New and changed tasks show up at once, and every 30 seconds in case a weak connection missed one.
  useEffect(() => {
    const off = onTaskChange(() => void loadTasks());
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void loadTasks();
    }, 30_000);
    return () => {
      off();
      clearInterval(timer);
    };
  }, [loadTasks]);

  // Back online, or saved changes were sent: reload everything, no pull needed.
  useEffect(
    () =>
      onSynced(() => {
        setRefreshKey((k) => k + 1);
        void load();
      }),
    [load],
  );

  // Opening the app always starts on Home, also when Android kept it running in the background.
  // Done on leaving, not on return: the old screen never flashes, and an open conversation isn't marked read.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "background") return;
      setSection("home");
      setMenuOpen(false);
    });
    return () => sub.remove();
  }, []);

  // Android back goes to Home from another section instead of leaving the app.
  useEffect(() => {
    if (section === "home") return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setSection("home");
      return true;
    });
    return () => sub.remove();
  }, [section]);

  /** Runs one server action, then reloads; the server's message is shown as-is if it refuses. */
  async function act(key: string, call: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(key);
    const { error: err } = await call();
    if (err) setError(err.message);
    await load();
    if (err) setError(err.message);
    setBusy(null);
  }

  if (!profile) {
    return (
      <SafeAreaView style={[s.page, s.center]}>
        <Text style={s.muted}>{"Couldn't load your employee record. Check your connection and reopen the app, or ask HR if this keeps happening."}</Text>
        <Button label="Sign out" onPress={() => void signOut()} />
      </SafeAreaView>
    );
  }

  // With several roles, the one in use is what matters; otherwise the job title.
  const detail = [roles.length > 1 ? `Working as ${role?.name}` : profile.position_title, profile.branch_name].filter(Boolean).join(" · ");
  const sections: Section[] = ["home", ...(canApprove ? (["approvals"] as const) : []), ...(outlets.length ? (["remittance"] as const) : []), "messages", "concerns", "equipment"];
  const open = attendance.find((r) => r.time_in && !r.time_out);
  const today = attendance.find((r) => r.work_date === todayManila());
  const clockIn = () => save("hr.clock_in", { p_note: null, p_at: new Date().toISOString() }, "Clock in");
  const clockOut = () => save("hr.clock_out", { p_note: null, p_at: new Date().toISOString() }, "Clock out");
  const phoneTime = (op: Op) => clockTime(op.args.p_at as string);

  const header = (
    <>
      <View style={s.header}>
        <MenuButton onPress={() => setMenuOpen(true)} dot={Object.values(counts).some((n) => n > 0)} />
        <View style={{ flex: 1 }}>
          <Text style={s.name} accessibilityRole="header">
            {section === "home" ? `${profile.first_name} ${profile.last_name}` : sectionLabel[section]}
          </Text>
          <Text style={s.muted}>{section === "home" ? detail : `${profile.first_name} ${profile.last_name}`}</Text>
        </View>
      </View>

      <SyncBanner />
    </>
  );

  return (
    <DraftsContext.Provider value={drafts}>
    <SafeAreaView style={s.page} edges={["top", "left", "right"]}>
      {section === "messages" && me ? (
        <Messages me={me} refreshKey={refreshKey} header={header} />
      ) : (
      // Keyed: each section starts at its top, not where the last one was scrolled to.
      <ScrollView key={section} contentContainerStyle={s.body} refreshControl={<RefreshControl refreshing={false} onRefresh={() => {
            setRefreshKey((k) => k + 1);
            void load();
          }} />}>
        {header}

        {error && <ErrorText>{error}</ErrorText>}

        {section === "home" && (
          <>
            <AnnouncementsCard refreshKey={refreshKey} />

            {outlets.length > 0 && <ReceiveCard outlets={outlets} refreshKey={refreshKey} onReceived={() => setRefreshKey((k) => k + 1)} />}

            {me && <SellCard me={me} active={kinds.includes("kiosk")} refreshKey={refreshKey} onSold={() => setRefreshKey((k) => k + 1)} />}

            {me && <DailyReportCard me={me} kinds={kinds} refreshKey={refreshKey} />}

            {outlets.length > 0 && <DeductionsCard outlets={outlets} refreshKey={refreshKey} />}

            {me && <DriverCard refreshKey={refreshKey} />}

            <Card title="My shift">
              {loading ? (
                <Text style={s.muted}>Loading…</Text>
              ) : clockOps.out ? (
                <>
                  <Text style={s.body16}>
                    Clocked out at <Text style={s.strong}>{phoneTime(clockOps.out)}</Text>
                  </Text>
                  <Text style={s.waiting}>Saved on this phone (phone time) · waiting to send</Text>
                </>
              ) : open ? (
                <>
                  <Text style={s.body16}>
                    Clocked in at <Text style={s.strong}>{clockTime(open.time_in)}</Text> · {attendanceLabel[open.status]}
                  </Text>
                  {open.offline && <Text style={s.small}>{"Recorded offline, with the phone's time"}</Text>}
                  <Button label="Clock out" variant="primary" busy={busy === "out"} disabled={busy !== null} onPress={() => void act("out", clockOut)} />
                </>
              ) : clockOps.in ? (
                <>
                  <Text style={s.body16}>
                    Clocked in at <Text style={s.strong}>{phoneTime(clockOps.in)}</Text>
                  </Text>
                  <Text style={s.waiting}>Saved on this phone (phone time) · waiting to send</Text>
                  <Button label="Clock out" variant="primary" busy={busy === "out"} disabled={busy !== null} onPress={() => void act("out", clockOut)} />
                </>
              ) : today ? (
                <Text style={s.body16}>
                  Today: <Text style={s.strong}>{attendanceLabel[today.status]}</Text>
                  {today.time_in ? ` · ${clockTime(today.time_in)} – ${clockTime(today.time_out)}` : ""}
                  {today.source === "manager" ? `\nRecorded by ${today.recorded_by_name ?? "a manager"}` : ""}
                  {today.offline ? "\nRecorded offline, with the phone's time" : ""}
                </Text>
              ) : (
                <>
                  <Text style={s.muted}>{"You haven't clocked in today. The time comes from the server, in Manila time. Without internet the phone's time is used, and marked."}</Text>
                  <Button label="Clock in" variant="primary" busy={busy === "in"} disabled={busy !== null} onPress={() => void act("in", clockIn)} />
                </>
              )}
            </Card>

            <Card title={`My tasks${tasks.length ? ` (${tasks.length})` : ""}`}>
              {loading ? (
                <Text style={s.muted}>Loading…</Text>
              ) : tasks.length === 0 ? (
                <Text style={s.muted}>Nothing open. Nice work.</Text>
              ) : (
                tasks.map((t) => (
                  <View key={t.id} style={s.task}>
                    <Text style={s.taskTitle}>{t.title}</Text>
                    {t.waiting && <Text style={s.waiting}>Saved on this phone · waiting to send</Text>}
                    <Text style={[s.small, t.overdue && s.overdue]}>
                      {[
                        t.status === "in_progress" ? "In progress" : "To do",
                        t.priority === "high" || t.priority === "urgent" ? (t.priority === "urgent" ? "Urgent" : "High") : null,
                        t.due_on ? `${t.overdue ? "Overdue · due" : "Due"} ${shortDate(t.due_on)}` : null,
                        t.assigned_by_name ? `From ${t.assigned_by_name}` : null,
                        t.ref_no,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    <View style={s.actions}>
                      {t.status === "todo" && (
                        <View style={{ flex: 1 }}>
                          <Button label="Start" busy={busy === `start:${t.id}`} disabled={busy !== null} onPress={() => void act(`start:${t.id}`, () => save("hr.update_task", { p_task_id: t.id, p_note: null, p_status: "in_progress" }, `Start: ${t.title}`))} />
                        </View>
                      )}
                      <View style={{ flex: 1 }}>
                        <Button label="Done" variant="success" busy={busy === `done:${t.id}`} disabled={busy !== null} onPress={() => void act(`done:${t.id}`, () => save("hr.update_task", { p_task_id: t.id, p_note: null, p_status: "done" }, `Done: ${t.title}`))} />
                      </View>
                    </View>
                  </View>
                ))
              )}
            </Card>
          </>
        )}

        {section === "approvals" && canApprove && me && <ApprovalsCard me={me} refreshKey={refreshKey} />}
        {section === "remittance" && <RemittanceCard refreshKey={refreshKey} />}
        {section === "concerns" && <ConcernsCard refreshKey={refreshKey} />}
        {section === "equipment" && <EquipmentCard refreshKey={refreshKey} />}
      </ScrollView>
      )}
      <Menu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        current={section}
        sections={sections}
        counts={counts}
        name={`${profile.first_name} ${profile.last_name}`}
        detail={detail}
        onPick={(sec) => {
          setSection(sec);
          setMenuOpen(false);
          setRefreshKey((k) => k + 1);
        }}
        roles={roles}
        onRole={chooseRole}
        onSignOut={() => {
          setMenuOpen(false);
          void signOut();
        }}
      />
    </SafeAreaView>
    </DraftsContext.Provider>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.page },
  center: { justifyContent: "center", alignItems: "center", padding: 24, gap: 16 },
  body: { padding: 16, gap: 16 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  name: { fontSize: 20, fontWeight: "700", color: color.text },
  muted: { fontSize: 15, color: color.muted },
  body16: { fontSize: 16, color: color.text, lineHeight: 24 },
  strong: { fontWeight: "700" },
  task: { gap: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
  taskTitle: { fontSize: 16, fontWeight: "600", color: color.text },
  small: { fontSize: 13, color: color.muted },
  overdue: { color: color.danger, fontWeight: "600" },
  waiting: { fontSize: 13, color: color.warn, fontWeight: "600" },
  actions: { flexDirection: "row", gap: 8, marginTop: 4 },
});
