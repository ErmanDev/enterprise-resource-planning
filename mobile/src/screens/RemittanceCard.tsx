import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { cached } from "../lib/cached";
import { peso } from "../lib/report";
import { core } from "../lib/supabase";
import { lastDays, shortDate, todayManila } from "../lib/time";
import { Card, color, ErrorText } from "../ui";

interface Row {
  report_id: string;
  report_ref: string;
  report_date: string;
  location_name: string;
  balut_sales: number;
  penoy_sales: number;
  other_sales: number;
  salary_deductions: number;
  other_deductions: number;
  pending_deductions: number;
  expected: number;
  paid: number;
  settled: number;
  balance: number;
  status: "unpaid" | "short" | "settled" | "over";
  review_pending: boolean;
}
type Range = "week" | "month";
const rangeLabel: Record<Range, string> = { week: "Last 7 days", month: "This month" };

function statusText(r: Row): string {
  if (r.status === "short") return `${peso(Number(r.balance))} short`;
  if (r.status === "over") return `${peso(-Number(r.balance))} excess`;
  return r.status === "unpaid" ? "Not paid yet" : "Settled";
}

/** A vendor's or kiosk attendant's own days: what they should remit, how it was worked out, and what they paid. */
export default function RemittanceCard({ refreshKey }: { refreshKey: number }) {
  const [range, setRange] = useState<Range>("week");
  const [loaded, setLoaded] = useState<{ range: Range; rows: Row[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let active = true; // ignore an answer for a range that is no longer picked
    const to = todayManila();
    const from = range === "week" ? lastDays(7)[6] : `${to.slice(0, 8)}01`;
    void cached<Row[]>(`remittance-${range}`, () => core().rpc("my_remittance", { p_from: from, p_to: to })).then((r) => {
      if (!active) return;
      setError(r.error ? r.error.message : null);
      setOffline(r.offline);
      if (r.data) setLoaded({ range, rows: [...r.data].sort((a, b) => b.report_date.localeCompare(a.report_date)) });
    });
    return () => {
      active = false;
    };
  }, [range, refreshKey]);

  const rows = loaded?.range === range ? loaded.rows : null;
  const sum = (f: (r: Row) => number) => (rows ?? []).reduce((t, r) => t + Number(f(r)), 0);

  return (
    <Card title="Expected and paid">
      <View style={s.chips}>
        {(["week", "month"] as const).map((k) => (
          <Pressable key={k} accessibilityRole="radio" accessibilityState={{ selected: k === range }} onPress={() => setRange(k)} style={[s.chip, k === range && s.chipOn]}>
            <Text style={s.chipText}>{rangeLabel[k]}</Text>
          </Pressable>
        ))}
      </View>
      {error && <ErrorText>{error}</ErrorText>}
      {!rows ? (
        !error && <Text style={s.muted}>{offline ? "Connect to the internet once to load your records." : "Loading…"}</Text>
      ) : rows.length === 0 ? (
        <Text style={s.muted}>No daily reports yet for these days.</Text>
      ) : (
        <>
          <View style={s.total}>
            <Line label="To remit" value={sum((r) => r.expected)} strong />
            <Line label="Paid" value={sum((r) => r.paid)} />
            <Line label="Still owed" value={sum((r) => Math.max(0, Number(r.balance)))} strong />
          </View>
          {rows.map((r) => (
            <View key={r.report_id} style={s.row}>
              <View style={s.head}>
                <Text style={s.name}>
                  {shortDate(r.report_date)} · {r.location_name}
                </Text>
                <Text style={[s.status, r.status === "settled" ? s.ok : r.status !== "over" && s.danger]}>{statusText(r)}</Text>
              </View>
              <Line label="Balut sales" value={r.balut_sales} />
              <Line label="Penoy sales" value={r.penoy_sales} />
              {Number(r.other_sales) !== 0 && <Line label="Other sales" value={r.other_sales} />}
              {Number(r.salary_deductions) !== 0 && <Line label="Less salaries" value={-Number(r.salary_deductions)} />}
              {Number(r.other_deductions) !== 0 && <Line label="Less other deductions" value={-Number(r.other_deductions)} />}
              <Line label="To remit" value={r.expected} strong />
              <Line label="Paid" value={r.paid} />
              {Number(r.settled) !== 0 && <Line label="Settled by management" value={r.settled} />}
              {Number(r.pending_deductions) > 0 && <Text style={s.wait}>{peso(Number(r.pending_deductions))} in deductions still waiting for approval, not taken off yet</Text>}
              {r.review_pending && <Text style={s.wait}>Damaged and returned eggs not checked by management yet</Text>}
              <Text style={s.small}>{r.report_ref}</Text>
            </View>
          ))}
        </>
      )}
    </Card>
  );
}

function Line({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  const v = Number(value);
  return (
    <View style={s.line}>
      <Text style={[s.body, strong && s.bold]}>{label}</Text>
      <Text style={[s.body, strong && s.bold]}>{v < 0 ? `−${peso(-v)}` : peso(v)}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 22, borderWidth: 1, borderColor: color.border },
  chipOn: { borderColor: color.brand, backgroundColor: color.brandSoft },
  chipText: { fontSize: 14, color: color.text },
  total: { backgroundColor: color.brandSoft, borderRadius: 10, padding: 12, gap: 4 },
  row: { gap: 3, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
  head: { flexDirection: "row", justifyContent: "space-between", gap: 8, marginBottom: 2 },
  name: { flex: 1, fontSize: 16, fontWeight: "600", color: color.text },
  status: { fontSize: 14, fontWeight: "600", color: color.text },
  ok: { color: color.success },
  danger: { color: color.danger },
  line: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  body: { fontSize: 15, color: color.text, fontVariant: ["tabular-nums"] },
  bold: { fontWeight: "700" },
  muted: { fontSize: 15, color: color.muted },
  small: { fontSize: 13, color: color.muted },
  wait: { fontSize: 13, color: color.warn, fontWeight: "600" },
});
