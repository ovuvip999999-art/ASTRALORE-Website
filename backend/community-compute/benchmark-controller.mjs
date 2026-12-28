const DEFAULT_SAMPLE_COUNT = 100;
const MAX_SAMPLE_COUNT = 256;
const MAX_CONCURRENCY = 64;
const MIN_SUCCESS_RATE = 0.99;
const MIN_P10_TOKENS_PER_SECOND = 10;
const MAX_OUTPUT_CHARS = 4096;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const BENCHMARK_TTL_MS = 24 * 60 * 60 * 1000;

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function boundedInteger(value, label, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new TypeError(label + " must be an integer between " + min + " and " + max + ".");
  }
  return value;
}

function randomHex(bytes = 16) {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure random generation is unavailable.");
  const value = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(value);
  return Array.from(value, byte => byte.toString(16).padStart(2, "0")).join("");
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(fraction * sorted.length) - 1)];
}

function createChallenge(index, issuedAt) {
  const nonce = randomHex(16);
  const left = (parseInt(nonce.slice(0, 6), 16) % 900_000) + 100_000;
  const right = (parseInt(nonce.slice(6, 12), 16) % 90_000) + 10_000;
  const answer = left + right;
  return Object.freeze({
    index,
    nonce,
    issuedAt,
    expiresAt: issuedAt + CHALLENGE_TTL_MS,
    prompt: [
      "NADI synthetic benchmark challenge.",
      "This is a one-time randomized verification task. Do not use tools.",
      "Return exactly one JSON object with exactly two keys: nonce and answer.",
      "The nonce must match the supplied value. The answer must be the sum of the two integers.",
      "Do not include markdown, explanations, or additional text.",
      "nonce: " + nonce,
      "first integer: " + left,
      "second integer: " + right,
      'required shape: {"nonce":"' + nonce + '","answer":' + answer + "}"
    ].join("\n"),
    expected: Object.freeze({ nonce, answer })
  });
}

function validateChallengeResponse(text, expected) {
  if (typeof text !== "string" || text.length === 0 || text.length > MAX_OUTPUT_CHARS) return false;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!isRecord(parsed)) return false;
  const keys = Object.keys(parsed).sort();
  return keys.length === 2 && keys[0] === "answer" && keys[1] === "nonce" &&
    parsed.nonce === expected.nonce &&
    Number.isSafeInteger(parsed.answer) && parsed.answer === expected.answer;
}

function normalizeRunResult(result) {
  if (typeof result === "string") return result;
  if (isRecord(result) && typeof result.text === "string") return result.text;
  throw new TypeError("Trusted benchmark runner returned an invalid result.");
}

/**
 * Run a controller-measured synthetic benchmark for one approved worker/model
 * revision. runInference and countTokens are trusted server-side adapters:
 * neither may be supplied by a worker or HTTP request. This function measures
 * wall-clock time around the adapter, validates unpredictable challenge output,
 * computes throughput itself, and records only passing results.
 *
 * This is an operational benchmark, not cryptographic proof of remote hardware
 * execution. A malicious worker operator can still fabricate model output.
 */
