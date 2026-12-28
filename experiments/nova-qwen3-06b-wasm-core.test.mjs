import test from "node:test";
import assert from "node:assert/strict";
import {
  extractQwen3Response,
  normalizeQwen3Prompt,
  normalizeQwen3TokenLimit,
  NOVA_QWEN3_DEFAULT_NEW_TOKENS,
  readQwen3HeapSnapshot,
  NOVA_QWEN3_DTYPE,
  NOVA_QWEN3_MAX_NEW_TOKENS,
  NOVA_QWEN3_MODEL,
  NOVA_QWEN3_MODEL_SIZE_MB,
  NOVA_QWEN3_REVISION
} from "./nova-qwen3-06b-wasm-core.mjs";

test("Qwen3 prompt is required and bounded", () => {
  assert.throws(() => normalizeQwen3Prompt("  "), /Enter an instruction/);
  assert.equal(normalizeQwen3Prompt("x".repeat(700)).length, 500);
  assert.equal(normalizeQwen3Prompt("  Explain gravity.  "), "Explain gravity.");
});

test("extracts final assistant message from chat-style output", () => {
  assert.equal(extractQwen3Response([{ generated_text: [
    { role: "user", content: "Explain gravity." },
    { role: "assistant", content: "Gravity attracts objects with mass." }
  ] }]), "Gravity attracts objects with mass.");
});

test("extracts text output and rejects empty output", () => {
  assert.equal(extractQwen3Response([{ generated_text: "A concise answer." }]), "A concise answer.");
  assert.throws(() => extractQwen3Response([]), /no assistant response/);
});

test("defaults to 64 tokens and bounds requested generation limits", () => {
  assert.equal(NOVA_QWEN3_DEFAULT_NEW_TOKENS, 64);
  assert.equal(normalizeQwen3TokenLimit(undefined), 64);
  assert.equal(normalizeQwen3TokenLimit(32), 32);
  assert.equal(normalizeQwen3TokenLimit(64), 64);
  assert.equal(normalizeQwen3TokenLimit(120), 96);
  assert.equal(normalizeQwen3TokenLimit(0), 1);
});

test("reports JS heap only when browser exposes it", () => {
  assert.equal(readQwen3HeapSnapshot({ memory: { usedJSHeapSize: 10485760 } }), 10);
  assert.equal(readQwen3HeapSnapshot({}), null);
});

test("pins Qwen3 0.6B ONNX Q4F16 model and bounded generation", () => {
  assert.equal(NOVA_QWEN3_MODEL, "onnx-community/Qwen3-0.6B-ONNX");
  assert.equal(NOVA_QWEN3_REVISION, "79346d370dfae34801d26993fda9ae2372900fd0");
  assert.equal(NOVA_QWEN3_DTYPE, "q4f16");
  assert.equal(NOVA_QWEN3_MODEL_SIZE_MB, 570);
  assert.equal(NOVA_QWEN3_MAX_NEW_TOKENS, 96);
});
