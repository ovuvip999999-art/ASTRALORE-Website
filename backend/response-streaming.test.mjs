import test from "node:test";
import assert from "node:assert/strict";
import {
  ASTRA_CODE_RESPONSE_MAX_CHARS,
  ASTRA_CODE_RESPONSE_PASSES,
  ASTRA_RESPONSE_COMPLETION_MARKER,
  ASTRA_STREAM_IDLE_TIMEOUT_MS,
  buildAstraResponseBaseMessages,
  buildAstraResponseContinuationMessages,
  getAstraResponsePassLimit,
  isAstraCodeGenerationRequest,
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

test("multi-file and code-writing prompts automatically enter complete code mode", () => {
  assert.equal(isAstraCodeGenerationRequest("Make all 3 files and generate the code in chat."), true);
  assert.equal(isAstraCodeGenerationRequest("Write a Python script that reads a CSV file."), true);
  assert.equal(isAstraCodeGenerationRequest("Build a dashboard with editable student records."), true);
  assert.equal(isAstraCodeGenerationRequest("Explain how HTML and CSS work."), false);
  assert.equal(getAstraResponsePassLimit(false, true), ASTRA_CODE_RESPONSE_PASSES);
  assert.equal(ASTRA_CODE_RESPONSE_MAX_CHARS, 200_000);
  const messages = buildAstraResponseBaseMessages([{ role: "system", content: "ASTRA" }], { codeGenerationRequested: true });
  assert.match(messages[0].content, /COMPLETE CODE-GENERATION MODE/);
  assert.match(messages[0].content, /Never replace code with ellipses/);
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

test("code generation continues until the explicit completion marker is present", () => {
  const incomplete = parseAstraResponsePass("const app = {};", ASTRA_RESPONSE_COMPLETION_MARKER, "stop", { requireMarker: true });
  assert.deepEqual(incomplete, { content: "const app = {};", complete: false, reason: "completion_marker_missing" });
  const complete = parseAstraResponsePass("const app = {};\n" + ASTRA_RESPONSE_COMPLETION_MARKER, ASTRA_RESPONSE_COMPLETION_MARKER, "stop", { requireMarker: true });
  assert.equal(complete.complete, true);
  assert.equal(complete.content, "const app = {};");
});

test("stream idle timeout is long enough for slower free inference", () => {
  assert.ok(ASTRA_STREAM_IDLE_TIMEOUT_MS >= 300_000);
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
