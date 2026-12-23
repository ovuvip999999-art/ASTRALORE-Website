import test from "node:test";
import assert from "node:assert/strict";
import { calculateCapacityPlan, percentile } from "./community-compute/capacity.mjs";
import { resolveBenchmarkEndpoint, runOpenAiCompatibleBenchmark } from "./community-compute/benchmark.mjs";

test("calculates worker count from both generation slots and aggregate throughput", () => {
  const plan = calculateCapacityPlan({
    model: "qwen-test",
    hardware: "test GPU",
    concurrency: 8,
    successRate: 1,
    aggregateOutputTokensPerSecond: 200,
    p10EffectiveOutputTokensPerSecond: 12
  });

  assert.equal(plan.eligible, true);
  assert.equal(plan.target.aggregateOutputTokensPerSecondWithHeadroom, 12_500);
  assert.equal(plan.workersForConcurrency, 157);
  assert.equal(plan.workersForThroughput, 63);
  assert.equal(plan.requiredWorkers, 157);
  assert.equal(plan.estimatedConcurrentGenerationSlots, 1_256);
  assert.equal(plan.connectedSessionCapacityMeasured, false);
  assert.equal(plan.streamingCapacityMeasured, false);
});

test("refuses to size from an unreliable benchmark", () => {
  const plan = calculateCapacityPlan({
    concurrency: 8,
    successRate: 0.98,
    aggregateOutputTokensPerSecond: 500,
    p10EffectiveOutputTokensPerSecond: 20
  });
  assert.equal(plan.eligible, false);
  assert.equal(plan.status, "benchmark_reliability_below_threshold");
});

test("refuses a worker configuration that misses the per-generation stream target", () => {
  const plan = calculateCapacityPlan({
    concurrency: 8,
    successRate: 1,
    aggregateOutputTokensPerSecond: 500,
    p10EffectiveOutputTokensPerSecond: 9.9
  });
  assert.equal(plan.eligible, false);
  assert.equal(plan.status, "per_generation_speed_below_target");
});

test("validates capacity inputs and headroom", () => {
  assert.throws(() => calculateCapacityPlan(null), /benchmark artifact/i);
  assert.throws(() => calculateCapacityPlan({
    concurrency: 0,
    successRate: 1,
    aggregateOutputTokensPerSecond: 500,
    p10EffectiveOutputTokensPerSecond: 12
  }), /concurrency/i);
  assert.throws(() => calculateCapacityPlan({
    concurrency: 8,
    successRate: 1,
    aggregateOutputTokensPerSecond: 500,
    p10EffectiveOutputTokensPerSecond: 12
  }, { headroomMultiplier: 0.9 }), /headroom/i);
});

test("computes a deterministic percentile", () => {
  assert.equal(percentile([3, 1, 2, 4, 5], 10), 1);
  assert.equal(percentile([], 10), null);
});

test("remote benchmark endpoints require explicit opt-in and HTTPS", () => {
  assert.equal(resolveBenchmarkEndpoint("http://127.0.0.1:8080/v1/chat/completions"), "http://127.0.0.1:8080/v1/chat/completions");
  assert.throws(() => resolveBenchmarkEndpoint("https://example.com/v1/chat/completions"), /remote benchmarking is disabled/i);
  assert.throws(() => resolveBenchmarkEndpoint("http://example.com/v1/chat/completions", true), /HTTPS/i);
  assert.throws(() => resolveBenchmarkEndpoint("https://user:pass@example.com/v1/chat/completions", true), /credentials/i);
  assert.throws(() => resolveBenchmarkEndpoint("https://example.com/v1/chat/completions?token=secret", true), /credentials/i);
});

test("runs a bounded synthetic benchmark and records only token and timing metrics", async () => {
  let active = 0;
  let maximumActive = 0;
  const fakeFetch = async (_url, init) => {
    active += 1;
    maximumActive = Math.max(maximumActive, active);
    const body = JSON.parse(init.body);
    assert.equal(body.stream, false);
    assert.equal(body.messages[0].role, "user");
    await new Promise(resolve => setTimeout(resolve, 2));
    active -= 1;
    return new Response(JSON.stringify({
      choices: [{ message: { role: "assistant", content: "synthetic response" } }],
      usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 }
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const result = await runOpenAiCompatibleBenchmark({
    url: "http://127.0.0.1:8080/v1/chat/completions",
    model: "test-model",
    concurrency: 2,
    requests: 4,
    maxTokens: 64,
    fetchImpl: fakeFetch
  });

  assert.equal(result.successfulCount, 4);
  assert.equal(result.failedCount, 0);
  assert.equal(result.successRate, 1);
  assert.equal(result.totalOutputTokens, 80);
  assert.equal(result.concurrency, 2);
  assert.equal(maximumActive, 2);
  assert.ok(result.aggregateOutputTokensPerSecond > 0);
  assert.ok(result.p10EffectiveOutputTokensPerSecond > 0);
  assert.equal("response" in result, false);
  assert.equal(JSON.stringify(result).includes("synthetic response"), false);
});

test("does not invent token throughput when provider usage is missing", async () => {
  const result = await runOpenAiCompatibleBenchmark({
    url: "http://localhost:8080/v1/chat/completions",
    model: "test-model",
    concurrency: 1,
    requests: 1,
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { content: "response" } }]
    }), { status: 200 })
  });
  assert.equal(result.successfulCount, 0);
  assert.equal(result.failures[0].error, "MISSING_COMPLETION_TOKEN_USAGE");
});
