import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { newId, peso, shouldRetry } from "../lib/report";
import { returnTotal, toReturnLines, type ReturnPicks, type SoldItem } from "../lib/sale";
import { core } from "../lib/supabase";
import { clockTime, shortDate, todayManila } from "../lib/time";
import { Button, color, ErrorText, Field } from "../ui";

interface RecentSale {
  id: string;
  ref_no: string;
  sold_on: string;
  sold_at: string;
  total: number;
  returned: number;
  items: SoldItem[];
}

/** Take back items from one of the kiosk's sales this past week. Needs a connection. */
export default function ReturnSale({ kioskId, onClose, onReturned }: { kioskId: string; onClose: () => void; onReturned: (msg: string) => void }) {
  const [sales, setSales] = useState<RecentSale[] | null>(null);
  const [sale, setSale] = useState<RecentSale | null>(null);
  const [picks, setPicks] = useState<ReturnPicks>({});
  const [byGcash, setByGcash] = useState(false);
  const [reason, setReason] = useState("");
  const [clientId, setClientId] = useState(newId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const weekAgo = new Date(Date.parse(todayManila()) - 7 * 86_400_000).toISOString().slice(0, 10);
    const r = await core()
      .from("v_sales")
      .select("id,ref_no,sold_on,sold_at,total,returned,items")
      .eq("location_id", kioskId)
      .gte("sold_on", weekAgo)
      .order("sold_at", { ascending: false })
      .limit(10);
    if (r.error) {
      setError(shouldRetry(r.error) ? "Returns need a connection. Try again when you're back online." : r.error.message);
      setSales([]);
      return;
    }
    setSales(r.data as RecentSale[]);
  }, [kioskId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() only sets state after its await
    void load();
  }, [load]);

  const { total, over } = sale ? returnTotal(sale.items, picks) : { total: 0, over: [] as string[] };
  const problem = over.length ? `More than is left of the sale: ${over.join(", ")}` : null;

  async function save() {
    if (!sale) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await core().rpc("record_return", {
      p_client_id: clientId,
      p_sale_id: sale.id,
      p_lines: toReturnLines(picks),
      p_refund_cash: byGcash ? 0 : total,
      p_refund_gcash: byGcash ? total : 0,
      p_reason: reason.trim(),
    });
    setBusy(false);
    if (err) {
      setError(shouldRetry(err) ? "Returns need a connection. Try again when you're back online." : err.message);
      return;
    }
    onReturned(`Returned · ${(data as { ref_no: string }).ref_no}. Hand back ${peso(total)}${byGcash ? " by GCash" : " cash"}.`);
  }

  const pick = (id: string, patch: Partial<{ qty: number; damaged: boolean }>) => {
    const cur = picks[id] ?? { qty: 0, damaged: false };
    setPicks({ ...picks, [id]: { ...cur, ...patch, qty: Math.max(patch.qty ?? cur.qty, 0) } });
  };

  return (
    <View style={s.box}>
      <View style={s.head}>
        <Text style={s.title}>{sale ? `Return from ${sale.ref_no}` : "Return a sale"}</Text>
        <Button label={sale ? "Back" : "Close"} onPress={() => (sale ? setSale(null) : onClose())} />
      </View>
      {error && <ErrorText>{error}</ErrorText>}

      {!sale ? (
        sales === null ? (
          <Text style={s.muted}>Loading…</Text>
        ) : sales.length === 0 ? (
          <Text style={s.muted}>No sales this past week.</Text>
        ) : (
          sales.map((x) => {
            const left = x.items.some((i) => i.qty > i.returned);
            return (
              <Pressable
                key={x.id}
                accessibilityRole="button"
                accessibilityLabel={`Return from ${x.ref_no}`}
                disabled={!left}
                onPress={() => {
                  setSale(x);
                  setPicks({});
                  setReason("");
                  setClientId(newId());
                }}
                style={[s.sale, !left && { opacity: 0.5 }]}
              >
                <Text style={s.saleRef}>
                  {x.ref_no} · {peso(Number(x.total))}
                  {Number(x.returned) > 0 ? ` (−${peso(Number(x.returned))})` : ""}
                </Text>
                <Text style={s.small}>
                  {x.sold_on === todayManila() ? "" : `${shortDate(x.sold_on)} `}
                  {clockTime(x.sold_at)} · {x.items.map((i) => `${i.qty} ${i.product_name}`).join(", ")}
                  {left ? "" : " · all returned"}
                </Text>
              </Pressable>
            );
          })
        )
      ) : (
        <>
          {sale.items.map((i) => {
            const p = picks[i.product_id] ?? { qty: 0, damaged: false };
            const left = i.qty - i.returned;
            return (
              <View key={i.product_id} style={s.line}>
                <View style={s.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.name}>{i.product_name}</Text>
                    <Text style={s.small}>
                      {peso(Number(i.unit_price))} · {left} of {i.qty} can come back
                    </Text>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Fewer back, ${i.product_name}`} disabled={!p.qty} onPress={() => pick(i.product_id, { qty: p.qty - 1 })} style={[s.step, !p.qty && s.off]}>
                    <Text style={s.stepText}>−</Text>
                  </Pressable>
                  <Text style={s.qty}>{p.qty}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={`More back, ${i.product_name}`} disabled={p.qty >= left} onPress={() => pick(i.product_id, { qty: p.qty + 1 })} style={[s.step, p.qty >= left && s.off]}>
                    <Text style={s.stepText}>+</Text>
                  </Pressable>
                </View>
                {p.qty > 0 && (
                  <View style={s.chips}>
                    {[false, true].map((d) => (
                      <Pressable key={String(d)} accessibilityRole="button" accessibilityState={{ selected: p.damaged === d }} onPress={() => pick(i.product_id, { damaged: d })} style={[s.chip, p.damaged === d && s.chipOn]}>
                        <Text style={s.chipText}>{d ? "Damaged" : "Can sell again"}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
              </View>
            );
          })}
          <View style={s.chips}>
            {[false, true].map((g) => (
              <Pressable key={String(g)} accessibilityRole="button" accessibilityState={{ selected: byGcash === g }} onPress={() => setByGcash(g)} style={[s.chip, byGcash === g && s.chipOn]}>
                <Text style={s.chipText}>{g ? "Refund by GCash" : "Refund cash"}</Text>
              </Pressable>
            ))}
          </View>
          <Field label="Reason" placeholder="Why the items came back" value={reason} onChangeText={setReason} />
          {problem && <Text style={s.danger}>{problem}</Text>}
          <Button label={`Refund ${peso(total)}`} variant="primary" busy={busy} disabled={total <= 0 || !!problem || !reason.trim()} onPress={() => void save()} />
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  box: { gap: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, fontSize: 17, fontWeight: "700", color: color.text },
  muted: { fontSize: 15, color: color.muted },
  small: { fontSize: 13, color: color.muted },
  danger: { fontSize: 14, color: color.danger, fontWeight: "600" },
  sale: { minHeight: 48, justifyContent: "center", paddingVertical: 8, borderTopWidth: 1, borderTopColor: color.line },
  saleRef: { fontSize: 16, fontWeight: "600", color: color.text },
  line: { gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: color.line },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  name: { fontSize: 16, fontWeight: "600", color: color.text },
  step: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: color.border, alignItems: "center", justifyContent: "center" },
  stepText: { fontSize: 22, color: color.text },
  off: { opacity: 0.4 },
  qty: { minWidth: 24, textAlign: "center", fontSize: 18, fontWeight: "700", color: color.text },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 40, justifyContent: "center", paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: color.border },
  chipOn: { borderColor: color.brand, backgroundColor: color.brandSoft },
  chipText: { fontSize: 14, color: color.text },
});
