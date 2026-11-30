import test from "node:test";
import assert from "node:assert/strict";
import { nextUtcDailyResetAt } from "./creative-availability.mjs";

test("calculates the next UTC midnight from an ordinary time", () => {
  assert.equal(
    nextUtcDailyResetAt(new Date("2026-11-30T18:00:00.000Z")),
    "2026-12-01T00:00:00.000Z"
  );
});

test("moves to the next day when called exactly at UTC midnight", () => {
  assert.equal(
    nextUtcDailyResetAt(new Date("2026-11-30T00:00:00.000Z")),
    "2026-12-01T00:00:00.000Z"
  );
});

test("handles month and year boundaries", () => {
  assert.equal(
    nextUtcDailyResetAt(new Date("2026-12-31T23:59:59.000Z")),
    "2027-01-01T00:00:00.000Z"
  );
});

test("handles leap-day boundaries", () => {
  assert.equal(
    nextUtcDailyResetAt(new Date("2028-02-29T12:00:00.000Z")),
    "2028-03-01T00:00:00.000Z"
  );
});

test("rejects invalid dates instead of emitting a misleading reset time", () => {
  assert.throws(() => nextUtcDailyResetAt(new Date("invalid")), TypeError);
});
