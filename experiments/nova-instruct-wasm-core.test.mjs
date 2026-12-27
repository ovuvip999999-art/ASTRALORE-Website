import test from "node:test";
import assert from "node:assert/strict";
import {
  extractInstructionResponse,
  normalizeInstructionPrompt,
  NOVA_INSTRUCT_WASM_DTYPE,
  NOVA_INSTRUCT_WASM_MAX_NEW_TOKENS,
  NOVA_INSTRUCT_WASM_MODEL,
  NOVA_INSTRUCT_WASM_MODEL_SIZE_MB,
  NOVA_INSTRUCT_WASM_REVISION
} from "./nova-instruct-wasm-core.mjs";

test("instruction prompt is required and bounded", () => {
  assert.throws(() => normalizeInstructionPrompt("  "), /Enter an instruction/);
  assert.equal(normalizeInstructionPrompt("x".repeat(500)).length, 400);
  assert.equal(normalizeInstructionPrompt("  Explain gravity.  "), "Explain gravity.");
});

test("extracts the final assistant message from chat-style output", () => {
  assert.equal(extractInstructionResponse([{ generated_text: [
    { role: "user", content: "Explain gravity." },
    { role: "assistant", content: "Gravity attracts objects with mass." }
  ] }]), "Gravity attracts objects with mass.");
});

test("extracts string output when the pipeline returns text", () => {
  assert.equal(extractInstructionResponse([{ generated_text: "A concise answer." }]), "A concise answer.");
});

test("rejects empty or malformed model output", () => {
  assert.throws(() => extractInstructionResponse([]), /no assistant response/);
  assert.throws(() => extractInstructionResponse([{ generated_text: [] }]), /no assistant response/);
});

test("benchmark pins a small instruction model, revision and bounded output", () => {
  assert.equal(NOVA_INSTRUCT_WASM_MODEL, "HuggingFaceTB/SmolLM2-135M-Instruct");
  assert.equal(NOVA_INSTRUCT_WASM_REVISION, "a91318be21aeaf0879874faa161dcb40c68847e9");
  assert.equal(NOVA_INSTRUCT_WASM_DTYPE, "q8");
  assert.equal(NOVA_INSTRUCT_WASM_MODEL_SIZE_MB, 137);
  assert.equal(NOVA_INSTRUCT_WASM_MAX_NEW_TOKENS, 64);
});
