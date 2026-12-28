import test from "node:test";
import assert from "node:assert/strict";
import { createNadiTrustedBenchmarkAdapters } from "./benchmark-adapters.mjs";

const MODEL = "example/instruct-model";
const REVISION = "sha256:" + "a".repeat(64);
const TOKENIZER_REVISION = "sha256:" + "b".repeat(64);
const SECRET = "test-only-shared-worker-secret-with-32-bytes";

function config(overrides = {}) {
  return {
    gatewayUrl: "https://trusted-gateway.example",
    getWorkerSecret: async () => SECRET,
    consumeResponseNonce: async () => true,
    tokenizerRegistry: {
      [MODEL + "@" + REVISION]: {
        modelId: MODEL,
        modelRevision: REVISION,
        tokenizerRevision: TOKENIZER_REVISION,
        tokenizer: { encode: text => text.split(/\\s+/).filter(Boolean) }
      }
    },
    recordBenchmark: async () => true,
    fetchImpl: async () => new Response("{}", {
      headers: { "content-type": "application/json" }
    }),
    now: () => 1_800_000_000_000,
    ...overrides
  };
}

test("composes transport, exact-revision tokenizer and durable recorder adapters", async () => {
  const calls = [];
  const adapters = createNadiTrustedBenchmarkAdapters(config({
    recordBenchmark: async args => {
      calls.push(args);
      return true;
    }
  }));
  assert.equal(typeof adapters.runInference, "function");
  assert.equal(await adapters.countTokens("one two three", MODEL, REVISION), 3);
  assert.equal(await adapters.recordBenchmark({ p_worker_id: "worker-12345678" }), true);
  assert.equal(calls.length, 1);
});

test("requires a trusted durable recorder and preserves fail-closed recorder results", async () => {
  assert.throws(() => createNadiTrustedBenchmarkAdapters(config({
    recordBenchmark: undefined
  })), /durable benchmark recorder/);
  const adapters = createNadiTrustedBenchmarkAdapters(config({
    recordBenchmark: async () => "true"
  }));
  assert.equal(await adapters.recordBenchmark({}), false);
});

test("does not create a transport when tokenizer registry or worker authentication is absent", () => {
  assert.throws(() => createNadiTrustedBenchmarkAdapters(config({
    tokenizerRegistry: {}
  })), /tokenizer registry/);
  assert.throws(() => createNadiTrustedBenchmarkAdapters(config({
    getWorkerSecret: undefined
  })), /adapters are required/);
});
