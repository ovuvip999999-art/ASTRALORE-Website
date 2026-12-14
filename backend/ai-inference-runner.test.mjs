import test from "node:test";
import assert from "node:assert/strict";
import { runAstraAiWithInferenceSlot } from "./ai-inference-runner.mjs";

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "public-anon-key-long-enough"
};
const requestId = "11111111-1111-4111-8111-111111111111";
const leaseToken = "22222222-2222-4222-8222-222222222222";

function queueFetch(calls, acquireStatus = 200) {
  return async (url, options) => {
    const name = url.split("/").pop();
    calls.push({ name, options });
    assert.equal(options.redirect, "follow");
    assert.equal(options.headers.Authorization, "Bearer user-jwt");
    if (name === "astra_acquire_ai_inference_slot") {
      return new Response(JSON.stringify({ granted: true, lease_token: leaseToken }), { status: acquireStatus });
    }
    return new Response("true", { status: 200 });
  };
}

test("runs auxiliary inference under a queue lease and releases it", async () => {
  const calls = [];
  let cleared = false;
  const result = await runAstraAiWithInferenceSlot({
    env,
    authorization: "Bearer user-jwt",
    fetchImpl: queueFetch(calls),
    setIntervalImpl: () => 17,
    clearIntervalImpl: id => { assert.equal(id, 17); cleared = true; },
    run: async () => "model-result"
  });
  assert.equal(result, "model-result");
  assert.deepEqual(calls.map(item => item.name), [
    "astra_acquire_ai_inference_slot",
    "astra_release_ai_inference_slot"
  ]);
  assert.equal(cleared, true);
});

test("releases the inference lease when the model call throws", async () => {
  const calls = [];
  await assert.rejects(
    runAstraAiWithInferenceSlot({
      env,
      authorization: "Bearer user-jwt",
      fetchImpl: queueFetch(calls),
      setIntervalImpl: () => 18,
      clearIntervalImpl: () => {},
      run: async () => { throw new Error("model unavailable"); }
    }),
    /model unavailable/
  );
  assert.deepEqual(calls.map(item => item.name), [
    "astra_acquire_ai_inference_slot",
    "astra_release_ai_inference_slot"
  ]);
});

test("does not run auxiliary inference when the queue fails closed", async () => {
  let modelCalled = false;
  await assert.rejects(
    runAstraAiWithInferenceSlot({
      env,
      authorization: "Bearer user-jwt",
      fetchImpl: async () => new Response("unavailable", { status: 503 }),
      run: async () => { modelCalled = true; }
    }),
    error => error.status === 503
  );
  assert.equal(modelCalled, false);
});
