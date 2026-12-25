import test from "node:test";
import assert from "node:assert/strict";
import { generateStructuredOutput } from "./nova-structured-output.mjs";

test("accepts valid structured output without retrying", async () => {
  let calls = 0;
  const value = await generateStructuredOutput({ messages: [{ role: "user", content: "plan" }], requestModel: async () => { calls++; return { response: JSON.stringify({ summary: "ok" }) }; }, validate: value => typeof value.summary === "string" });
  assert.equal(value.summary, "ok"); assert.equal(calls, 1);
});

test("repairs malformed model output once", async () => {
  let calls = 0;
  const value = await generateStructuredOutput({ messages: [{ role: "system", content: "JSON only" }, { role: "user", content: "task" }], requestModel: async messages => { calls++; if (calls === 1) return { response: "Here is the result: {broken" }; assert.match(messages.at(-1).content, /corrected JSON object/); return { response: JSON.stringify({ files: [{ path: "src/a.js", content: "ok" }], deletions: [] }) }; }, validate: value => Array.isArray(value.files) && value.files.every(file => typeof file.path === "string" && typeof file.content === "string") && Array.isArray(value.deletions) });
  assert.equal(value.files[0].path, "src/a.js"); assert.equal(calls, 2);
});

test("retries schema-invalid JSON", async () => {
  let calls = 0;
  const value = await generateStructuredOutput({ messages: [{ role: "user", content: "diagnose" }], requestModel: async () => ++calls === 1 ? JSON.stringify({ diagnostics: [42] }) : JSON.stringify({ diagnostics: ["test failed"] }), validate: value => Array.isArray(value.diagnostics) && value.diagnostics.every(item => typeof item === "string") });
  assert.deepEqual(value.diagnostics, ["test failed"]); assert.equal(calls, 2);
});

test("rejects invalid output after one retry", async () => {
  let calls = 0;
  await assert.rejects(generateStructuredOutput({ messages: [{ role: "user", content: "task" }], requestModel: async () => { calls++; return "not JSON"; } }), error => error.code === "NOVA_INVALID_STRUCTURED_RESPONSE" && error.status === 502);
  assert.equal(calls, 2);
});

test("does not retry provider transport errors", async () => {
  let calls = 0;
  await assert.rejects(generateStructuredOutput({ messages: [{ role: "user", content: "task" }], requestModel: async () => { calls++; throw new Error("provider unavailable"); } }), /provider unavailable/);
  assert.equal(calls, 1);
});
