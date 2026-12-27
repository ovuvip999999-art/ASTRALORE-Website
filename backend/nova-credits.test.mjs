import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  estimateNovaActualCredits,
  estimateNovaCredits,
  getNovaCreditStatus,
  runNovaModelWithCredits,
  reserveNovaLocalCredits,
  settleNovaLocalCredits,
  releaseNovaLocalCredits,
  NOVA_CREDIT_POLICY
} from "./nova-credits.mjs";

const env = { SUPABASE_URL: "https://project.supabase.co", SUPABASE_ANON_KEY: "anon-test" };
const authorization = "Bearer user-jwt";

test("Nova daily policy is 5,000 free and 10,000 paid credits", () => {
  assert.equal(NOVA_CREDIT_POLICY.freeDailyCredits, 5000);
  assert.equal(NOVA_CREDIT_POLICY.paidDailyCredits, 10000);
  assert.equal(NOVA_CREDIT_POLICY.resetTimezone, "UTC");
});

test("credit estimates include prompt and maximum completion tokens", () => {
  assert.equal(estimateNovaCredits([{ role: "user", content: "x".repeat(400) }], 600), 70);
  assert.equal(estimateNovaCredits([], 0), 1);
});

test("actual usage prefers provider token accounting when available", () => {
  assert.equal(estimateNovaActualCredits({
    messages: [{ content: "x".repeat(4000) }],
    result: { usage: { total_tokens: 1234 } }
  }), 124);
});

test("model invocation reserves before generation and settles measured credits", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const name = url.split("/").pop();
    const body = JSON.parse(init.body);
    calls.push({ name, body });
    return new Response(JSON.stringify(name === "astra_reserve_nova_credits"
      ? { allowed: true, reservationId: body.p_reservation_id }
      : { settled: true }), { status: 200 });
  };
  let generated = false;
  const result = await runNovaModelWithCredits({
    env, authorization, userId: "123e4567-e89b-42d3-a456-426614174000",
    messages: [{ role: "user", content: "hello" }], maxTokens: 100,
    fetchImpl,
    run: async () => { generated = true; return { response: "hello", usage: { total_tokens: 20 } }; }
  });
  assert.equal(generated, true);
  assert.equal(result.response, "hello");
  assert.deepEqual(calls.map(call => call.name), [
    "astra_reserve_nova_credits", "astra_settle_nova_credits"
  ]);
  assert.equal(calls[1].body.p_actual_credits, 2);
});

test("model invocation fails closed when the daily allowance is exhausted", async () => {
  let generated = false;
  const fetchImpl = async () => new Response(JSON.stringify({
    allowed: false, plan: "free", dailyLimit: 5000, remainingCredits: 0
  }), { status: 200 });
  await assert.rejects(() => runNovaModelWithCredits({
    env, authorization, userId: "123e4567-e89b-42d3-a456-426614174000",
    messages: [{ role: "user", content: "hello" }], maxTokens: 100,
    fetchImpl, run: async () => { generated = true; return {}; }
  }), error => error.code === "NOVA_DAILY_CREDITS_EXHAUSTED" && error.status === 429);
  assert.equal(generated, false);
});

test("failed generation releases its credit reservation", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const name = url.split("/").pop();
    calls.push({ name, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(name === "astra_reserve_nova_credits" ? { allowed: true } : { settled: true }), { status: 200 });
  };
  await assert.rejects(() => runNovaModelWithCredits({
    env, authorization, userId: "123e4567-e89b-42d3-a456-426614174000",
    messages: [{ role: "user", content: "hello" }], maxTokens: 100,
    fetchImpl, run: async () => { throw new Error("provider unavailable"); }
  }), /provider unavailable/);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].name, "astra_settle_nova_credits");
  assert.equal(calls[1].body.p_actual_credits, 0);
});

test("credit status calls the authenticated status RPC", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, authorization: init.headers.Authorization };
    return new Response(JSON.stringify({ plan: "free", dailyLimit: 5000, remainingCredits: 5000 }), { status: 200 });
  };
  const status = await getNovaCreditStatus({ env, authorization, fetchImpl });
  assert.equal(status.dailyLimit, 5000);
  assert.equal(seen.url.endsWith("/rpc/astra_nova_credit_status"), true);
  assert.equal(seen.authorization, authorization);
});

test("Nova cooldown migration keeps 24h Free and 10h Paid cooldowns account-specific", async () => {
  const sql = await readFile(new URL("./migrations/20261225_nova_account_stars_cooldowns.sql", import.meta.url), "utf8");
  assert.match(sql, /add column if not exists cooldown_until/i);
  assert.match(sql, /interval '24 hours'/i);
  assert.match(sql, /interval '10 hours'/i);
  assert.match(sql, /where d\.user_id = v_user/i);
  assert.match(sql, /cooldownUntil/i);
  assert.match(sql, /pg_advisory_xact_lock/i);
});

