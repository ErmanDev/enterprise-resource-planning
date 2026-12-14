import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { newId, peso, shouldRetry } from "../lib/report";
import { cartTotal, leftToSell, payment, step, toOutgoingSale, type Cart, type OutgoingSale, type PosProduct } from "../lib/sale";
import { flushSales, queueSale, waitingSales } from "../lib/saleOutbox";
import { core } from "../lib/supabase";
import { clockTime, todayManila } from "../lib/time";
import { Button, Card, color, ErrorText, Field } from "../ui";
import ReturnSale from "./ReturnSale";

interface Kiosk {
  id: string;
  name: string;
}

const read = async <T,>(k: string): Promise<T | null> => {
  const v = await AsyncStorage.getItem(k);
  return v ? (JSON.parse(v) as T) : null;
};
const write = (k: string, v: unknown) => AsyncStorage.setItem(k, JSON.stringify(v));

/**
 * The kiosk register. Works offline: products and prices are kept from the
 * last time the phone was online, and sales wait on the phone until they
 * can be sent (always before the day's report). Hidden unless the person is
 * working as Kiosk Attendant (`active`), but still sends what is waiting.
 */
export default function SellCard({ me, active, refreshKey, onSold }: { me: string; active: boolean; refreshKey: number; onSold: () => void }) {
  const [kiosk, setKiosk] = useState<Kiosk | null>(null);
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<OutgoingSale[]>([]);
  const [today, setToday] = useState<{ sales: number; total: number; refunded: number } | null>(null);
  const [cart, setCart] = useState<Cart>({});
  const [cashIn, setCashIn] = useState("");
  const [gcash, setGcash] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [returning, setReturning] = useState(false);

  const refresh = useCallback(async () => {
    const flushed = await flushSales(me);
    setWaiting(flushed.left);
    if (flushed.refused.length) setError(flushed.refused.join("\n"));
    if (!active) return;

    const key = (...parts: string[]) => `ibms:${me}:${parts.join(":")}`;
    const o = await core().from("v_inventory_locations").select("id,name").eq("is_active", true).eq("kind", "kiosk").eq("attendant_id", me).order("name").limit(1);
    let mine: Kiosk | null;
    if (o.error) {
      if (!shouldRetry(o.error)) setError(o.error.message);
      mine = await read<Kiosk>(key("kiosk"));
    } else {
      mine = (o.data[0] as Kiosk | undefined) ?? null;
      await write(key("kiosk"), mine);
    }
    setKiosk(mine);
    if (!mine) return;

    const cached = await read<{ rows: PosProduct[]; at: string }>(key("pos", mine.id));
    if (cached) {
      setProducts(cached.rows);
      setFetchedAt(cached.at);
    }
    const [p, t] = await Promise.all([
      core().rpc("pos_products", { p_location_id: mine.id }),
      core().rpc("sales_day_totals", { p_day: todayManila(), p_location_id: mine.id }).single(),
    ]);
    const err = p.error ?? t.error;
    if (err) {
      if (!shouldRetry(err)) setError(err.message);
      setOffline(true);
      return;
    }
    setOffline(flushed.offline);
    const at = new Date().toISOString();
    setProducts(p.data as PosProduct[]);
    setFetchedAt(at);
    await write(key("pos", mine.id), { rows: p.data, at });
    const d = t.data as { sales: number; total: number; refunded: number };
    setToday({ sales: d.sales, total: Number(d.total), refunded: Number(d.refunded) });
  }, [me, active]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refresh() only sets state after its awaits
    void refresh();
  }, [refresh, refreshKey]);

  // Try again when the app comes back to the front, and every 30 s while a sale waits.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && void refresh());
    const timer = waiting.length ? setInterval(() => void refresh(), 30_000) : null;
    return () => {
      sub.remove();
      if (timer) clearInterval(timer);
    };
  }, [refresh, waiting.length]);

  if (!kiosk) return error ? <ErrorText>{error}</ErrorText> : null;

  const left = leftToSell(products, waiting, kiosk.id);
  const total = cartTotal(products, cart);
  const pay = payment(total, cashIn, gcash);
  const money = (v: string) => v.replace(/[^0-9.]/g, "");

  async function sell() {
    if (!kiosk || pay.problem) return;
    setBusy(true);
    setError(null);
    const sale = toOutgoingSale(newId(), kiosk.id, cart, total, pay, new Date().toISOString());
    await queueSale(me, sale);
    setCart({});
    setCashIn("");
    setGcash("");
    await refresh();
    const stillWaiting = (await waitingSales(me)).some((s) => s.client_id === sale.client_id);
    setDone(`${stillWaiting ? "Saved on this phone; it sends when you're back online." : "Sold."} ${peso(total)}${pay.change ? ` · change ${peso(pay.change)}` : ""}`);
    setBusy(false);
    onSold();
  }

  return (
    <Card title={`Sell · ${kiosk.name}`}>
      {error && <ErrorText>{error}</ErrorText>}
      <Text style={s.small}>
        {today ? `Today: ${today.sales} sale${today.sales === 1 ? "" : "s"} · ${peso(today.total)}${today.refunded ? ` · ${peso(today.refunded)} refunded` : ""}` : "Today: …"}
        {waiting.length ? ` · ${waiting.length} waiting to send` : ""}
      </Text>
      {done && <Text style={s.ok}>{done}</Text>}

      {products.length === 0 ? (
        <Text style={s.muted}>{offline ? "Connect to the internet once to load your products." : "No stock to sell. Ask for stock to be issued to the kiosk."}</Text>
      ) : (
        products.map((p) => {
          const qty = cart[p.product_id] ?? 0;
          const can = left[p.product_id] ?? 0;
          return (
            <View key={p.product_id} style={s.product}>
              <View style={{ flex: 1 }}>
                <Text style={s.productName}>{p.product_name}</Text>
                <Text style={s.small}>
                  {p.price === null ? "No price set" : peso(Number(p.price))} · {Math.max(can - qty, 0)} left
                </Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel={`Less ${p.product_name}`} disabled={!qty} onPress={() => setCart(step(cart, p.product_id, -1, can))} style={[s.stepper, !qty && s.off]}>
                <Text style={s.stepText}>−</Text>
              </Pressable>
              <Text style={s.qty} accessibilityLabel={`${qty} ${p.product_name}`}>
                {qty}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`More ${p.product_name}`}
                disabled={p.price === null || qty >= can}
                onPress={() => {
                  setDone(null);
                  setCart(step(cart, p.product_id, 1, can));
                }}
                style={[s.stepper, (p.price === null || qty >= can) && s.off]}
              >
                <Text style={s.stepText}>+</Text>
              </Pressable>
            </View>
          );
        })
      )}

      {total > 0 && (
        <View style={s.pay}>
          <Text style={s.total}>Total {peso(total)}</Text>
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Field label="Cash received" keyboardType="decimal-pad" placeholder="0" value={cashIn} onChangeText={(v) => setCashIn(money(v))} />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="GCash" keyboardType="decimal-pad" placeholder="0" value={gcash} onChangeText={(v) => setGcash(money(v))} />
            </View>
          </View>
          {pay.problem ? <Text style={s.danger}>{pay.problem}</Text> : <Text style={s.body}>Change {peso(pay.change)}</Text>}
          <Button label="Complete sale" variant="primary" busy={busy} disabled={!!pay.problem} onPress={() => void sell()} />
        </View>
      )}
      {offline && fetchedAt && <Text style={s.small}>{`You're offline. Stock and prices as of ${clockTime(fetchedAt)}.`}</Text>}
      {returning ? (
        <ReturnSale
          kioskId={kiosk.id}
          onClose={() => setReturning(false)}
          onReturned={(msg) => {
            setReturning(false);
            setDone(msg);
            void refresh();
            onSold();
          }}
        />
      ) : (
        <Button label="Return a sale" onPress={() => setReturning(true)} />
      )}
    </Card>
  );
}

const s = StyleSheet.create({
  body: { fontSize: 16, color: color.text },
  muted: { fontSize: 15, color: color.muted },
  small: { fontSize: 13, color: color.muted },
  ok: { fontSize: 14, color: color.success, fontWeight: "600" },
  danger: { fontSize: 14, color: color.danger, fontWeight: "600" },
  product: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: color.line },
  productName: { fontSize: 16, fontWeight: "600", color: color.text },
  stepper: { width: 48, height: 48, borderRadius: 24, borderWidth: 1, borderColor: color.border, alignItems: "center", justifyContent: "center" },
  stepText: { fontSize: 24, color: color.text },
  off: { opacity: 0.4 },
  qty: { minWidth: 28, textAlign: "center", fontSize: 18, fontWeight: "700", color: color.text },
  pay: { gap: 8, paddingTop: 12, borderTopWidth: 1, borderTopColor: color.line },
  total: { fontSize: 20, fontWeight: "700", color: color.text },
  row: { flexDirection: "row", gap: 8 },
});
