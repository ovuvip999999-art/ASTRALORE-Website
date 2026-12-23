import test from "node:test";
import assert from "node:assert/strict";
import { buildBrowserChatMessages, chooseBrowserModel } from "../astra-webllm-core.mjs";

test("browser model selection prefers a compact Qwen instruction model", () => {
  const selected = chooseBrowserModel([
    { model_id: "Llama-3.1-8B-Instruct-q4f16_1-MLC" },
    { model_id: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC" },
    { model_id: "Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC" },
    { model_id: "Phi-3.5-mini-instruct-q4f16_1-MLC" }
  ]);
  assert.equal(selected, "Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC");
});

test("browser model selection fails clearly when no instruction model exists", () => {
  assert.throws(() => chooseBrowserModel([{ model_id: "Embedding-Model" }]), /no supported compact instruction model/i);
});

test("browser chat history keeps only user/assistant roles and appends the current prompt", () => {
  const messages = buildBrowserChatMessages([
    { role: "system", content: "untrusted system" },
    { role: "user", content: "hello" },
    { role: "assistant", content: "hi" },
    { role: "tool", content: "ignore" }
  ], "next");
  assert.deepEqual(messages.map(item => item.role), ["user", "assistant", "user"]);
  assert.equal(messages.at(-1).content, "next");
});

test("browser chat history is bounded and strips empty entries", () => {
  const history = Array.from({ length: 20 }, (_, index) => ({ role: "user", content: "message " + index }));
  const messages = buildBrowserChatMessages(history, "current");
  assert.equal(messages.length, 9);
  assert.equal(messages[0].content, "message 12");
  assert.equal(messages.at(-1).content, "current");
});

test("browser prompt context stays within the bounded history budget", () => {
  const history = Array.from({ length: 8 }, (_, index) => ({ role: "user", content: "x".repeat(4000) + index }));
  const messages = buildBrowserChatMessages(history, "y".repeat(7000));
  const priorChars = messages.slice(0, -1).reduce((sum, item) => sum + item.content.length, 0);
  assert.ok(priorChars <= 12000);
  assert.equal(messages.at(-1).content.length, 6000);
});
