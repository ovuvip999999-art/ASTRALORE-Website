import test from "node:test";
import assert from "node:assert/strict";
import { assessBrowserDevice, chooseBrowserModel, buildBrowserChatMessages, PINNED_BROWSER_MODEL_ID } from "../astra-webllm-core.mjs";

test("selects only the pinned low-resource model regardless of catalog ordering", () => {
  const model = chooseBrowserModel([
    { model_id: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC" },
    { model_id: PINNED_BROWSER_MODEL_ID },
    { model_id: "Llama-3.2-1B-Instruct-q4f16_1-MLC" }
  ]);
  assert.equal(model, PINNED_BROWSER_MODEL_ID);
});

test("refuses to load any alternative if the pinned model is missing", () => {
  assert.throws(
    () => chooseBrowserModel([{ model_id: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC" }]),
    /pinned low-resource browser model/
  );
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
