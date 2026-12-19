import test from "node:test";
import assert from "node:assert/strict";
import { consumeAstraAiCapacity, ASTRA_AI_CAPACITY_LIMITS } from "./ai-request-guard.mjs";

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "public-anon-key-that-is-long-enough"
};

test("uses authenticated Supabase RPC for atomic account and global capacity", async () => {
  let captured;
  const result = await consumeAstraAiCapacity({
    env,
    authorization: "Bearer user-jwt",
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ allowed: true }), { status: 200 });
    }
  });
  assert.deepEqual(result, { allowed: true, code: "AI_CAPACITY_GRANTED" });
  assert.equal(captured.url, "https://project.supabase.co/rest/v1/rpc/astra_consume_ai_request_capacity");
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers.Authorization, "Bearer user-jwt");
  assert.equal(captured.options.body, "{}");
});

test("fails closed when the durable limiter is unavailable", async () => {
  const result = await consumeAstraAiCapacity({
    env,
    authorization: "Bearer user-jwt",
    fetchImpl: async () => { throw new Error("network unavailable"); }
  });
  assert.equal(result.allowed, false);
  assert.equal(result.status, 503);
  assert.equal(result.code, "AI_CAPACITY_RPC_FAILED");
  assert.equal(result.code, "AI_CAPACITY_NETWORK_ERROR");
});

test("fails closed on a missing RPC migration or invalid response", async () => {
  const result = await consumeAstraAiCapacity({
    env,
    authorization: "Bearer user-jwt",
    fetchImpl: async () => new Response("{}", { status: 404 })
  });
  assert.equal(result.allowed, false);
  assert.equal(result.status, 503);
});

test("returns bounded retry information for account and global overload", async () => {
  for (const scope of ["account", "global"]) {
    const result = await consumeAstraAiCapacity({
      env,
      authorization: "Bearer user-jwt",
      fetchImpl: async () => new Response(JSON.stringify({
        allowed: false, scope, retry_after_seconds: 120000
      }), { status: 200 })
    });
    assert.equal(result.status, 429);
    assert.equal(result.code, scope === "global" ? "AI_CAPACITY_GLOBAL_LIMIT" : "AI_CAPACITY_ACCOUNT_LIMIT");
    assert.equal(result.scope, scope);
    assert.equal(result.retryAfterSeconds, 86400);
  }
});

test("documents conservative initial request budgets", () => {
  assert.deepEqual(ASTRA_AI_CAPACITY_LIMITS, {
    userPerMinute: 20, userPerDay: 400, globalPerMinute: 300
  });
});
