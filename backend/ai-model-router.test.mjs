import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { classifyAstraModelTask, getAstraModelProviderStatus, hasAstraModelProvider, probeAstraModelProviders, resetAstraProviderCircuits, runAstraModel, runAstraModelCall, selectAstraModelForTask, selectAstraNovaModelForTask } from "./ai-model-router.mjs";

const messages = [{ role: "user", content: "Fix this TypeScript function and add tests." }];
const response = (content = "Nova response") => new Response(JSON.stringify({
  model: "nova-test", choices: [{ message: { role: "assistant", content } }]
}), { status: 200, headers: { "Content-Type": "application/json" } });

beforeEach(() => resetAstraProviderCircuits());

test("Nova is the only inference provider and uses its configured model endpoint", async () => {
  let sent;
  const result = await runAstraModel({ env: {
    ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "secret", ASTRA_NOVA_MODEL: "qwen-coder"
  }, input: { messages, max_tokens: 900 }, fetchImpl: async (url, options) => {
    sent = { url, headers: options.headers, body: JSON.parse(options.body) }; return response();
  }});
  assert.equal(sent.url, "https://nova.example.test/v1/chat/completions");
  assert.equal(sent.headers.Authorization, "Bearer secret");
  assert.equal(sent.body.model, "qwen-coder");
  assert.equal(sent.body.max_tokens, 900);
  assert.equal(result.provider, "astra-nova-v2");
  assert.equal(result.response, "Nova response");
});

test("Nova preserves tools, JSON mode, metadata and model extensions", async () => {
  let body;
  await runAstraModel({ env: { ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "secret", ASTRA_NOVA_MODEL: "qwen-coder" },
    input: { messages, response_format: { type: "json_object" }, tools: [{ type: "function", function: { name: "test", parameters: { type: "object" } } }],
      tool_choice: "auto", metadata: { task: "coding" } },
    fetchImpl: async (_url, options) => { body = JSON.parse(options.body); return response(); }
  });
  assert.deepEqual(body.response_format, { type: "json_object" });
  assert.equal(body.tools[0].function.name, "test");
  assert.equal(body.tool_choice, "auto");
  assert.deepEqual(body.metadata, { task: "coding" });
});

test("Nova streaming passes through without buffering", async () => {
  const frame = 'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n';
  const result = await runAstraModel({ env: { ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "secret", ASTRA_NOVA_MODEL: "qwen-coder" }, input: { messages, stream: true },
    fetchImpl: async () => new Response(frame, { status: 200, headers: { "Content-Type": "text/event-stream" } })
  });
  assert.equal(await new Response(result).text(), frame);
});

test("Nova tool-call-only responses are valid", async () => {
  const result = await runAstraModel({ env: { ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "secret", ASTRA_NOVA_MODEL: "qwen-coder" }, input: { messages },
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: "1", type: "function", function: { name: "inspect", arguments: "{}" } }] } }] }), { status: 200 })
  });
  assert.equal(result.response, "");
  assert.equal(result.choices[0].message.tool_calls[0].function.name, "inspect");
});

test("Workers AI accepts structured response objects when assistant message content is present", async () => {
  const assistantText = JSON.stringify({ files: [{ path: "index.html", content: "<h1>Hello</h1>" }], deletions: [] });
  const result = await runAstraModel({
    env: { AI: { run: async () => ({
      response: { files: [{ path: "index.html", content: "<h1>Hello</h1>" }], deletions: [] },
      choices: [{ message: { role: "assistant", content: assistantText } }]
    }) } },
    input: { messages }
  });
  assert.equal(result.response, assistantText);
  assert.equal(result.provider, "cloudflare-workers-ai");
});

test("Workers AI serializes structured response objects when no text choice is supplied", async () => {
  const result = await runAstraModel({
    env: { AI: { run: async () => ({ response: { summary: "Ready", files: [] } }) } },
    input: { messages }
  });
  assert.equal(result.response, JSON.stringify({ summary: "Ready", files: [] }));
});

