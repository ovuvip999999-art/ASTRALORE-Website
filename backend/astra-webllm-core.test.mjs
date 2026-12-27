import test from "node:test";
import assert from "node:assert/strict";
import { assessBrowserDevice, chooseBrowserModel, buildBrowserChatMessages } from "../astra-webllm-core.mjs";

test("selects the smallest supported quantized instruction model before coder preference", () => {
  const model = chooseBrowserModel([
    { model_id: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC" },
    { model_id: "Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC" },
    { model_id: "Llama-3.2-1B-Instruct-q4f16_1-MLC" },
    { model_id: "Llama-3.1-8B-Instruct-q4f16_1-MLC" }
  ]);
  assert.equal(model, "Qwen2.5-0.5B-Instruct-q4f16_1-MLC");
});

test("rejects model catalogs without a supported model at or below 1.5B", () => {
  assert.throws(() => chooseBrowserModel([{ model_id: "Llama-3.1-8B-Instruct-q4f16_1-MLC" }]), /at or below 1.5B/);
});

test("device gate rejects unknown or insufficient memory and CPU", () => {
  assert.match(assessBrowserDevice({ hardwareConcurrency: 8, maxBufferSize: 300000000, maxStorageBufferBindingSize: 200000000 }), /at least 8 GB/);
  assert.match(assessBrowserDevice({ deviceMemory: 4, hardwareConcurrency: 8, maxBufferSize: 300000000, maxStorageBufferBindingSize: 200000000 }), /at least 8 GB/);
  assert.match(assessBrowserDevice({ deviceMemory: 8, hardwareConcurrency: 4, maxBufferSize: 300000000, maxStorageBufferBindingSize: 200000000 }), /6 logical CPU/);
});

test("device gate accepts only devices meeting all reported minimums", () => {
  assert.equal(assessBrowserDevice({ deviceMemory: 8, hardwareConcurrency: 8, maxBufferSize: 300000000, maxStorageBufferBindingSize: 200000000 }), null);
  assert.match(assessBrowserDevice({ deviceMemory: 8, hardwareConcurrency: 8, maxBufferSize: 1000, maxStorageBufferBindingSize: 200000000 }), /GPU does not report/);
});

test("browser chat history stays bounded and preserves the newest user message", () => {
  const messages = buildBrowserChatMessages([
    { role: "user", content: "old".repeat(6000) },
    { role: "assistant", content: "older answer" },
    { role: "user", content: "recent question" }
  ], "new question");
  assert.equal(messages.at(-1).content, "new question");
  assert.ok(messages.length <= 4);
  assert.ok(messages.reduce((sum, item) => sum + item.content.length, 0) <= 9000);
});
