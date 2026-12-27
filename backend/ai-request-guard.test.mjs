import test from "node:test";
import assert from "node:assert/strict";
import { consumeAstraAiCapacity, ASTRA_AI_CAPACITY_LIMITS } from "./ai-request-guard.mjs";

const env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "public-anon-key-that-is-long-enough"
};

test("uses authenticated Supabase RPC for account-only request budgets", async () => {
  let captured;
  const result = await consumeAstraAiCapacity({
    env,
    authorization: "Bearer user-jwt",
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return new Response(JSON.stringify({ allowed: true }), { status: 200 });
    }
  });
  assert.deepEqual(result, { allowed: true });
  assert.equal(captured.url, "https://project.supabase.co/rest/v1/rpc/astra_consume_ai_request_capacity");
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers.Authorization, "Bearer user-jwt");
  assert.equal(captured.options.body, "{}");
});

test("fails closed when the durable per-account limiter is unavailable", async () => {
  const result = await consumeAstraAiCapacity({
    env,
    authorization: "Bearer user-jwt",
    fetchImpl: async () => { throw new Error("network unavailable"); }
  });
  assert.equal(result.allowed, false);
  assert.equal(result.status, 503);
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

test("normalizes rate-limit responses to account scope and bounds retry information", async () => {
  const result = await consumeAstraAiCapacity({
    env,
    authorization: "Bearer user-jwt",
    fetchImpl: async () => new Response(JSON.stringify({
      allowed: false, scope: "global", retry_after_seconds: 120000
    }), { status: 200 })
  });
  assert.equal(result.status, 429);
  assert.equal(result.scope, "account");
  assert.equal(result.retryAfterSeconds, 86400);
  assert.match(result.error, /your account/i);
  assert.match(result.error, /24h/);
});

test("documents only per-account request budgets", () => {
  assert.deepEqual(ASTRA_AI_CAPACITY_LIMITS, {
    userPerMinute: 20, userPerDay: 400
  });
});
