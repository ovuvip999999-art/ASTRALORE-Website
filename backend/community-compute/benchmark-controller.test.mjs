import test from "node:test";
import assert from "node:assert/strict";
import {
  NADI_BENCHMARK_POLICY,
  runTrustedCommunityWorkerBenchmark
} from "./benchmark-controller.mjs";

const MODEL = "example/instruct-model";
const REVISION = "sha256:" + "a".repeat(64);
const NOW = 1_800_000_000_000;

function worker(overrides = {}) {
  return {
    workerId: "worker-12345678",
    state: "approved",
    operatorApproved: true,
    models: [{ id: MODEL, revision: REVISION }],
    metadata: { capabilities: { maxConcurrency: 4 } },
    ...overrides
  };
}

function answerFor(prompt) {
  const nonce = prompt.match(/nonce: ([a-f0-9]{32})/i)?.[1];
  const first = Number(prompt.match(/first integer: (\d+)/)?.[1]);
  const second = Number(prompt.match(/second integer: (\d+)/)?.[1]);
  return JSON.stringify({ nonce, answer: first + second });
}

function adapters({ failEvery = 0, tokenCount = 20, records = [], clockStepMs = 100 } = {}) {
  let call = 0;
  let tick = 0;
  const prompts = [];
  return {
    prompts,
    adapters: {
      runInference: async request => {
        call += 1;
        prompts.push(request.challenge.prompt);
        if (failEvery && call % failEvery === 0) return "{\"nonce\":\"wrong\",\"answer\":0}";
        return answerFor(request.challenge.prompt);
      },
      countTokens: async () => tokenCount,
      recordBenchmark: async row => {
        records.push(row);
        return true;
      }
    },
    records,
    monotonicNow: () => {
      tick += clockStepMs;
      return tick;
    }
  };
}

test("controller creates unpredictable challenges, measures them and records only a passing result", async () => {
  const setup = adapters();
  const result = await runTrustedCommunityWorkerBenchmark({
    worker: worker(),
    modelId: MODEL,
    concurrency: 4
  }, setup.adapters, {
    now: () => NOW,
    monotonicNow: setup.monotonicNow
  });

  assert.equal(result.accepted, true);
  assert.equal(result.report.requestedCount, 100);
  assert.equal(result.report.successfulCount, 100);
  assert.equal(result.report.successRate, 1);
  assert.equal(result.report.eligible, true);
  assert.equal(setup.records.length, 1);
  assert.equal(setup.records[0].p_worker_id, "worker-12345678");
  assert.equal(setup.records[0].p_model_revision, REVISION);
  assert.equal(setup.records[0].p_p10_effective_output_tokens_per_second >= 10, true);
  assert.equal(new Set(setup.prompts).size, 100);
  assert.equal(JSON.stringify(result).includes("first integer"), false);
});

test("controller permits exactly one failure in 100 and rejects two failures", async () => {
  const oneFailure = adapters({ failEvery: 100 });
  const accepted = await runTrustedCommunityWorkerBenchmark({
    worker: worker(), modelId: MODEL, concurrency: 2
  }, oneFailure.adapters, { now: () => NOW, monotonicNow: oneFailure.monotonicNow });
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.report.successRate, 0.99);

  const twoFailures = adapters({ failEvery: 50 });
  const rejected = await runTrustedCommunityWorkerBenchmark({
    worker: worker(), modelId: MODEL, concurrency: 2
  }, twoFailures.adapters, { now: () => NOW, monotonicNow: twoFailures.monotonicNow });
  assert.equal(rejected.accepted, false);
  assert.equal(rejected.reason, "BENCHMARK_BELOW_CAPACITY_POLICY");
  assert.equal(twoFailures.records.length, 0);
});

test("controller rejects slow results and never writes failed measurements", async () => {
  const setup = adapters({ tokenCount: 1, clockStepMs: 200 });
  const result = await runTrustedCommunityWorkerBenchmark({
    worker: worker(), modelId: MODEL, concurrency: 1
  }, setup.adapters, { now: () => NOW, monotonicNow: setup.monotonicNow });
  assert.equal(result.accepted, false);
  assert.equal(result.reason, "BENCHMARK_BELOW_CAPACITY_POLICY");
  assert.equal(result.report.eligible, false);
  assert.equal(setup.records.length, 0);
});

test("controller refuses unapproved workers, undeclared model revisions and excess concurrency", async () => {
  const setup = adapters();
  await assert.rejects(() => runTrustedCommunityWorkerBenchmark({
    worker: worker({ state: "pending" }), modelId: MODEL
  }, setup.adapters), /NOT_OPERATOR_APPROVED/);

  await assert.rejects(() => runTrustedCommunityWorkerBenchmark({
    worker: worker({ models: [] }), modelId: MODEL
  }, setup.adapters), /MODEL_REVISION_NOT_DECLARED/);

  await assert.rejects(() => runTrustedCommunityWorkerBenchmark({
    worker: worker(), modelId: MODEL, concurrency: 5
  }, setup.adapters), /CONCURRENCY_EXCEEDS/);
});

test("controller requires trusted server-side runner, tokenizer and durable store adapters", async () => {
  await assert.rejects(() => runTrustedCommunityWorkerBenchmark({
    worker: worker(), modelId: MODEL
  }, {}), /adapters are required/);

  const setup = adapters();
  const noTokenizer = { ...setup.adapters, countTokens: undefined };
  await assert.rejects(() => runTrustedCommunityWorkerBenchmark({
    worker: worker(), modelId: MODEL
  }, noTokenizer), /adapters are required/);
});

test("policy keeps the benchmark thresholds aligned with the durable database gate", () => {
  assert.equal(NADI_BENCHMARK_POLICY.sampleCount, 100);
  assert.equal(NADI_BENCHMARK_POLICY.minSuccessRate, 0.99);
  assert.equal(NADI_BENCHMARK_POLICY.minP10EffectiveOutputTokensPerSecond, 10);
  assert.equal(NADI_BENCHMARK_POLICY.benchmarkTtlMs, 24 * 60 * 60 * 1000);
});
