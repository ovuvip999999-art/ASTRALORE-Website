import { createAuthenticatedWorkerTransport } from "./worker-transport.mjs";
import { createExactRevisionTokenizerAdapter } from "./tokenizer-adapter.mjs";

/**
 * Compose the only trusted adapters accepted by the NADI benchmark controller.
 * The durable benchmark recorder remains injected so callers can bind it to
 * the private service-role RPC without exposing credentials to this module.
 */
export function createNadiTrustedBenchmarkAdapters({
  gatewayUrl,
  getWorkerSecret,
  consumeResponseNonce,
  tokenizerRegistry,
  recordBenchmark,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = 30_000
} = {}) {
  if (typeof recordBenchmark !== "function") {
    throw new TypeError("A trusted durable benchmark recorder is required.");
  }
  const runInference = createAuthenticatedWorkerTransport({
    gatewayUrl,
    getWorkerSecret,
    consumeResponseNonce,
    fetchImpl,
    now,
    timeoutMs
  });
  const countTokens = createExactRevisionTokenizerAdapter(tokenizerRegistry);
  return Object.freeze({
    runInference,
    countTokens,
    recordBenchmark: async rpcArguments => {
      const result = await recordBenchmark(rpcArguments);
      return result === true;
    }
  });
}
