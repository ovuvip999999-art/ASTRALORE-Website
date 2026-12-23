import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { classifyAstraModelTask, getAstraModelProviderStatus, hasAstraModelProvider, probeAstraModelProviders, resetAstraProviderCircuits, runAstraModel, runAstraModelCall, selectAstraModelForTask, selectAstraNovaModelForTask } from "./ai-model-router.mjs";

const messages = [{ role: "user", content: "Plan a simple app." }];

beforeEach(() => resetAstraProviderCircuits());
const jsonReply = content => new Response(JSON.stringify({
  model: "test-model",
  choices: [{ message: { role: "assistant", content } }]
}), { status: 200, headers: { "Content-Type": "application/json" } });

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
      return jsonReply('{"ok":true}');
    }
  });
  assert.equal(captured.url, "https://models.example.test/v1/chat/completions");
  assert.equal(captured.options.headers.Authorization, "Bearer server-secret");
  assert.equal(captured.body.model, "astra-coder");
  assert.equal(captured.body.max_tokens, 900);
  assert.equal(result.response, '{"ok":true}');
  assert.equal(result.provider, "astra-primary-private");
});

test("fails over from the primary private endpoint to a separately configured private endpoint", async () => {
  const calls = [];
  const result = await runAstraModel({
    env: {
      ASTRA_LLM_API_URL: "https://primary.example.test/v1/chat/completions",
      ASTRA_LLM_API_KEY: "primary-secret",
      ASTRA_LLM_FALLBACK_API_URL: "https://secondary.example.test/v1/chat/completions",
      ASTRA_LLM_FALLBACK_API_KEY: "secondary-secret",
      ASTRA_LLM_FALLBACK_MODEL: "secondary-model"
    },
    input: { messages },
    fetchImpl: async (url, options) => {
      calls.push({ url, authorization: options.headers.Authorization, model: JSON.parse(options.body).model });
      if (url.includes("primary")) return new Response("unavailable", { status: 503 });
      return jsonReply("secondary response");
    }
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].authorization, "Bearer primary-secret");
  assert.equal(calls[1].authorization, "Bearer secondary-secret");
  assert.equal(calls[1].model, "secondary-model");
  assert.equal(result.response, "secondary response");
  assert.equal(result.provider, "astra-secondary-private");
});