export async function runTrustedCommunityWorkerBenchmark(input, adapters, options = {}) {
  if (!isRecord(input) || !isRecord(input.worker) || !isRecord(adapters)) {
    throw new TypeError("Worker and trusted adapters are required.");
  }
  if (typeof adapters.runInference !== "function" || typeof adapters.countTokens !== "function" ||
      typeof adapters.recordBenchmark !== "function") {
    throw new TypeError("Trusted inference, tokenizer and benchmark-store adapters are required.");
  }

  const worker = input.worker;
  const workerId = worker.workerId;
  const modelId = input.modelId;
  if (typeof workerId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/.test(workerId)) {
    throw new TypeError("workerId is invalid.");
  }
  if (typeof modelId !== "string" || !modelId.trim() || modelId.length > 160) {
    throw new TypeError("modelId is invalid.");
  }
  if (worker.state !== "approved" || worker.operatorApproved !== true) {
    throw new Error("NADI_WORKER_NOT_OPERATOR_APPROVED");
  }
  const model = worker.models?.find(entry =>
    entry.id === modelId && typeof entry.revision === "string" &&
    /^sha256:[a-f0-9]{64}$/.test(entry.revision)
  );
  if (!model) throw new Error("NADI_WORKER_MODEL_REVISION_NOT_DECLARED");

  const concurrency = boundedInteger(input.concurrency ?? 1, "concurrency", 1, 64);
  const maxConcurrency = Number(worker.metadata?.capabilities?.maxConcurrency ??
    worker.capabilities?.maxConcurrency);
  if (!Number.isSafeInteger(maxConcurrency) || maxConcurrency < 1 ||
      concurrency > maxConcurrency) {
    throw new Error("NADI_BENCHMARK_CONCURRENCY_EXCEEDS_WORKER_DECLARATION");
  }

  const sampleCount = boundedInteger(options.sampleCount ?? DEFAULT_SAMPLE_COUNT,
    "sampleCount", 100, MAX_SAMPLE_COUNT);
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const monotonicNow = typeof options.monotonicNow === "function"
    ? options.monotonicNow
    : () => globalThis.performance.now();
  const issuedAt = now();
  if (!Number.isFinite(issuedAt) || issuedAt <= 0) throw new Error("Trusted clock is unavailable.");

  const challengeId = "bench-" + randomHex(16);
  const samples = [];
  const startedAt = monotonicNow();

  for (let offset = 0; offset < sampleCount; offset += concurrency) {
    const batch = Array.from({ length: Math.min(concurrency, sampleCount - offset) },
      (_, index) => createChallenge(offset + index, now()));
    const results = await Promise.all(batch.map(async challenge => {
      const requestStarted = monotonicNow();
      try {
        const output = await adapters.runInference({
          workerId,
          modelId: model.id,
          modelRevision: model.revision,
          challengeId,
          challenge: {
            index: challenge.index,
            nonce: challenge.nonce,
            issuedAt: challenge.issuedAt,
            expiresAt: challenge.expiresAt,
            prompt: challenge.prompt
          },
          signal: AbortSignal.timeout(options.requestTimeoutMs ?? 30_000)
        });
        const text = normalizeRunResult(output);
        const elapsedSeconds = Math.max(0.001, (monotonicNow() - requestStarted) / 1000);
        if (!validateChallengeResponse(text, challenge.expected)) {
          return { ok: false, elapsedSeconds, outputTokens: 0 };
        }
        const outputTokens = await adapters.countTokens(text, model.id, model.revision);
        if (!Number.isSafeInteger(outputTokens) || outputTokens < 1 || outputTokens > 256) {
          return { ok: false, elapsedSeconds, outputTokens: 0 };
        }
        return { ok: true, elapsedSeconds, outputTokens };
      } catch {
        return { ok: false, elapsedSeconds: Math.max(0.001, (monotonicNow() - requestStarted) / 1000), outputTokens: 0 };
      }
    }));
    samples.push(...results);
  }

  const elapsedSeconds = Math.max(0.001, (monotonicNow() - startedAt) / 1000);
  const successful = samples.filter(sample => sample.ok);
  const totalOutputTokens = successful.reduce((sum, sample) => sum + sample.outputTokens, 0);
  const successRate = successful.length / sampleCount;
  const p10EffectiveOutputTokensPerSecond = percentile(
    successful.map(sample => sample.outputTokens / sample.elapsedSeconds), 0.10
  );
  const aggregateOutputTokensPerSecond = totalOutputTokens / elapsedSeconds;
  const measuredAt = new Date(now()).toISOString();
  const expiresAt = new Date(Date.parse(measuredAt) + BENCHMARK_TTL_MS).toISOString();

  const report = Object.freeze({
    schemaVersion: 1,
    challengeId,
    workerId,
    modelId: model.id,
    modelRevision: model.revision,
    measuredAt,
    expiresAt,
    concurrency,
    requestedCount: sampleCount,
    successfulCount: successful.length,
    failedCount: sampleCount - successful.length,
    successRate,
    aggregateOutputTokensPerSecond,
    p10EffectiveOutputTokensPerSecond,
    elapsedSeconds,
    eligible: successRate >= MIN_SUCCESS_RATE &&
      p10EffectiveOutputTokensPerSecond >= MIN_P10_TOKENS_PER_SECOND
  });

  if (!report.eligible) {
    return { accepted: false, reason: "BENCHMARK_BELOW_CAPACITY_POLICY", report };
  }

  const stored = await adapters.recordBenchmark({
    p_worker_id: workerId,
    p_model_id: model.id,
    p_model_revision: model.revision,
    p_challenge_id: challengeId,
    p_measured_at: measuredAt,
    p_expires_at: expiresAt,
    p_concurrency: concurrency,
    p_success_rate: successRate,
    p_aggregate_output_tokens_per_second: aggregateOutputTokensPerSecond,
    p_p10_effective_output_tokens_per_second: p10EffectiveOutputTokensPerSecond
  });
  if (stored !== true) {
    return { accepted: false, reason: "BENCHMARK_STORE_REJECTED", report };
  }
  return { accepted: true, report };
}

export const NADI_BENCHMARK_POLICY = Object.freeze({
  sampleCount: DEFAULT_SAMPLE_COUNT,
  maxSampleCount: MAX_SAMPLE_COUNT,
  minSuccessRate: MIN_SUCCESS_RATE,
  minP10EffectiveOutputTokensPerSecond: MIN_P10_TOKENS_PER_SECOND,
  benchmarkTtlMs: BENCHMARK_TTL_MS,
  challengeTtlMs: CHALLENGE_TTL_MS
});
