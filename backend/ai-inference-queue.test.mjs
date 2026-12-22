import test from "node:test";
import assert from "node:assert/strict";
import {
  acquireAstraAiInferenceSlot, renewAstraAiInferenceSlot,
  releaseAstraAiInferenceSlot, ASTRA_AI_INFERENCE_QUEUE
} from "./ai-inference-queue.mjs";

const env = { SUPABASE_URL: "https://project.supabase.co", SUPABASE_ANON_KEY: "public-anon-key-long-enough" };

test("waits in FIFO polling until Postgres grants a lease", async () => {
  const calls = []; let attempt = 0;
  const result = await acquireAstraAiInferenceSlot({
    env, authorization: "Bearer user-jwt", requestId: "11111111-1111-4111-8111-111111111111",
    sleep: async ms => calls.push(ms),
    fetchImpl: async (url, options) => {
      assert.match(url, /astra_acquire_ai_inference_slot$/);
      assert.equal(options.headers.Authorization, "Bearer user-jwt");
      assert.equal(options.redirect, "follow");
      attempt++;
      return new Response(JSON.stringify(attempt === 1
        ? { granted: false, full: false, queue_position: 2 }
        : { granted: true, lease_token: "22222222-2222-4222-8222-222222222222" }), { status: 200 });
    }
  });
  assert.equal(result.allowed, true);
  assert.equal(result.leaseToken, "22222222-2222-4222-8222-222222222222");
  assert.deepEqual(calls, [750]);
});

test("rejects a full queue and reports a bounded retry", async () => {
  const result = await acquireAstraAiInferenceSlot({
    env, authorization: "Bearer user-jwt",
    fetchImpl: async () => new Response(JSON.stringify({ granted: false, full: true }), { status: 200 })
  });
  assert.equal(result.status, 429);
  assert.equal(result.retryAfterSeconds, 5);
});

test("fails closed when the queue RPC is unavailable", async () => {
  const result = await acquireAstraAiInferenceSlot({
    env, authorization: "Bearer user-jwt",
    fetchImpl: async () => new Response("missing", { status: 404 })
  });
  assert.equal(result.status, 404);
  assert.equal(result.code, "INFERENCE_QUEUE_RPC_FAILED");
});

test("renews and releases only through authenticated owner RPCs", async () => {
  const names = [];
  const fetchImpl = async (url, options) => {
    names.push(url.split("/").pop());
    assert.equal(options.headers.Authorization, "Bearer user-jwt");
    return new Response("true", { status: 200 });
  };
  assert.equal(await renewAstraAiInferenceSlot({
    env, authorization: "Bearer user-jwt", requestId: "11111111-1111-4111-8111-111111111111",
    leaseToken: "22222222-2222-4222-8222-222222222222", fetchImpl
  }), true);
  assert.equal(await releaseAstraAiInferenceSlot({
    env, authorization: "Bearer user-jwt", requestId: "11111111-1111-4111-8111-111111111111",
    leaseToken: "22222222-2222-4222-8222-222222222222", fetchImpl
  }), true);
  assert.deepEqual(names, ["astra_renew_ai_inference_slot", "astra_release_ai_inference_slot"]);
});

test("documents bounded queue capacity", () => {
  assert.deepEqual(ASTRA_AI_INFERENCE_QUEUE, {
    concurrentSlots: 4, maximumWaiting: 40, maximumQueuedPerAccount: 3,
    leaseSeconds: 180, maximumWaitMs: 30000, pollIntervalMs: 750
  });
});


test("finishes inference lease release before closing the response stream", async () => {
  const events = [];
  const released = await (await import("./ai-inference-queue.mjs")).finalizeAstraAiInferenceStream({
    release: async () => {
      events.push("release-start");
      await Promise.resolve();
      events.push("release-finished");
      return true;
    },
    closeStream: () => events.push("stream-closed")
  });
  assert.equal(released, true);
  assert.deepEqual(events, ["release-start", "release-finished", "stream-closed"]);
});

test("closes the response stream even when inference lease release fails", async () => {
  const events = [];
  const released = await (await import("./ai-inference-queue.mjs")).finalizeAstraAiInferenceStream({
    release: async () => {
      events.push("release-start");
      throw new Error("database unavailable");
    },
    closeStream: () => events.push("stream-closed")
  });
  assert.equal(released, false);
  assert.deepEqual(events, ["release-start", "stream-closed"]);
});