test("does not silently fall back to Workers AI when a private endpoint fails", async () => {
  let workersCalled = false;
  await assert.rejects(runAstraModel({
    env: {
      ASTRA_LLM_API_URL: "https://primary.example.test/v1/chat/completions",
      ASTRA_LLM_API_KEY: "private-secret",
      AI: { run: async () => { workersCalled = true; return { response: "cloud" }; } }
    },
    input: { messages },
    fetchImpl: async () => new Response("unavailable", { status: 429 })
  }), error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED");
  assert.equal(workersCalled, false);
});

test("uses Workers AI as a fallback only when explicitly enabled alongside private providers", async () => {
  let workersCalled = false;
  const result = await runAstraModel({
    env: {
      ASTRA_LLM_API_URL: "https://primary.example.test/v1/chat/completions",
      ASTRA_LLM_API_KEY: "private-secret",
      ASTRA_ALLOW_WORKERS_AI_FALLBACK: "true",
      AI: { run: async () => { workersCalled = true; return { response: "cloud fallback" }; } }
    },
    input: { messages },
    fetchImpl: async () => new Response("unavailable", { status: 503 })
  });
  assert.equal(workersCalled, true);
  assert.equal(result.response, "cloud fallback");
  assert.equal(result.provider, "cloudflare-workers-ai");
});

test("includes safe provider code and status in aggregate failure diagnostics", async () => {
  await assert.rejects(
    runAstraModel({
      env: { AI: { run: async () => { const error = new Error("sensitive provider response body"); error.code = 4006; error.status = 429; throw error; } } },
      input: { messages }
    }),
    error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED" &&
      error.message.includes("cloudflare-workers-ai code=4006 status=429") &&
      !error.message.includes("sensitive provider response body")
  );
});

test("classifies Workers AI capacity errors and records the selected model without provider payloads", async () => {
  await assert.rejects(
    runAstraModel({
      env: { AI: { run: async () => { throw new Error("3040: Capacity temporarily exceeded, please try again."); } } },
      input: { messages }
    }),
    error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED" &&
      error.message.includes("code=WORKERS_AI_OUT_OF_CAPACITY status=429") &&
      error.message.includes("model=@cf/google/gemma-4-26b-a4b-it") &&
      error.message.includes("reason=out_of_capacity") &&
      error.message.includes("internalCode=3040") &&
      !error.message.includes("Capacity temporarily exceeded")
  );
});

test("classifies Workers AI daily free allocation errors", async () => {
  await assert.rejects(
    runAstraModel({
      env: { AI: { run: async () => { throw new Error("You have used up your daily free allocation of 10,000 neurons."); } } },
      input: { messages }
    }),
    error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED" &&
      error.message.includes("code=WORKERS_AI_DAILY_FREE_ALLOCATION_EXHAUSTED status=429") &&
      error.message.includes("reason=daily_free_allocation_exhausted")
  );
});

test("does not invent an HTTP status for an unknown Workers AI error", async () => {
  await assert.rejects(
    runAstraModel({
      env: { AI: { run: async () => { throw new Error("private upstream diagnostic"); } } },
      input: { messages }
    }),
    error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED" &&
      error.message.includes("code=WORKERS_AI_PROVIDER_ERROR status=unknown") &&
      !error.message.includes("private upstream diagnostic")
  );
});

test("uses Workers AI in legacy development mode when no private endpoint is configured", async () => {
  let model, request;
  const result = await runAstraModel({
    env: { AI: { run: async (id, body) => { model = id; request = body; return { response: "fallback" }; } } },
    input: { messages }
  });
  assert.equal(model, "@cf/google/gemma-4-26b-a4b-it");
  assert.deepEqual(request.messages, messages);
  assert.equal(result.response, "fallback");
  assert.equal(result.provider, "cloudflare-workers-ai");
});

test("fails closed when a configured endpoint has no secret", async () => {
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

test("aggregates provider HTTP errors without exposing response bodies", async () => {
  await assert.rejects(
    runAstraModel({
      env: { ASTRA_LLM_API_URL: "https://models.example.test/v1/chat/completions", ASTRA_LLM_API_KEY: "x" },
      input: { messages },
      fetchImpl: async () => new Response("sensitive quota detail", { status: 429 })
    }),
    error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED" &&
      error.providerErrors[0].code === "ASTRA_MODEL_ENDPOINT_HTTP_429" &&
      !error.message.includes("sensitive quota detail")
  );
});

test("reports whether any model provider is available", () => {
  assert.equal(hasAstraModelProvider({}), false);
  assert.equal(hasAstraModelProvider({ AI: { run() {} } }), true);
  assert.equal(hasAstraModelProvider({ ASTRA_LLM_API_URL: "https://models.example.test" }), true);
  assert.equal(hasAstraModelProvider({ ASTRA_LLM_FALLBACK_API_URL: "https://backup.example.test" }), true);
});

test("exposes provider status without exposing endpoint credentials", () => {
  const status = getAstraModelProviderStatus({
    ASTRA_LLM_API_URL: "https://secret-host.example.test",
    ASTRA_LLM_API_KEY: "never-expose-this",
    ASTRA_LLM_FALLBACK_API_URL: "https://backup.example.test",
    ASTRA_LLM_FALLBACK_API_KEY: "also-secret",
    ASTRA_ALLOW_WORKERS_AI_FALLBACK: true,
    AI: { run() {} }
  });
  assert.deepEqual(status, {
    primary: "configured",
    primaryCircuit: { state: "closed", cooldownSeconds: 0 },
    secondary: "configured",
    secondaryCircuit: { state: "closed", cooldownSeconds: 0 },
    workersAi: "configured",
    novaV2: "not-configured",
    novaV2Circuit: { state: "closed", cooldownSeconds: 0 },
    selectedProvider: "legacy",
    fallbackProvider: null,
    workersAiFallbackEnabled: true,
    modelRouting: {
      fastConfigured: false, reasoningConfigured: false, codingConfigured: false, researchConfigured: false,
      novaFastConfigured: false, novaReasoningConfigured: false, novaCodingConfigured: false, novaResearchConfigured: false
    },
    providerMode: "private-first"
  });
  assert.equal(JSON.stringify(status).includes("never-expose-this"), false);
  assert.equal(JSON.stringify(status).includes("secret-host"), false);
});

test("streams private endpoint responses without buffering", async () => {
  let sentBody;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hello"}}]}\n\n'));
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

test("streaming request timeout ends when response headers arrive, not when generation finishes", async () => {
  let capturedSignal;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"still streaming"}}]}\n\n'));
      controller.close();
    }
  });
  const result = await runAstraModelCall({
    ASTRA_LLM_API_URL: "https://models.example.test/v1/chat/completions",
    ASTRA_LLM_API_KEY: "server-secret"
  }, "@cf/google/gemma-4-26b-a4b-it", {
    messages, stream: true, max_tokens: 64
  }, {
    timeoutMs: 5,
    fetchImpl: async (_url, options) => {
      capturedSignal = options.signal;
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
  });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(capturedSignal.aborted, false);
  assert.match(await new Response(result).text(), /still streaming/);
});

