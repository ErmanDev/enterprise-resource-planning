// Kiosk POS logic with no React Native imports, so node --test can run it.

/** A product the kiosk can sell, as core.pos_products returns it. */
export interface PosProduct {
  product_id: string;
  product_name: string;
  unit: string;
  on_hand: number;
  price: number | null;
}

/** Product id → quantity in the cart. */
export type Cart = Record<string, number>;

/** A sale waiting on the phone until it reaches the server. */
export interface OutgoingSale {
  client_id: string;
  location_id: string;
  sold_at: string;
  lines: { product_id: string; qty: number }[];
  cash: number;
  gcash: number;
  total: number;
  /** The role it was made in, for people with several. */
  role_id?: string | null;
}

const n = (s: string) => (s.trim() === "" ? 0 : Number(s));
const cents = (v: number) => Math.round(v * 100) / 100;

/** What is left to sell: the last stock from the server minus sales still waiting on the phone. */
export function leftToSell(products: PosProduct[], waiting: OutgoingSale[], locationId: string): Record<string, number> {
  const left: Record<string, number> = {};
  for (const p of products) left[p.product_id] = p.on_hand;
  for (const s of waiting) {
    if (s.location_id !== locationId) continue;
    for (const l of s.lines) if (l.product_id in left) left[l.product_id] -= l.qty;
  }
  return left;
}

/** Adds (or removes, with a negative step) one, never below 0 or above what is left. */
export function step(cart: Cart, productId: string, by: number, left: number): Cart {
  const qty = Math.min(Math.max((cart[productId] ?? 0) + by, 0), Math.max(left, 0));
  const next = { ...cart, [productId]: qty };
  if (!qty) delete next[productId];
  return next;
}

export function cartTotal(products: PosProduct[], cart: Cart): number {
  return cents(products.reduce((s, p) => s + (cart[p.product_id] ?? 0) * (p.price ?? 0), 0));
}

/**
 * Splits the payment: GCash first, the rest in cash. `cash` is what the sale
 * records (exactly the rest), `change` what goes back from the cash received.
 */
export function payment(total: number, cashReceived: string, gcash: string) {
  const g = cents(n(gcash));
  const cash = cents(Math.max(total - g, 0));
  const change = cents(n(cashReceived) - cash);
  const problem =
    total <= 0 ? "Add a product." : g > total ? "GCash is more than the total." : cash > 0 && change < 0 ? `Cash received is ${peso(-change)} short.` : null;
  return { cash, gcash: g, change: cash > 0 ? Math.max(change, 0) : 0, problem };
}

export function toOutgoingSale(clientId: string, locationId: string, cart: Cart, total: number, pay: { cash: number; gcash: number }, soldAt: string): OutgoingSale {
  return {
    client_id: clientId,
    location_id: locationId,
    sold_at: soldAt,
    lines: Object.entries(cart)
      .filter(([, qty]) => qty > 0)
      .map(([product_id, qty]) => ({ product_id, qty })),
    cash: pay.cash,
    gcash: pay.gcash,
    total,
  };
}

/** "₱1,060.00" */
const peso = (v: number) => `₱${v.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One line of a sale, as core.v_sales lists it. */
export interface SoldItem {
  product_id: string;
  product_name: string;
  qty: number;
  unit_price: number;
  returned: number;
}

/** Product id → how many come back, and whether they are damaged. */
export type ReturnPicks = Record<string, { qty: number; damaged: boolean }>;

/** The refund for what comes back, at the price on the sale; `over` names lines beyond what is left. */
export function returnTotal(items: SoldItem[], picks: ReturnPicks) {
  let total = 0;
  const over: string[] = [];
  for (const i of items) {
    const q = picks[i.product_id]?.qty ?? 0;
    if (q > i.qty - i.returned) over.push(i.product_name);
    total += q * Number(i.unit_price);
  }
  return { total: cents(total), over };
}

export function toReturnLines(picks: ReturnPicks) {
  return Object.entries(picks)
    .filter(([, p]) => p.qty > 0)
    .map(([product_id, p]) => ({ product_id, qty: p.qty, condition: p.damaged ? "damaged" : "resell" }));
}
