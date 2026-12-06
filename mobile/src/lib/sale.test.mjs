// Run: node --test src/lib/sale.test.mjs   (Node 23+ loads the .ts file directly)
import assert from "node:assert/strict";
import { test } from "node:test";
import { cartTotal, leftToSell, payment, step, toOutgoingSale } from "./sale.ts";

const products = [
  { product_id: "b", product_name: "Cooked balut", unit: "piece", on_hand: 5, price: 20 },
  { product_id: "p", product_name: "Penoy", unit: "piece", on_hand: 2, price: 18 },
];

test("stock left subtracts sales still waiting on the phone, for this kiosk only", () => {
  const waiting = [
    { client_id: "1", location_id: "k", sold_at: "", lines: [{ product_id: "b", qty: 2 }], cash: 40, gcash: 0, total: 40 },
    { client_id: "2", location_id: "other", sold_at: "", lines: [{ product_id: "b", qty: 3 }], cash: 60, gcash: 0, total: 60 },
  ];
  assert.deepEqual(leftToSell(products, waiting, "k"), { b: 3, p: 2 });
});

test("the cart never goes below 0 or above what is left", () => {
  let cart = step({}, "p", 1, 2);
  cart = step(cart, "p", 1, 2);
  cart = step(cart, "p", 1, 2);
  assert.deepEqual(cart, { p: 2 });
  assert.deepEqual(step(cart, "p", -2, 2), {});
  assert.equal(cartTotal(products, { b: 2, p: 1 }), 58);
});

test("payment: cash with change, GCash first, split, and problems", () => {
  assert.deepEqual(payment(58, "100", ""), { cash: 58, gcash: 0, change: 42, problem: null });
  assert.deepEqual(payment(58, "", "58"), { cash: 0, gcash: 58, change: 0, problem: null });
  assert.deepEqual(payment(58, "20", "40"), { cash: 18, gcash: 40, change: 2, problem: null });
  assert.equal(payment(58, "50", "").problem, "Cash received is ₱8.00 short.");
  assert.equal(payment(58, "", "60").problem, "GCash is more than the total.");
  assert.equal(payment(0, "", "").problem, "Add a product.");
});

test("an outgoing sale lists only products in the cart", () => {
  const s = toOutgoingSale("id", "k", { b: 2, p: 0 }, 40, { cash: 40, gcash: 0 }, "2026-12-05T08:00:00.000Z");
  assert.deepEqual(s.lines, [{ product_id: "b", qty: 2 }]);
  assert.equal(s.total, 40);
});

test("a return refunds at the sale's price and flags more than is left", async () => {
  const { returnTotal, toReturnLines } = await import("./sale.ts");
  const items = [
    { product_id: "b", product_name: "Cooked balut", qty: 3, unit_price: 20, returned: 1 },
    { product_id: "p", product_name: "Penoy", qty: 1, unit_price: 18, returned: 0 },
  ];
  assert.deepEqual(returnTotal(items, { b: { qty: 2, damaged: false }, p: { qty: 1, damaged: true } }), { total: 58, over: [] });
  assert.deepEqual(returnTotal(items, { b: { qty: 3, damaged: false } }).over, ["Cooked balut"]);
  assert.deepEqual(toReturnLines({ b: { qty: 2, damaged: false }, p: { qty: 0, damaged: true } }), [{ product_id: "b", qty: 2, condition: "resell" }]);
});