test("private endpoint connection timeout still aborts a request that never returns headers", async () => {
  await assert.rejects(runAstraModelCall({
    ASTRA_LLM_API_URL: "https://models.example.test/v1/chat/completions",
    ASTRA_LLM_API_KEY: "server-secret"
  }, "@cf/google/gemma-4-26b-a4b-it", { messages, stream: true }, {
    timeoutMs: 5,
    fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    })
  }), error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED");
});

test("fails over to the secondary endpoint when the primary cannot start a stream", async () => {
  const calls = [];
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"backup"}}]}\\n\\n'));
      controller.close();
    }
  });
  const result = await runAstraModel({
    env: {
      ASTRA_LLM_API_URL: "https://primary.example.test/v1/chat/completions",
      ASTRA_LLM_API_KEY: "primary-secret",
      ASTRA_LLM_FALLBACK_API_URL: "https://secondary.example.test/v1/chat/completions",
      ASTRA_LLM_FALLBACK_API_KEY: "secondary-secret"
    },
    input: { messages, stream: true },
    fetchImpl: async url => {
      calls.push(url);
      if (url.includes("primary")) return new Response("unavailable", { status: 503 });
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
  });
  assert.equal(calls.length, 2);
  assert.equal(result instanceof ReadableStream, true);
  assert.match(await new Response(result).text(), /backup/);
});

test("preserves Workers AI streaming response bodies in legacy development mode", async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("worker-stream"));
      controller.close();
    }
  });
  const result = await runAstraModel({
    env: { AI: { run: async () => stream } },
    input: { messages, stream: true }
  });
  assert.equal(result, stream);
  assert.equal(await new Response(result).text(), "worker-stream");
});


test("opens a provider circuit after repeated transient failures and skips it during cooldown", async () => {
  resetAstraProviderCircuits();
  let calls = 0;
  const env = {
    ASTRA_LLM_API_URL: "https://primary.example.test/v1/chat/completions",
    ASTRA_LLM_API_KEY: "private-secret"
  };
  const fetchImpl = async () => {
    calls += 1;
    return new Response("temporarily unavailable", { status: 503 });
  };
  await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }),
    error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED");
  await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }),
    error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED");
  assert.equal(calls, 2);
  await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }),
    error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED" &&
      error.providerErrors[0].code === "ASTRA_PROVIDER_CIRCUIT_OPEN");
  assert.equal(calls, 2);
  resetAstraProviderCircuits();
});

