// Run: node --test src/lib/time.test.mjs   (Node 23+ loads the .ts file directly)
import assert from "node:assert/strict";
import { test } from "node:test";
import { clockTime, lastDays, shortDate, todayManila } from "./time.ts";

test("Manila date rolls over at 16:00 UTC", () => {
  assert.equal(todayManila(new Date("2026-12-03T15:59:00Z")), "2026-12-03");
  assert.equal(todayManila(new Date("2026-12-03T16:00:00Z")), "2026-12-04");
});

test("clock time is 12-hour Manila time", () => {
  assert.equal(clockTime("2026-12-04T09:05:00Z"), "5:05 PM");
  assert.equal(clockTime("2026-12-03T16:00:00Z"), "12:00 AM");
  assert.equal(clockTime("2026-12-04T04:30:00+00:00"), "12:30 PM");
  assert.equal(clockTime(null), "—");
});

test("short date", () => {
  assert.equal(shortDate("2026-12-04"), "Dec 4");
  assert.equal(shortDate("2027-01-15"), "Jan 15");
});

test("the last days start with today in Manila and cross the month", () => {
  assert.deepEqual(lastDays(3, new Date("2026-11-30T16:30:00Z")), ["2026-12-01", "2026-11-30", "2026-11-29"]);
});
