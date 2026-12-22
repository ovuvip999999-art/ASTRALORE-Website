import test from "node:test";
import assert from "node:assert/strict";
import {
  ASTRA_RESPONSE_COMPLETION_MARKER,
  ASTRA_STREAM_IDLE_TIMEOUT_MS,
  buildAstraResponseBaseMessages,
  buildAstraResponseContinuationMessages,
  getAstraResponsePassLimit,
  parseAstraResponsePass
} from "./response-streaming.mjs";

test("ordinary responses receive the completion contract and multiple passes", () => {
  const messages = buildAstraResponseBaseMessages([{ role: "system", content: "ASTRA" }, { role: "user", content: "Explain a process." }]);
  assert.match(messages[0].content, /RESPONSE COMPLETION CONTRACT/);
  assert.ok(messages[0].content.includes(ASTRA_RESPONSE_COMPLETION_MARKER));
  assert.equal(getAstraResponsePassLimit(false), 3);
});

test("long responses receive the extended pass budget", () => {
  const messages = buildAstraResponseBaseMessages([{ role: "system", content: "ASTRA" }], { longResponseRequested: true });
  assert.match(messages[0].content, /LONG RESPONSE MODE/);
  assert.equal(getAstraResponsePassLimit(true), 8);
});

test("continuation preserves the complete previous answer and marker contract", () => {
  const base = buildAstraResponseBaseMessages([{ role: "system", content: "ASTRA" }]);
  const continued = buildAstraResponseContinuationMessages(base, "Already completed section one.");
  assert.equal(continued.at(-2).role, "assistant");
  assert.equal(continued.at(-2).content, "Already completed section one.");
  assert.match(continued.at(-1).content, /Do not repeat any existing text/);
  assert.ok(continued.at(-1).content.includes(ASTRA_RESPONSE_COMPLETION_MARKER));
});

test("completion marker is stripped only when it is the final marker", () => {
  assert.deepEqual(parseAstraResponsePass("Answer complete.\n" + ASTRA_RESPONSE_COMPLETION_MARKER), {
    content: "Answer complete.", complete: true, reason: "marker"
  });
  const providerStopped = parseAstraResponsePass("Hello! How can I help?");
  assert.deepEqual(providerStopped, { content: "Hello! How can I help?", complete: true, reason: "provider_stop" });
  const partial = parseAstraResponsePass("Answer still in progress.", ASTRA_RESPONSE_COMPLETION_MARKER, "length");
  assert.deepEqual(partial, { content: "Answer still in progress.", complete: false, reason: "token_limit" });
});

test("stream idle timeout is long enough for slower free inference", () => {
  assert.ok(ASTRA_STREAM_IDLE_TIMEOUT_MS >= 90_000);
});


test("a normal short greeting without the internal marker is complete", () => {
  const result = parseAstraResponsePass("Hello! How can I help you today?");
  assert.equal(result.complete, true);
  assert.equal(result.reason, "provider_stop");
});

test("only an explicit provider token-limit stop requests continuation", () => {
  for (const finishReason of ["length", "max_tokens", "max_token"]) {
    const result = parseAstraResponsePass("A long answer ending at the token cap.", ASTRA_RESPONSE_COMPLETION_MARKER, finishReason);
    assert.equal(result.complete, false);
    assert.equal(result.reason, "token_limit");
  }
});