test("does not open a provider circuit for authentication errors", async () => {
  resetAstraProviderCircuits();
  let calls = 0;
  const env = {
    ASTRA_LLM_API_URL: "https://primary.example.test/v1/chat/completions",
    ASTRA_LLM_API_KEY: "private-secret"
  };
  const fetchImpl = async () => {
    calls += 1;
    return new Response("unauthorized", { status: 401 });
  };
  for (let i = 0; i < 3; i++) {
    await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }));
  }
  assert.equal(calls, 3);
  resetAstraProviderCircuits();
});


test("reports an open provider circuit without leaking endpoint configuration", async () => {
  resetAstraProviderCircuits();
  const env = {
    ASTRA_LLM_API_URL: "https://private-host.example.test/v1/chat/completions",
    ASTRA_LLM_API_KEY: "never-return-this"
  };
  const fetchImpl = async () => new Response("offline", { status: 503 });
  for (let i = 0; i < 2; i++) {
    await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }));
  }
  const status = getAstraModelProviderStatus(env);
  assert.equal(status.primaryCircuit.state, "open");
  assert.ok(status.primaryCircuit.cooldownSeconds > 0);
  assert.equal(JSON.stringify(status).includes("private-host"), false);
  assert.equal(JSON.stringify(status).includes("never-return-this"), false);
  resetAstraProviderCircuits();
});


test("classifies task complexity without another model call", () => {
  assert.deepEqual(classifyAstraModelTask({ messages: [{ role: "user", content: "Hi" }] }), { task: "fast", complexity: "low" });
  assert.deepEqual(classifyAstraModelTask({ messages: [{ role: "user", content: "Debug this JavaScript function" }] }), { task: "coding", complexity: "high" });
  assert.deepEqual(classifyAstraModelTask({ messages: [{ role: "user", content: "Research latest sources about battery technology" }] }), { task: "research", complexity: "high" });
});

test("uses an explicitly configured specialist model and otherwise preserves the existing model", () => {
  assert.equal(selectAstraModelForTask({ ASTRA_LLM_MODEL_FAST: "fast-model" }, { task: "fast" }, "default"), "fast-model");
  assert.equal(selectAstraModelForTask({}, { task: "fast" }, "default"), "default");
});

test("probes configured endpoints without sending prompts or credentials", async () => {
  const calls = [];
  const status = await probeAstraModelProviders({
    ASTRA_LLM_API_URL: "https://primary.example.test/v1/chat/completions",
    AI: { run() {} }
  }, { fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(null, { status: 405 });
  }});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.method, "HEAD");
  assert.equal(status.primary.state, "reachable");
  assert.equal(status.secondary.state, "not-configured");
  assert.equal(status.workersAi.state, "configured-not-probed");
});


test("routes a task to its explicitly configured specialist model", async () => {
  let usedModel;
  await runAstraModel({
    env: { ASTRA_LLM_MODEL_CODE: "specialist-coder", AI: { run: async (id) => { usedModel = id; return { response: "ok" }; } } },
    input: { messages: [{ role: "user", content: "Debug this JavaScript function" }] }
  });
  assert.equal(usedModel, "specialist-coder");
});


test("increases transient provider cooldown with bounded exponential backoff", async () => {
  const env = {
    ASTRA_LLM_API_URL: "https://primary.example.test/v1/chat/completions",
    ASTRA_LLM_API_KEY: "private-secret"
  };
  const fetchImpl = async () => new Response("temporarily unavailable", { status: 503 });
  const originalNow = Date.now;
  const start = originalNow();
  try {
    await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }));
    await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }));
    Date.now = () => start + 31_000;
    await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }));
    const status = getAstraModelProviderStatus(env, start + 31_000);
    assert.equal(status.primaryCircuit.state, "open");
    assert.ok(status.primaryCircuit.cooldownSeconds >= 59);
  } finally {
    Date.now = originalNow;
  }
});