test("Nova fails closed when endpoint, credential or model is missing", async () => {
  await assert.rejects(runAstraModel({ env: {}, input: { messages } }), error => error.code === "ASTRA_NOVA_NOT_CONFIGURED");
  await assert.rejects(runAstraModel({ env: { ASTRA_NOVA_API_URL: "https://nova.example.test" }, input: { messages } }), error => error.code === "ASTRA_NOVA_CREDENTIAL_MISSING");
  await assert.rejects(runAstraModel({ env: { ASTRA_NOVA_API_URL: "https://nova.example.test", ASTRA_NOVA_API_KEY: "secret" }, input: { messages } }), error => error.code === "ASTRA_NOVA_MODEL_NOT_CONFIGURED");
});

test("legacy and Cloudflare provider selections are rejected rather than used as fallback", async () => {
  for (const provider of ["legacy", "cloudflare-workers-ai", "workers-ai"]) {
    await assert.rejects(runAstraModel({ env: { ASTRA_MODEL_PROVIDER: provider, AI: { run: async () => ({ response: "not allowed" }) } }, input: { messages } }),
      error => error.code === "ASTRA_NOVA_ONLY_PROVIDER_REQUIRED");
  }
  // Legacy provider-selection flags are ignored; fallback is enabled only by the
  // explicit, separately credentialed ASTRA_NOVA_FALLBACK_* configuration.
  const status = getAstraModelProviderStatus({
    ASTRA_NOVA_API_URL: "https://nova.example.test", ASTRA_NOVA_API_KEY: "secret",
    ASTRA_NOVA_MODEL: "qwen", ASTRA_MODEL_FALLBACK_PROVIDER: "cloudflare-workers-ai"
  });
  assert.equal(status.fallbackConfigured, false);
});

test("Nova task profiles select the correct model", () => {
  const env = { ASTRA_NOVA_MODEL: "general", ASTRA_NOVA_MODEL_FAST: "fast", ASTRA_NOVA_MODEL_REASONING: "reason",
    ASTRA_NOVA_MODEL_CODE: "coder", ASTRA_NOVA_MODEL_RESEARCH: "research" };
  assert.equal(selectAstraNovaModelForTask(env, { task: "coding" }), "coder");
  assert.equal(selectAstraNovaModelForTask(env, { task: "research" }), "research");
  assert.equal(selectAstraModelForTask(env, { task: "reasoning" }), "reason");
  assert.deepEqual(classifyAstraModelTask({ messages }), { task: "coding", complexity: "high" });
});

test("provider status never exposes Nova credentials or endpoint", () => {
  const status = getAstraModelProviderStatus({ ASTRA_NOVA_API_URL: "https://private.example.test",
    ASTRA_NOVA_API_KEY: "secret-value", ASTRA_NOVA_MODEL: "qwen-coder" });
  assert.equal(status.selectedProvider, "nova-v2");
  assert.equal(status.novaV2, "configured");
  assert.equal(JSON.stringify(status).includes("private.example.test"), false);
  assert.equal(JSON.stringify(status).includes("secret-value"), false);
});

test("provider availability requires a complete Nova configuration", () => {
  assert.equal(hasAstraModelProvider({}), false);
  assert.equal(hasAstraModelProvider({ ASTRA_NOVA_API_URL: "https://nova.example.test", ASTRA_NOVA_API_KEY: "secret", ASTRA_NOVA_MODEL: "qwen" }), true);
});

test("Nova reachability probe sends HEAD only and never prompts or credentials", async () => {
  let request;
  const result = await probeAstraModelProviders({ ASTRA_NOVA_API_URL: "https://nova.example.test" }, {
    fetchImpl: async (url, options) => { request = { url, options }; return new Response(null, { status: 405 }); }
  });
  assert.equal(request.options.method, "HEAD");
  assert.equal(result.novaV2.state, "reachable");
});

test("Nova model calls use the Nova endpoint even when old model identifiers are passed by callers", async () => {
  let body;
  await runAstraModelCall({ ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "secret", ASTRA_NOVA_MODEL: "qwen-coder" }, "@cf/legacy-placeholder", { messages },
    { fetchImpl: async (_url, options) => { body = JSON.parse(options.body); return response(); } });
  assert.equal(body.model, "qwen-coder");
  assert.equal(body.model.includes("@cf/"), false);
});


