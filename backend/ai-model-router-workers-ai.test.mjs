import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_NOVA_WORKERS_AI_MODEL,
  getAstraModelProviderStatus,
  hasAstraModelProvider,
  probeAstraModelProviders,
  resetAstraProviderCircuits,
  runAstraModel
} from "./ai-model-router.mjs";

test("Nova uses the native Workers AI binding without external API secrets", async () => {
  resetAstraProviderCircuits();
  const calls = [];
  const env = {
    ASTRA_MODEL_PROVIDER: "nova-v2",
    AI: {
      async run(model, input) {
        calls.push({ model, input });
        return { response: "Hello from Nova on Workers AI.", usage: { prompt_tokens: 4, completion_tokens: 7, total_tokens: 11 } };
      }
    }
  };

  assert.equal(hasAstraModelProvider(env), true);
  const result = await runAstraModel({
    env,
    input: {
      messages: [{ role: "user", content: "Hello Nova" }],
      max_tokens: 96,
      temperature: 0.2
    }
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, DEFAULT_NOVA_WORKERS_AI_MODEL);
  assert.deepEqual(calls[0].input.messages, [{ role: "user", content: "Hello Nova" }]);
  assert.equal(calls[0].input.max_tokens, 96);
  assert.equal(calls[0].input.temperature, 0.2);
  assert.equal(result.response, "Hello from Nova on Workers AI.");
  assert.equal(result.provider, "cloudflare-workers-ai");
  assert.equal(result.model, DEFAULT_NOVA_WORKERS_AI_MODEL);
});

test("Nova honors an explicit model override for the Workers AI binding", async () => {
  resetAstraProviderCircuits();
  let selectedModel = "";
  const env = {
    AI: { async run(model) { selectedModel = model; return { response: "Model override works." }; } },
    ASTRA_NOVA_MODEL: "@cf/meta/llama-3.2-3b-instruct"
  };
  const result = await runAstraModel({
    env,
    input: { messages: [{ role: "user", content: "Explain a simple function." }] }
  });
  assert.equal(selectedModel, "@cf/meta/llama-3.2-3b-instruct");
  assert.equal(result.response, "Model override works.");
});

test("an explicitly configured Nova endpoint takes precedence over auxiliary AI bindings", async () => {
  resetAstraProviderCircuits();
  let bindingCalled = false;
  let fetchCalled = false;
  const env = {
    ASTRA_NOVA_API_URL: "https://nova.example/v1/chat/completions",
    ASTRA_NOVA_API_KEY: "test-key",
    ASTRA_NOVA_MODEL: "test-model",
    AI: { async run() { bindingCalled = true; return { response: "wrong route" }; } }
  };
  const result = await runAstraModel({
    env,
    input: { messages: [{ role: "user", content: "Hello Nova" }] },
    fetchImpl: async (url, init) => {
      fetchCalled = true;
      assert.equal(url, env.ASTRA_NOVA_API_URL);
      assert.equal(init.headers.Authorization, "Bearer test-key");
      return new Response(JSON.stringify({
        choices: [{ message: { role: "assistant", content: "External endpoint remains supported." } }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  });
  assert.equal(fetchCalled, true);
  assert.equal(bindingCalled, false);
  assert.equal(result.response, "External endpoint remains supported.");
});

test("Nova provider status reports a configured binding without spending inference", async () => {
  const env = { AI: { async run() { throw new Error("probe must not call inference"); } } };
  assert.equal(hasAstraModelProvider(env), true);
  const status = getAstraModelProviderStatus(env);
  assert.equal(status.novaV2, "configured");
  assert.equal(status.inferenceProvider, "cloudflare-workers-ai");
  assert.equal(status.providerMode, "workers-ai-binding");
  const probe = await probeAstraModelProviders(env);
  assert.equal(probe.novaV2.state, "configured");
  assert.equal(probe.novaV2.transport, "workers-ai-binding");
});

test("Nova reports a clear shared-capacity error when Workers AI is exhausted", async () => {
  resetAstraProviderCircuits();
  const env = {
    AI: {
      async run() {
        const error = new Error("Workers AI daily neuron quota exceeded");
        error.status = 429;
        throw error;
      }
    }
  };
  await assert.rejects(
    () => runAstraModel({ env, input: { messages: [{ role: "user", content: "Hello" }] } }),
    error => error.code === "NOVA_WORKERS_AI_DAILY_CAPACITY" && error.status === 429
  );
});


test("Nova falls back to a separately configured provider when Workers AI shared capacity is exhausted", async () => {
  resetAstraProviderCircuits();
  let fallbackCalled = false;
  const env = {
    ASTRA_MODEL_PROVIDER: "nova-v2",
    AI: { async run() { const error = new Error("daily capacity exhausted"); error.status = 429; throw error; } },
    ASTRA_NOVA_FALLBACK_API_URL: "https://fallback.example/v1/chat/completions",
    ASTRA_NOVA_FALLBACK_API_KEY: "fallback-test-key",
    ASTRA_NOVA_FALLBACK_MODEL: "fallback-model"
  };
  const result = await runAstraModel({
    env,
    input: { messages: [{ role: "user", content: "Hello Nova" }] },
    fetchImpl: async (url, init) => {
      fallbackCalled = true;
      assert.equal(url, env.ASTRA_NOVA_FALLBACK_API_URL);
      assert.equal(init.headers.Authorization, "Bearer fallback-test-key");
      return new Response(JSON.stringify({
        choices: [{ message: { role: "assistant", content: "Fallback response works." } }]
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
  });
  assert.equal(fallbackCalled, true);
  assert.equal(result.response, "Fallback response works.");
  assert.equal(result.provider, "nova-fallback");
  assert.equal(result.fallbackFrom, "cloudflare-workers-ai");
});
