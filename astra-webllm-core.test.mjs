import test from "node:test";
import assert from "node:assert/strict";
import { chooseBrowserModel, buildBrowserChatMessages } from "./astra-webllm-core.mjs";

test("prefers a compact Qwen coder model over a smaller general chat model", () => {
  const model = chooseBrowserModel([
    { model_id: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC" },
    { model_id: "Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC" },
    { model_id: "Llama-3.2-1B-Instruct-q4f16_1-MLC" }
  ]);
  assert.equal(model, "Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC");
});

test("rejects model catalogs without a supported compact instruction model", () => {
  assert.throws(() => chooseBrowserModel([{ model_id: "Llama-3.1-8B-Instruct-q4f16_1-MLC" }]), /no supported compact instruction model/);
});

test("browser chat history stays bounded and preserves the newest user message", () => {
  const messages = buildBrowserChatMessages([
    { role: "user", content: "old".repeat(6000) },
    { role: "assistant", content: "older answer" },
    { role: "user", content: "recent question" }
  ], "new question");
  assert.equal(messages.at(-1).content, "new question");
  assert.ok(messages.length <= 4);
  assert.ok(messages.reduce((sum, item) => sum + item.content.length, 0) <= 18000);
});
