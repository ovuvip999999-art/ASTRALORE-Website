import test from "node:test";
import assert from "node:assert/strict";
import { hasAstraModelProvider, runAstraModel, runAstraModelCall } from "./ai-model-router.mjs";

const messages = [{ role: "user", content: "Plan a simple app." }];

test("prefers a configured private OpenAI-compatible endpoint", async () => {
  let captured;
  const result = await runAstraModel({
    env: {
      ASTRA_LLM_API_URL: "https://models.example.test/v1/chat/completions",
      ASTRA_LLM_API_KEY: "server-secret",
      ASTRA_LLM_MODEL: "astra-coder"
    },
    input: { messages, max_tokens: 900, temperature: 0.2, stream: false },
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({
        model: "astra-coder-v1",
        choices: [{ message: { role: "assistant", content: '{"ok":true}' } }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  });
  assert.equal(captured.url, "https://models.example.test/v1/chat/completions");
  assert.equal(captured.options.headers.Authorization, "Bearer server-secret");
  assert.equal(captured.body.model, "astra-coder");
  assert.equal(captured.body.max_tokens, 900);
  assert.equal(result.response, '{"ok":true}');
  assert.equal(result.provider, "astra-private-endpoint");
});

test("uses Workers AI only when no private endpoint is configured", async () => {
  let model, request;
  const result = await runAstraModel({
    env: { AI: { run: async (id, body) => { model = id; request = body; return { response: "fallback" }; } } },
    input: { messages }
  });
  assert.equal(model, "@cf/google/gemma-4-26b-a4b-it");
  assert.deepEqual(request.messages, messages);
  assert.equal(result.response, "fallback");
});

test("fails closed when endpoint is configured without its secret", async () => {
  await assert.rejects(
    runAstraModel({ env: { ASTRA_LLM_API_URL: "https://models.example.test/v1/chat/completions" }, input: { messages } }),
    /ASTRA_LLM_API_KEY is required/
  );
});

test("rejects non-HTTPS endpoints", async () => {
  await assert.rejects(
    runAstraModel({ env: { ASTRA_LLM_API_URL: "http://models.example.test/v1/chat/completions", ASTRA_LLM_API_KEY: "x" }, input: { messages } }),
    /must use HTTPS/
  );
});

test("reports provider HTTP errors without exposing response bodies", async () => {
  await assert.rejects(
    runAstraModel({
      env: { ASTRA_LLM_API_URL: "https://models.example.test/v1/chat/completions", ASTRA_LLM_API_KEY: "x" },
      input: { messages },
      fetchImpl: async () => new Response("quota detail", { status: 429 })
    }),
    error => error.code === "ASTRA_MODEL_ENDPOINT_HTTP_429" && error.status === 429 && !error.message.includes("quota detail")
  );
});

test("reports whether any model provider is available", () => {
  assert.equal(hasAstraModelProvider({}), false);
  assert.equal(hasAstraModelProvider({ AI: { run() {} } }), true);
  assert.equal(hasAstraModelProvider({ ASTRA_LLM_API_URL: "https://models.example.test" }), true);
});


test("streams private endpoint responses without buffering", async () => {
  let sentBody;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hello"}}]}\\n\\n'));
      controller.close();
    }
  });
  const result = await runAstraModelCall({
    ASTRA_LLM_API_URL: "https://models.example.test/v1/chat/completions",
    ASTRA_LLM_API_KEY: "server-secret",
    ASTRA_LLM_MODEL: "astra-coder"
  }, "@cf/google/gemma-4-26b-a4b-it", {
    messages, stream: true, max_tokens: 64
  }, {
    fetchImpl: async (_url, options) => {
      sentBody = JSON.parse(options.body);
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
  });
  assert.equal(sentBody.stream, true);
  assert.equal(result instanceof ReadableStream, true);
  const text = await new Response(result).text();
  assert.match(text, /hello/);
});