test("honors a bounded Retry-After response header for provider throttling", async () => {
  const env = {
    ASTRA_LLM_API_URL: "https://primary.example.test/v1/chat/completions",
    ASTRA_LLM_API_KEY: "private-secret"
  };
  const fetchImpl = async () => new Response("rate limited", { status: 429, headers: { "Retry-After": "90" } });
  await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }));
  await assert.rejects(runAstraModel({ env, input: { messages }, fetchImpl }));
  const status = getAstraModelProviderStatus(env);
  assert.ok(status.primaryCircuit.cooldownSeconds >= 89);
});


test("explicit Nova V2 selection preserves the full ASTRA request contract", async () => {
  let captured;
  const result = await runAstraModel({
    env: {
      ASTRA_MODEL_PROVIDER: "nova-v2",
      ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "nova-secret",
      ASTRA_NOVA_MODEL: "qwen3-candidate",
    },
    input: {
      messages,
      max_tokens: 4096,
      temperature: 0.2,
      stream: false,
      response_format: { type: "json_object" },
      tools: [{ type: "function", function: { name: "lookup", parameters: { type: "object" } } }],
      tool_choice: "auto",
      chat_template_kwargs: { enable_thinking: false },
      metadata: { astraTask: "coding" }
    },
    fetchImpl: async (url, options) => {
      captured = { url, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({
        model: "qwen3-candidate",
        choices: [{ message: { role: "assistant", content: "Nova response" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 4 }
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  });
  assert.equal(captured.url, "https://nova.example.test/v1/chat/completions");
  assert.equal(captured.body.model, "qwen3-candidate");
  assert.deepEqual(captured.body.response_format, { type: "json_object" });
  assert.deepEqual(captured.body.tools, [{ type: "function", function: { name: "lookup", parameters: { type: "object" } } }]);
  assert.equal(captured.body.tool_choice, "auto");
  assert.deepEqual(captured.body.chat_template_kwargs, { enable_thinking: false });
  assert.deepEqual(captured.body.metadata, { astraTask: "coding" });
  assert.equal(result.response, "Nova response");
  assert.equal(result.provider, "astra-nova-v2");
  assert.deepEqual(result.usage, { prompt_tokens: 12, completion_tokens: 4 });
});

test("Nova V2 can return structured tool calls without text content", async () => {
  const result = await runAstraModel({
    env: {
      ASTRA_MODEL_PROVIDER: "nova-v2",
      ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "nova-secret",
      ASTRA_NOVA_MODEL: "qwen3-candidate"
    },
    input: { messages, stream: false },
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "lookup", arguments: "{}" } }] } }]
    }), { status: 200, headers: { "Content-Type": "application/json" } })
  });
  assert.equal(result.response, "");
  assert.equal(result.choices[0].message.tool_calls[0].function.name, "lookup");
});

test("explicit Workers AI selection remains Model 1 even when Nova is configured", async () => {
  let workersCalls = 0, novaCalls = 0;
  const result = await runAstraModel({
    env: {
      ASTRA_MODEL_PROVIDER: "cloudflare-workers-ai",
      ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "nova-secret",
      ASTRA_NOVA_MODEL: "qwen3-candidate",
      AI: { run: async () => { workersCalls += 1; return { response: "Workers AI response" }; } }
    },
    input: { messages },
    fetchImpl: async () => { novaCalls += 1; return jsonReply("unexpected Nova call"); }
  });
  assert.equal(result.response, "Workers AI response");
  assert.equal(result.provider, "cloudflare-workers-ai");
  assert.equal(workersCalls, 1);
  assert.equal(novaCalls, 0);
});

