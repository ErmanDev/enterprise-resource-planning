// node --test tests/
import assert from "node:assert/strict";
import { test } from "node:test";
import { estimate, type Assumptions } from "../src/lib/pricing.ts";

const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const base: Assumptions = { eggCost: 8, rawAddition: 4, cookedAddition: 7, eggsPerGood: 1.25, rawPerCooked: 1.04, expenses: 2000, produced: 1000 };

test("suggested price is the egg cost plus the CEO's addition", () => {
  near(estimate("raw", base, 14, 0).suggested, 12);
  near(estimate("cooked", base, 18, 0).suggested, 15);
});

test("losses and expenses come off before profit", () => {
  const e = estimate("raw", base, 14, 500);
  near(e.goodsCost, 10); // 1.25 eggs at 8
  near(e.losses, 2);
  near(e.expenseShare, 2);
  near(e.breakEven, 12);
  near(e.grossMargin, 4);
  near(e.profitPerPiece, 2);
  near(e.totalProfit, 1000);
});

test("cooked balut also carries cooking losses", () => {
  near(estimate("cooked", base, 18, 1).goodsCost, 10.4);
});

test("selling at the suggested price can still lose money", () => {
  near(estimate("raw", base, 12, 100).profitPerPiece, 0);
  assert.ok(estimate("raw", { ...base, expenses: 5000 }, 12, 100).totalProfit! < 0);
});

test("no production yet: the share of expenses is unknown, not zero", () => {
  const e = estimate("raw", { ...base, produced: 0 }, 14, 100);
  assert.equal(e.expenseShare, null);
  assert.equal(e.profitPerPiece, null);
  near(e.grossMargin, 4);
});
