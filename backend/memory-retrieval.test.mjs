import test from "node:test";
import assert from "node:assert/strict";
import { rankRelevantMemories } from "./memory-retrieval.mjs";

test("selects only memories relevant to the current request", () => {
  const memories = [
    { text: "User is building the ASTRA coding project.", updated_at: "2026-12-15T12:00:00Z" },
    { text: "User prefers concise explanations.", updated_at: "2026-12-15T12:00:00Z" },
    { text: "User enjoys astronomy and space science.", updated_at: "2026-12-15T12:00:00Z" }
  ];
  const result = rankRelevantMemories(memories, "Help me debug my coding project", { limit: 3 });
  assert.deepEqual(result.map(item => item.text), ["User is building the ASTRA coding project."]);
});

test("uses recent user statements to resolve a short follow-up query", () => {
  const memories = [
    "User is building the ASTRA coding project.",
    "User prefers concise explanations.",
    "User enjoys astronomy and space science."
  ];
  const result = rankRelevantMemories(memories, "I am working on the coding project. Now help me fix it.", { limit: 3 });
  assert.ok(result.some(item => item.text.includes("coding project")));
});

test("returns no memories for greetings or unrelated requests", () => {
  const memories = [
    "User is building the ASTRA coding project.",
    "User prefers concise explanations."
  ];
  assert.deepEqual(rankRelevantMemories(memories, "Hello!", { limit: 5 }), []);
  assert.deepEqual(rankRelevantMemories(memories, "What is the capital of France?", { limit: 5 }), []);
});

test("filters sensitive memory candidates and caps result count", () => {
  const memories = [
    "User has a medical diagnosis to remember.",
    "User prefers concise explanations.",
    "User is building the ASTRA coding project.",
    "User enjoys astronomy and space science.",
    "User wants automatic research with citations."
  ];
  const result = rankRelevantMemories(memories, "User preferences and coding project astronomy research", { limit: 20 });
  assert.ok(result.length <= 8);
  assert.ok(result.every(item => !/medical diagnosis/i.test(item.text)));
});

test("returns no result for an empty query", () => {
  assert.deepEqual(rankRelevantMemories(["User prefers concise explanations."], "   "), []);
});