test("Nova fair-use migration keeps the ledger private and RPCs authenticated", async () => {
  const sql = await readFile(new URL("./migrations/20261223_nova_public_inference_fair_use.sql", import.meta.url), "utf8");
  assert.match(sql, /private\.astra_nova_credit_daily/i);
  assert.match(sql, /private\.astra_nova_credit_reservations/i);
  assert.match(sql, /p\.plan = 'premium'/i);
  assert.match(sql, /then 10000 else 5000/i);
  assert.match(sql, /pg_advisory_xact_lock/i);
  assert.match(sql, /auth\.uid\(\)/i);
  assert.match(sql, /primary key \(user_id, quota_date\)/i);
  assert.match(sql, /where user_id = v_user and quota_date = v_today/i);
  assert.match(sql, /where reservation_id = p_reservation_id and user_id = v_user/i);
  assert.match(sql, /grant execute on function public\.astra_reserve_nova_credits/i);
  assert.match(sql, /grant execute on function public\.astra_settle_nova_credits/i);
});


test("local browser inference reserves Stars before generation and settles estimated actual usage", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const name = url.split("/").pop();
    const body = JSON.parse(init.body);
    calls.push({ name, body });
    return new Response(JSON.stringify(name === "astra_reserve_nova_credits"
      ? { allowed: true, reservationId: body.p_reservation_id }
      : { settled: true }), { status: 200 });
  };
  const messages = [{ role: "user", content: "Explain a JavaScript promise." }];
  const reservation = await reserveNovaLocalCredits({
    env, authorization, messages, maxTokens: 700, fetchImpl,
    reservationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
  });
  assert.equal(reservation.reservationId, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(calls[0].name, "astra_reserve_nova_credits");
  assert.ok(calls[0].body.p_credits > 0);
  const settlement = await settleNovaLocalCredits({
    env, authorization, reservationId: reservation.reservationId,
    messages, outputText: "A promise represents a future value.", fetchImpl
  });
  assert.equal(calls[1].name, "astra_settle_nova_credits");
  assert.equal(settlement.actualCredits, 2);
  assert.equal(calls[1].body.p_actual_credits, 2);
});

test("failed local browser inference releases its reserved Stars", async () => {
  let settlement;
  const fetchImpl = async (url, init) => {
    const name = url.split("/").pop();
    const body = JSON.parse(init.body);
    if (name === "astra_reserve_nova_credits") return new Response(JSON.stringify({ allowed: true }), { status: 200 });
    settlement = body;
    return new Response(JSON.stringify({ settled: true }), { status: 200 });
  };
  await releaseNovaLocalCredits({
    env, authorization,
    reservationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    fetchImpl
  });
  assert.equal(settlement.p_actual_credits, 0);
});

test("local browser inference fails before generation when the account Stars allowance is exhausted", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    allowed: false, plan: "free", dailyLimit: 5000, remainingCredits: 0,
    cooldownUntil: "2026-12-28T00:00:00.000Z"
  }), { status: 200 });
  await assert.rejects(() => reserveNovaLocalCredits({
    env, authorization, messages: [{ role: "user", content: "hello" }],
    maxTokens: 700, fetchImpl
  }), error => error.code === "NOVA_DAILY_CREDITS_EXHAUSTED" &&
    error.status === 429 && Boolean(error.resetsAt));
});

test("Nova Stars reservations are authorized and isolated by each account token", async () => {
  const seen = [];
  const responses = new Map([
    ["Bearer account-a-token", { allowed: false, remainingCredits: 0, cooldownUntil: "2026-12-28T00:00:00.000Z" }],
    ["Bearer account-b-token", { allowed: true, remainingCredits: 4990 }]
  ]);
  const fetchImpl = async (url, init) => {
    const authorizationHeader = init.headers.Authorization;
    seen.push({ authorization: authorizationHeader, body: JSON.parse(init.body) });
    return new Response(JSON.stringify(responses.get(authorizationHeader)), { status: 200 });
  };
  const accountA = await reserveNovaLocalCredits({
    env, authorization: "Bearer account-a-token",
    messages: [{ role: "user", content: "hello" }], maxTokens: 1,
    reservationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", fetchImpl
  }).then(() => "allowed").catch(error => error.code);
  const accountB = await reserveNovaLocalCredits({
    env, authorization: "Bearer account-b-token",
    messages: [{ role: "user", content: "hello" }], maxTokens: 1,
    reservationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", fetchImpl
  }).then(() => "allowed").catch(error => error.code);
  assert.equal(accountA, "NOVA_DAILY_CREDITS_EXHAUSTED");
  assert.equal(accountB, "allowed");
  assert.deepEqual(seen.map(item => item.authorization), ["Bearer account-a-token", "Bearer account-b-token"]);
  assert.notEqual(seen[0].body.p_reservation_id, seen[1].body.p_reservation_id);
});