test("Nova V2 fails closed when no explicit model ID is configured", async () => {
  let fetchCalls = 0;
  await assert.rejects(runAstraModel({
    env: {
      ASTRA_MODEL_PROVIDER: "nova-v2",
      ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "nova-secret"
    },
    input: { messages },
    fetchImpl: async () => { fetchCalls += 1; return jsonReply("must not run"); }
  }), error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED" &&
    error.providerErrors[0].code === "ASTRA_NOVA_MODEL_NOT_CONFIGURED");
  assert.equal(fetchCalls, 0);
});

test("Nova V2 does not silently fall back to Workers AI", async () => {
  let workersCalls = 0;
  await assert.rejects(runAstraModel({
    env: {
      ASTRA_MODEL_PROVIDER: "nova-v2",
      ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "nova-secret",
      ASTRA_NOVA_MODEL: "qwen3-candidate",
      AI: { run: async () => { workersCalls += 1; return { response: "must not run" }; } }
    },
    input: { messages },
    fetchImpl: async () => new Response("unavailable", { status: 503 })
  }), error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED");
  assert.equal(workersCalls, 0);
});

test("Nova V2 falls back to Workers AI only when explicitly configured and before streaming starts", async () => {
  let workersCalls = 0;
  const result = await runAstraModel({
    env: {
      ASTRA_MODEL_PROVIDER: "nova-v2",
      ASTRA_MODEL_FALLBACK_PROVIDER: "cloudflare-workers-ai",
      ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "nova-secret",
      ASTRA_NOVA_MODEL: "qwen3-candidate",
      AI: { run: async () => { workersCalls += 1; return { response: "explicit fallback" }; } }
    },
    input: { messages },
    fetchImpl: async () => new Response("unavailable", { status: 503 })
  });
  assert.equal(result.response, "explicit fallback");
  assert.equal(result.provider, "cloudflare-workers-ai");
  assert.equal(workersCalls, 1);
});

test("Nova V2 streaming response is returned without triggering fallback", async () => {
  let workersCalls = 0;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hello"}}]}\\n\\n')); controller.close(); } });
  const result = await runAstraModel({
    env: {
      ASTRA_MODEL_PROVIDER: "nova-v2",
      ASTRA_MODEL_FALLBACK_PROVIDER: "cloudflare-workers-ai",
      ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "nova-secret",
      ASTRA_NOVA_MODEL: "qwen3-candidate",
      AI: { run: async () => { workersCalls += 1; return { response: "must not run" }; } }
    },
    input: { messages, stream: true },
    fetchImpl: async () => new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } })
  });
  assert.equal(typeof result.getReader, "function");
  assert.equal(workersCalls, 0);
});

test("Nova V2 model profile overrides are selected independently from Workers AI profiles", () => {
  assert.equal(selectAstraNovaModelForTask(
    { ASTRA_NOVA_MODEL: "nova-general", ASTRA_NOVA_MODEL_CODE: "nova-coder", ASTRA_LLM_MODEL_CODE: "legacy-coder" },
    { task: "coding" }
  ), "nova-coder");
});

test("provider status exposes Nova V2 without revealing endpoint or secret", () => {
  const status = getAstraModelProviderStatus({
    ASTRA_MODEL_PROVIDER: "nova-v2",
    ASTRA_NOVA_API_URL: "https://private.example.test/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "do-not-leak",
    ASTRA_NOVA_MODEL: "qwen3-candidate",
    AI: { run: async () => ({ response: "ok" }) }
  });
  assert.equal(status.novaV2, "configured");
  assert.equal(status.selectedProvider, "nova-v2");
  assert.equal(status.workersAi, "configured");
  assert.equal(JSON.stringify(status).includes("private.example.test"), false);
  assert.equal(JSON.stringify(status).includes("do-not-leak"), false);
});

