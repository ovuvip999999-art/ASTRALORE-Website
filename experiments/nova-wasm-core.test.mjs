import test from "node:test";
import assert from "node:assert/strict";
import {
  assessWasmDevice,
  extractGeneratedText,
  normalizeWasmPrompt,
  NOVA_WASM_MAX_NEW_TOKENS,
  NOVA_WASM_TEST_MODEL,
  NOVA_WASM_TEST_MODEL_REVISION
} from "./nova-wasm-core.mjs";

const capable = {
  secureContext: true,
  webAssemblyAvailable: true,
  deviceMemory: 16,
  hardwareConcurrency: 8
};

test("WASM device gate accepts a secure, sufficiently capable CPU device", () => {
  assert.equal(assessWasmDevice(capable), null);
});

test("WASM device gate rejects insecure contexts and missing WebAssembly", () => {
  assert.match(assessWasmDevice({ ...capable, secureContext: false }), /secure context/);
  assert.match(assessWasmDevice({ ...capable, webAssemblyAvailable: false }), /WebAssembly is unavailable/);
});

test("WASM device gate rejects unknown or low memory and CPU reports conservatively", () => {
  assert.match(assessWasmDevice({ ...capable, deviceMemory: undefined }), /at least 4 GB/);
  assert.match(assessWasmDevice({ ...capable, deviceMemory: 2 }), /at least 4 GB/);
  assert.match(assessWasmDevice({ ...capable, hardwareConcurrency: 2 }), /4 logical CPU/);
});

test("WASM prompt is required and bounded", () => {
  assert.throws(() => normalizeWasmPrompt("   "), /Enter a short story prompt/);
  assert.equal(normalizeWasmPrompt("x".repeat(500)).length, 400);
});

test("generated output is validated and strips the supplied prompt", () => {
  assert.equal(extractGeneratedText([{ generated_text: "Hello world. More text." }], "Hello world."), "More text.");
  assert.equal(extractGeneratedText([{ generated_text: "Only prompt" }], "Only prompt"), "Only prompt");
  assert.throws(() => extractGeneratedText([], "prompt"), /no generated text/);
});

test("proof of concept uses the pinned small test model and bounded generation", () => {
  assert.equal(NOVA_WASM_TEST_MODEL, "onnx-community/TinyStories-33M-ONNX");
  assert.equal(NOVA_WASM_TEST_MODEL_REVISION, "a32f19d");
  assert.equal(NOVA_WASM_MAX_NEW_TOKENS, 48);
});