test("Workers AI does not mislabel generic model limits as shared account capacity", async () => {
  resetAstraProviderCircuits();
  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const env = {
      AI: { async run() {
        const error = new Error("Requested max_tokens exceeds this model's output limit.");
        error.status = 400;
        error.code = "invalid_request";
        throw error;
      } }
    };
    await assert.rejects(
      () => runAstraModel({ env, input: { messages } }),
      error => error.code === "NOVA_WORKERS_AI_INFERENCE_FAILED" && error.providerStatus === 400
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /primary_provider_failed/);
    assert.match(warnings[0], /fallbackConfigured/);
    assert.equal(warnings[0].includes("Requested max_tokens"), false);
  } finally {
    console.warn = originalWarn;
  }
});


test("Nova tries independent fallback providers in order until one succeeds", async () => {
  const originalWarn = console.warn;
  const originalError = console.error;
  console.warn = () => {};
  console.error = () => {};
  const calls = [];
  try {
    const env = {
      AI: { async run() { const error = new Error("shared capacity"); error.status = 429; throw error; } },
      ASTRA_NOVA_FALLBACK_1_API_URL: "https://fallback-one.example.test/v1/chat/completions",
      ASTRA_NOVA_FALLBACK_1_API_KEY: "secret-one",
      ASTRA_NOVA_FALLBACK_1_MODEL: "model-one",
      ASTRA_NOVA_FALLBACK_2_API_URL: "https://fallback-two.example.test/v1/chat/completions",
      ASTRA_NOVA_FALLBACK_2_API_KEY: "secret-two",
      ASTRA_NOVA_FALLBACK_2_MODEL: "model-two"
    };
    const result = await runAstraModel({ env, input: { messages }, fetchImpl: async (url, options) => {
      calls.push({ url, authorization: options.headers.Authorization });
      if (url.includes("fallback-one")) return new Response("unavailable", { status: 503 });
      return response("recovered through provider two");
    }});
    assert.deepEqual(calls, [
      { url: "https://fallback-one.example.test/v1/chat/completions", authorization: "Bearer secret-one" },
      { url: "https://fallback-two.example.test/v1/chat/completions", authorization: "Bearer secret-two" }
    ]);
    assert.equal(result.provider, "nova-fallback-2");
    assert.equal(result.fallbackFrom, "cloudflare-workers-ai");
    assert.equal(result.response, "recovered through provider two");
  } finally {
    console.warn = originalWarn;
    console.error = originalError;
  }
});

test("Nova rejects partially configured fallback slots before making provider requests", async () => {
  const env = {
    AI: { async run() { const error = new Error("shared capacity"); error.status = 429; throw error; } },
    ASTRA_NOVA_FALLBACK_1_API_URL: "https://fallback-one.example.test/v1/chat/completions",
    ASTRA_NOVA_FALLBACK_1_MODEL: "model-one"
  };
  await assert.rejects(
    () => runAstraModel({ env, input: { messages }, fetchImpl: async () => { throw new Error("must not call"); } }),
    error => error.code === "ASTRA_NOVA_FALLBACK_INCOMPLETE"
  );
});


test("TryFlama OpenAI-compatible endpoint works as Nova's configured fallback", async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  const calls = [];
  try {
    const env = {
      AI: { async run() { const error = new Error("primary provider unavailable"); error.status = 503; throw error; } },
      ASTRA_NOVA_FALLBACK_1_API_URL: "https://ai.tryflama.com/v1/chat/completions",
      ASTRA_NOVA_FALLBACK_1_API_KEY: "tf_sk_test_secret",
      ASTRA_NOVA_FALLBACK_1_MODEL: "deepseek-v4.1-flash-1017"
    };
    const result = await runAstraModel({
      env,
      input: { messages, stream: false },
      fetchImpl: async (url, options) => {
        calls.push({ url, authorization: options.headers.Authorization, body: JSON.parse(options.body) });
        return new Response(JSON.stringify({
          model: "deepseek-v4.1-flash-1017",
          choices: [{ message: { role: "assistant", content: "TryFlama fallback works." } }]
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://ai.tryflama.com/v1/chat/completions");
    assert.equal(calls[0].authorization, "Bearer tf_sk_test_secret");
    assert.equal(calls[0].body.model, "deepseek-v4.1-flash-1017");
    assert.equal(result.provider, "nova-fallback-1");
    assert.equal(result.fallbackFrom, "cloudflare-workers-ai");
    assert.equal(result.response, "TryFlama fallback works.");
  } finally {
    console.warn = originalWarn;
  }
});