test("Nova V2 is available only when explicitly selected, preserving the legacy default", () => {
  const unselectedNova = {
    ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "nova-secret",
      ASTRA_NOVA_MODEL: "qwen3-candidate"
  };
  assert.equal(hasAstraModelProvider(unselectedNova), false);
  assert.equal(getAstraModelProviderStatus(unselectedNova).selectedProvider, "legacy");
  assert.equal(hasAstraModelProvider({ ...unselectedNova, ASTRA_MODEL_PROVIDER: "nova-v2" }), true);
});


test("Nova V2 exposes OpenAI-compatible SSE frames unchanged for ASTRA streaming", async () => {
  const frames = [
    'data: {"choices":[{"delta":{"role":"assistant"},"finish_reason":null}]}\\n\\n',
    'data: {"choices":[{"delta":{"content":"Nova "},"finish_reason":null}]}\\n\\n',
    'data: {"choices":[{"delta":{"content":"stream works"},"finish_reason":null}]}\\n\\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\\n\\n',
    'data: [DONE]\\n\\n'
  ].join("");
  let workersCalls = 0;
  const result = await runAstraModel({
    env: {
      ASTRA_MODEL_PROVIDER: "nova-v2",
      ASTRA_MODEL_FALLBACK_PROVIDER: "cloudflare-workers-ai",
      ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "nova-secret",
      ASTRA_NOVA_MODEL: "qwen3-candidate",
      AI: { run: async () => { workersCalls += 1; return { response: "unexpected fallback" }; } }
    },
    input: { messages, stream: true, max_tokens: 256 },
    fetchImpl: async (_url, options) => {
      assert.equal(options.headers.Accept, "text/event-stream");
      return new Response(frames, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
  });
  const reader = result.getReader();
  const chunks = [];
  const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(decoder.decode(value, { stream: true }));
  }
  chunks.push(decoder.decode());
  const received = chunks.join("");
  assert.equal(received, frames);
  assert.match(received, /"content":"Nova "/);
  assert.match(received, /"content":"stream works"/);
  assert.match(received, /"finish_reason":"stop"/);
  assert.equal(workersCalls, 0);
});

test("Nova V2 does not expose provider error response bodies or secrets", async () => {
  await assert.rejects(runAstraModel({
    env: {
      ASTRA_MODEL_PROVIDER: "nova-v2",
      ASTRA_NOVA_API_URL: "https://nova.example.test/v1/chat/completions",
      ASTRA_NOVA_API_KEY: "nova-secret",
      ASTRA_NOVA_MODEL: "qwen3-candidate"
    },
    input: { messages },
    fetchImpl: async () => new Response("private upstream body and credential details", { status: 401 })
  }), error => error.code === "ASTRA_ALL_MODEL_PROVIDERS_FAILED" &&
    error.providerErrors[0].code === "ASTRA_MODEL_ENDPOINT_HTTP_401" &&
    error.providerErrors[0].status === 401 &&
    !error.message.includes("private upstream body") &&
    !error.message.includes("nova-secret"));
});

test("Nova V2 selects each task-specific model independently", () => {
  const env = {
    ASTRA_NOVA_MODEL: "nova-general",
    ASTRA_NOVA_MODEL_FAST: "nova-fast",
    ASTRA_NOVA_MODEL_REASONING: "nova-reasoner",
    ASTRA_NOVA_MODEL_CODE: "nova-coder",
    ASTRA_NOVA_MODEL_RESEARCH: "nova-research"
  };
  assert.equal(selectAstraNovaModelForTask(env, { task: "fast" }), "nova-fast");
  assert.equal(selectAstraNovaModelForTask(env, { task: "reasoning" }), "nova-reasoner");
  assert.equal(selectAstraNovaModelForTask(env, { task: "coding" }), "nova-coder");
  assert.equal(selectAstraNovaModelForTask(env, { task: "research" }), "nova-research");
  assert.equal(selectAstraNovaModelForTask(env, { task: "general" }), "nova-general");
});
