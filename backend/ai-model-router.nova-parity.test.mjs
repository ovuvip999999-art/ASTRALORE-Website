import test from "node:test";
import assert from "node:assert/strict";
import { runAstraModel, resetAstraProviderCircuits } from "./ai-model-router.mjs";

const endpointEnv = {
  ASTRA_MODEL_PROVIDER: "nova-v2",
  ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
  ASTRA_NOVA_API_KEY: "test-secret",
  ASTRA_NOVA_MODEL: "qwen3-test"
};

test("Nova V2 preserves ASTRA tool, JSON, and provider extension fields", async () => {
  resetAstraProviderCircuits();
  let request;
  const tool = {
    type: "function",
    function: {
      name: "search_web",
      description: "Search public web sources",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] }
    }
  };
  const input = {
    messages: [{ role: "user", content: "Find current information." }],
    tools: [tool],
    tool_choice: "auto",
    parallel_tool_calls: true,
    response_format: { type: "json_object" },
    metadata: { astra_request_class: "research" },
    stream: false
  };
  const result = await runAstraModel({
    env: endpointEnv,
    input,
    fetchImpl: async (_url, options) => {
      request = JSON.parse(options.body);
      return new Response(JSON.stringify({
        model: "qwen3-test",
        choices: [{ index: 0, message: { role: "assistant", content: "{\"sources\":[]}", tool_calls: [] }, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 }
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  });
  assert.deepEqual(request.tools, [tool]);
  assert.equal(request.tool_choice, "auto");
  assert.equal(request.parallel_tool_calls, true);
  assert.deepEqual(request.response_format, { type: "json_object" });
  assert.deepEqual(request.metadata, { astra_request_class: "research" });
  assert.equal(result.response, "{\"sources\":[]}");
  assert.equal(result.choices[0].finish_reason, "stop");
  assert.deepEqual(result.usage, { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 });
});

test("Nova V2 accepts a tool-call-only assistant response without inventing text", async () => {
  resetAstraProviderCircuits();
  const toolCall = {
    id: "call_search_1",
    type: "function",
    function: { name: "search_web", arguments: "{\"query\":\"ASTRA test\"}" }
  };
  const result = await runAstraModel({
    env: endpointEnv,
    input: {
      messages: [{ role: "user", content: "Search for ASTRA test." }],
      tools: [{ type: "function", function: { name: "search_web", parameters: { type: "object" } } }],
      tool_choice: "auto"
    },
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", tool_calls: [toolCall] }, finish_reason: "tool_calls" }]
    }), { status: 200, headers: { "Content-Type": "application/json" } })
  });
  assert.equal(result.response, "");
  assert.deepEqual(result.choices[0].message.tool_calls, [toolCall]);
  assert.equal(result.choices[0].finish_reason, "tool_calls");
});

test("Nova V2 never leaks its API key or provider response body in normalized failures", async () => {
  resetAstraProviderCircuits();
  await assert.rejects(
    runAstraModel({
      env: endpointEnv,
      input: { messages: [{ role: "user", content: "hello" }] },
      fetchImpl: async () => new Response("private upstream detail and test-secret", { status: 503 })
    }),
    error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED" &&
      !error.message.includes("private upstream detail") &&
      !error.message.includes("test-secret")
  );
});
