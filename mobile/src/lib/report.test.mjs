// Run: node --test src/lib/report.test.mjs   (Node 23+ loads the .ts file directly)
import assert from "node:assert/strict";
import { test } from "node:test";
import { newId, shouldRetry, soldOf, toOutgoing, totals } from "./report.ts";

const balut = { product_id: "b", product_name: "Cooked balut", unit: "piece", opening: 0, received: 50, other_changes: 0, expected_end: 50, unit_price: 22 };
const penoy = { product_id: "p", product_name: "Penoy", unit: "piece", opening: 0, received: 10, other_changes: 0, expected_end: 10, unit_price: 18 };
const draft = (lines, cash = "", gcash = "") => ({ lines, cash, gcash, concerns: "" });

test("sold is what they had minus left, damaged and returned", () => {
  assert.equal(soldOf(balut, { ending: "5", damaged: "2", returned: "3" }), 40);
  assert.equal(soldOf(balut, { ending: "", damaged: "2", returned: "" }), null);
  assert.equal(soldOf(balut, undefined), null);
});

test("totals: accounted value, declared money and readiness", () => {
  const d = draft({ b: { ending: "5", damaged: "2", returned: "3" }, p: { ending: "0", damaged: "", returned: "" } }, "500", "100");
  assert.deepEqual(totals([balut, penoy], d), { accounted: 1060, declared: 600, difference: -460, over: [], ready: true });
  assert.equal(totals([balut, penoy], draft({ b: { ending: "5", damaged: "", returned: "" } })).ready, false);
  const over = totals([balut], draft({ b: { ending: "45", damaged: "6", returned: "" } }));
  assert.deepEqual([over.ready, over.over], [false, ["Cooked balut"]]);
});

test("the outgoing report turns blanks into zeros", () => {
  const o = toOutgoing("id1", "loc", "2026-12-04", [balut], draft({ b: { ending: "5", damaged: "", returned: "" } }, "", "12.5"));
  assert.deepEqual(o.lines, [{ product_id: "b", ending: 5, damaged: 0, returned: 0 }]);
  assert.deepEqual([o.cash, o.gcash, o.concerns], [0, 12.5, null]);
});

test("retry on no connection or an expired login, not on a refusal", () => {
  assert.equal(shouldRetry({ code: "" }), true);
  assert.equal(shouldRetry({}), true);
  assert.equal(shouldRetry({ code: "PGRST301" }), true);
  assert.equal(shouldRetry({ code: "P0001" }), false);
  assert.equal(shouldRetry({ code: "42501" }), false);
});

test("ids look like UUIDs", () => {
  assert.match(newId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
