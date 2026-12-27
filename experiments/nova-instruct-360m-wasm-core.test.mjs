import test from "node:test";
import assert from "node:assert/strict";
import {
  extract360mResponse,
  normalize360mPrompt,
  normalize360mTokenLimit,
  NOVA_360M_DEFAULT_NEW_TOKENS,
  readHeapSnapshot,
  NOVA_360M_DTYPE,
  NOVA_360M_MAX_NEW_TOKENS,
  NOVA_360M_MODEL,
  NOVA_360M_MODEL_SIZE_MB,
  NOVA_360M_REVISION
} from "./nova-instruct-360m-wasm-core.mjs";

test("360M prompt is required and bounded", () => {
  assert.throws(() => normalize360mPrompt("  "), /Enter an instruction/);
  assert.equal(normalize360mPrompt("x".repeat(700)).length, 500);
  assert.equal(normalize360mPrompt("  Explain gravity.  "), "Explain gravity.");
});

test("extracts final assistant message from chat-style output", () => {
  assert.equal(extract360mResponse([{ generated_text: [
    { role: "user", content: "Explain gravity." },
    { role: "assistant", content: "Gravity attracts objects with mass." }
  ] }]), "Gravity attracts objects with mass.");
});

test("extracts text output and rejects empty output", () => {
  assert.equal(extract360mResponse([{ generated_text: "A concise answer." }]), "A concise answer.");
  assert.throws(() => extract360mResponse([]), /no assistant response/);
});

test("defaults to 32 tokens and bounds requested generation limits", () => {
  assert.equal(NOVA_360M_DEFAULT_NEW_TOKENS, 32);
  assert.equal(normalize360mTokenLimit(undefined), 32);
  assert.equal(normalize360mTokenLimit(32), 32);
  assert.equal(normalize360mTokenLimit(80), 80);
  assert.equal(normalize360mTokenLimit(120), 80);
  assert.equal(normalize360mTokenLimit(0), 1);
});

test("reports JS heap only when browser exposes it", () => {
  assert.equal(readHeapSnapshot({ memory: { usedJSHeapSize: 10485760 } }), 10);
  assert.equal(readHeapSnapshot({}), null);
});

test("pins the 360M Q4F16 model and bounded generation", () => {
  assert.equal(NOVA_360M_MODEL, "HuggingFaceTB/SmolLM2-360M-Instruct");
  assert.equal(NOVA_360M_REVISION, "6849e9f43f1a64e4604f0ef9d23adc8af4b4508f");
  assert.equal(NOVA_360M_DTYPE, "q4f16");
  assert.equal(NOVA_360M_MODEL_SIZE_MB, 273);
  assert.equal(NOVA_360M_MAX_NEW_TOKENS, 80);
});
