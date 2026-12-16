import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeMemoryCandidates, memoryDedupeKey } from "./memory-curator.mjs";

test("keeps only short, durable-looking, non-sensitive string candidates", () => {
  const result = sanitizeMemoryCandidates([
    "Prefers concise explanations.",
    "Has a medical diagnosis that should be remembered.",
    "Lives at 14 Example Street.",
    "Uses ASTRA for an ongoing coding project.",
    42,
    ""
  ]);
  assert.deepEqual(result, [
    "Prefers concise explanations.",
    "Uses ASTRA for an ongoing coding project."
  ]);
});

test("deduplicates candidates independent of case and punctuation", () => {
  assert.equal(memoryDedupeKey("Likes concise answers!"), memoryDedupeKey("likes concise answers"));
  assert.deepEqual(sanitizeMemoryCandidates([
    "Likes concise answers!",
    "likes concise answers"
  ]), ["Likes concise answers!"]);
});

test("caps the output at three facts and each fact at 240 characters", () => {
  const values = [
    "Prefers concise explanations.",
    "Enjoys astronomy and space science.",
    "Works on an ongoing coding project.",
    "Wants automatic research with citations.",
    "A".repeat(400)
  ];
  const result = sanitizeMemoryCandidates(values);
  assert.equal(result.length, 3);
  assert.ok(result.every(value => value.length <= 240));
});

test("rejects sensitive categories conservatively", () => {
  for (const value of [
    "User has a health condition.",
    "User's phone number is 555-0100.",
    "User lives at a precise home address.",
    "User's date of birth is recorded."
  ]) assert.deepEqual(sanitizeMemoryCandidates([value]), []);
});
