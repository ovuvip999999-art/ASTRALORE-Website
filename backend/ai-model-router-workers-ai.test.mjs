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
