export const ASTRA_CAPACITY_TARGETS = Object.freeze({
  connectedUsers: 10_000,
  concurrentGenerations: 1_000,
  outputTokensPerSecondPerGeneration: 10,
  headroomMultiplier: 1.25
});

const MIN_SUCCESS_RATE = 0.99;

function positiveNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new TypeError(label + " must be a positive finite number.");
  }
  return number;
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new TypeError(label + " must be a positive integer.");
  }
  return number;
}

export function percentile(values, percentileValue) {
  if (!Array.isArray(values) || values.length === 0) return null;
  if (!Number.isFinite(percentileValue) || percentileValue < 0 || percentileValue > 100) {
    throw new RangeError("percentileValue must be between 0 and 100.");
  }
  const sorted = values.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const index = Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1);
  return sorted[index];
}

/**
 * Estimate identical workers required from a measured per-worker benchmark.
 * This is a planning calculation, not a capacity guarantee.
 */
export function calculateCapacityPlan(benchmark, overrides = {}) {
  if (!benchmark || typeof benchmark !== "object" || Array.isArray(benchmark)) {
    throw new TypeError("A benchmark artifact is required.");
  }

  const connectedUsers = positiveInteger(
    overrides.connectedUsers ?? ASTRA_CAPACITY_TARGETS.connectedUsers,
    "connectedUsers"
  );
  const concurrentGenerations = positiveInteger(
    overrides.concurrentGenerations ?? ASTRA_CAPACITY_TARGETS.concurrentGenerations,
    "concurrentGenerations"
  );
  const perGenerationTokensPerSecond = positiveNumber(
    overrides.outputTokensPerSecondPerGeneration ?? ASTRA_CAPACITY_TARGETS.outputTokensPerSecondPerGeneration,
    "outputTokensPerSecondPerGeneration"
  );
  const headroomMultiplier = positiveNumber(
    overrides.headroomMultiplier ?? ASTRA_CAPACITY_TARGETS.headroomMultiplier,
    "headroomMultiplier"
  );
  if (headroomMultiplier < 1 || headroomMultiplier > 3) {
    throw new RangeError("headroomMultiplier must be between 1 and 3.");
  }

  const workerConcurrency = positiveInteger(benchmark.concurrency, "benchmark.concurrency");
  const aggregateTokensPerSecond = positiveNumber(
    benchmark.aggregateOutputTokensPerSecond,
    "benchmark.aggregateOutputTokensPerSecond"
  );
  const p10EffectiveOutputTokensPerSecond = positiveNumber(
    benchmark.p10EffectiveOutputTokensPerSecond,
    "benchmark.p10EffectiveOutputTokensPerSecond"
  );
  const successRate = Number(benchmark.successRate);
  if (!Number.isFinite(successRate) || successRate < 0 || successRate > 1) {
    throw new TypeError("benchmark.successRate must be between 0 and 1.");
  }

  const base = {
    model: typeof benchmark.model === "string" ? benchmark.model : "unknown",
    hardware: typeof benchmark.hardware === "string" ? benchmark.hardware : "unspecified",
    target: {
      connectedUsers,
      concurrentGenerations,
      outputTokensPerSecondPerGeneration: perGenerationTokensPerSecond,
      aggregateOutputTokensPerSecond: concurrentGenerations * perGenerationTokensPerSecond,
      headroomMultiplier,
      aggregateOutputTokensPerSecondWithHeadroom:
        concurrentGenerations * perGenerationTokensPerSecond * headroomMultiplier
    },
    measuredWorker: {
      concurrency: workerConcurrency,
      aggregateOutputTokensPerSecond: aggregateTokensPerSecond,
      p10EffectiveOutputTokensPerSecond,
      successRate
    },
    connectedSessionCapacityMeasured: false,
    streamingCapacityMeasured: false
  };

  if (successRate < MIN_SUCCESS_RATE) {
    return {
      ...base,
      eligible: false,
      status: "benchmark_reliability_below_threshold",
      reason: "At least 99% of benchmark requests must succeed before using its throughput for fleet sizing."
    };
  }

  if (p10EffectiveOutputTokensPerSecond < perGenerationTokensPerSecond) {
    return {
      ...base,
      eligible: false,
      status: "per_generation_speed_below_target",
      reason: "The measured p10 generation speed is below the required per-generation effective response-throughput target."
    };
  }

  const workersForConcurrency = Math.ceil(
    (concurrentGenerations * headroomMultiplier) / workerConcurrency
  );
  const workersForThroughput = Math.ceil(
    (concurrentGenerations * perGenerationTokensPerSecond * headroomMultiplier) /
    aggregateTokensPerSecond
  );
  const requiredWorkers = Math.max(workersForConcurrency, workersForThroughput);

  return {
    ...base,
    eligible: true,
    status: "estimated_from_measured_single_worker",
    requiredWorkers,
    workersForConcurrency,
    workersForThroughput,
    estimatedConcurrentGenerationSlots: requiredWorkers * workerConcurrency,
    estimatedAggregateOutputTokensPerSecond: requiredWorkers * aggregateTokensPerSecond,
    note: "Estimate assumes workers are independent and performance scales linearly. Validate with a multi-worker sustained load test before relying on this number."
  };
}
