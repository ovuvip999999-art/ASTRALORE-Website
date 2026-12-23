import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_URL = "http://127.0.0.1:8080/v1/chat/completions";
const MAX_CONCURRENCY = 32;
const MAX_REQUESTS = 64;
const MAX_OUTPUT_TOKENS = 512;

function boundedInteger(value, fallback, min, max, name) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    if (value === undefined || value === null || value === "") return fallback;
    throw new RangeError(name + " must be an integer between " + min + " and " + max + ".");
  }
  return parsed;
}

export function resolveBenchmarkEndpoint(rawUrl = DEFAULT_URL, allowRemote = false) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new TypeError("Benchmark endpoint must be a valid URL.");
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError("Benchmark endpoint must not contain credentials, query parameters or fragments.");
  }

  const localHosts = new Set(["localhost", "127.0.0.1", "::1"]);
  const local = localHosts.has(url.hostname);
  if (local) {
    if (!["http:", "https:"].includes(url.protocol)) {
      throw new TypeError("Local benchmark endpoint must use HTTP or HTTPS.");
    }
  } else {
    if (allowRemote !== true) {
      throw new Error("Remote benchmarking is disabled. Set ASTRA_BENCHMARK_ALLOW_REMOTE=true only for a server you own or are authorized to test.");
    }
    if (url.protocol !== "https:") {
      throw new TypeError("Remote benchmark endpoints must use HTTPS.");
    }
  }

  return url.toString();
}

function percentile(sortedValues, fraction) {
  if (sortedValues.length === 0) return null;
  const sorted = [...sortedValues].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(fraction * sorted.length) - 1);
  return sorted[index];
}

async function runOne({ url, apiKey, model, maxTokens, timeoutMs, fetchImpl, requestNumber }) {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (apiKey) headers.Authorization = "Bearer " + apiKey;

  const startedAt = performance.now();
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: "This is a synthetic capacity benchmark. Write a useful, self-contained explanation of how the water cycle works, in several complete paragraphs. Do not mention this benchmark."
          }
        ],
        max_tokens: maxTokens,
        temperature: 0.2,
        stream: false
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) {
      return {
        ok: false,
        requestNumber,
        latencySeconds: (performance.now() - startedAt) / 1000,
        status: response.status,
        error: "HTTP_" + response.status
      };
    }

    const payload = await response.json().catch(() => null);
    const completionTokens = Number(
      payload?.usage?.completion_tokens ?? payload?.usage?.output_tokens
    );
    if (!Number.isSafeInteger(completionTokens) || completionTokens <= 0) {
      return {
        ok: false,
        requestNumber,
        latencySeconds: (performance.now() - startedAt) / 1000,
        status: response.status,
        error: "MISSING_COMPLETION_TOKEN_USAGE"
      };
    }

    const latencySeconds = Math.max(0.001, (performance.now() - startedAt) / 1000);
    return {
      ok: true,
      requestNumber,
      latencySeconds,
      completionTokens,
      outputTokensPerSecond: completionTokens / latencySeconds
    };
  } catch (error) {
    return {
      ok: false,
      requestNumber,
      latencySeconds: Math.max(0, (performance.now() - startedAt) / 1000),
      error: error?.name === "TimeoutError" ? "REQUEST_TIMEOUT" : "REQUEST_FAILED"
    };
  }
}

/**
 * Run a bounded benchmark against one OpenAI-compatible endpoint.
 * The benchmark sends synthetic prompts and never stores response text.
 */
export async function runOpenAiCompatibleBenchmark(options = {}) {
  const url = resolveBenchmarkEndpoint(
    options.url || DEFAULT_URL,
    options.allowRemote === true
  );
  const model = typeof options.model === "string" ? options.model.trim() : "";
  if (!model || model.length > 200) throw new TypeError("A model identifier of 1–200 characters is required.");

  const concurrency = boundedInteger(options.concurrency, 1, 1, MAX_CONCURRENCY, "concurrency");
  const requests = boundedInteger(options.requests, Math.min(MAX_REQUESTS, Math.max(8, concurrency * 3)), concurrency, MAX_REQUESTS, "requests");
  const maxTokens = boundedInteger(options.maxTokens, 128, 16, MAX_OUTPUT_TOKENS, "maxTokens");
  const timeoutMs = boundedInteger(options.timeoutMs, 120_000, 1_000, 300_000, "timeoutMs");
  const apiKey = typeof options.apiKey === "string" ? options.apiKey : "";
  const fetchImpl = options.fetchImpl || fetch;

  const startedAt = performance.now();
  const samples = [];
  for (let offset = 0; offset < requests; offset += concurrency) {
    const batchSize = Math.min(concurrency, requests - offset);
    const batch = await Promise.all(
      Array.from({ length: batchSize }, (_, index) => runOne({
        url,
        apiKey,
        model,
        maxTokens,
        timeoutMs,
        fetchImpl,
        requestNumber: offset + index + 1
      }))
    );
    samples.push(...batch);
  }
  const elapsedSeconds = Math.max(0.001, (performance.now() - startedAt) / 1000);
  const successful = samples.filter(sample => sample.ok);
  const failed = samples.filter(sample => !sample.ok);
  const totalOutputTokens = successful.reduce((sum, sample) => sum + sample.completionTokens, 0);
  const requestSpeeds = successful.map(sample => sample.outputTokensPerSecond);
  const latencies = successful.map(sample => sample.latencySeconds);
  const successRate = successful.length / samples.length;

  return {
    schemaVersion: 1,
    model,
    hardware: typeof options.hardware === "string" ? options.hardware.trim().slice(0, 160) : "unspecified",
    measuredAt: new Date().toISOString(),
    concurrency,
    requestedCount: requests,
    successfulCount: successful.length,
    failedCount: failed.length,
    successRate,
    elapsedSeconds,
    totalOutputTokens,
    aggregateOutputTokensPerSecond: totalOutputTokens / elapsedSeconds,
    p10EffectiveOutputTokensPerSecond: percentile(requestSpeeds, 0.10),
    p50LatencySeconds: percentile(latencies, 0.50),
    p95LatencySeconds: percentile(latencies, 0.95),
    samples,
    failures: failed.map(({ requestNumber, status, error }) => ({ requestNumber, status: status ?? null, error }))
  };
}

async function main() {
  const url = resolveBenchmarkEndpoint(
    process.env.ASTRA_BENCHMARK_API_URL || DEFAULT_URL,
    process.env.ASTRA_BENCHMARK_ALLOW_REMOTE === "true"
  );
  const result = await runOpenAiCompatibleBenchmark({
    url,
    allowRemote: process.env.ASTRA_BENCHMARK_ALLOW_REMOTE === "true",
    apiKey: process.env.ASTRA_BENCHMARK_API_KEY || "",
    model: process.env.ASTRA_BENCHMARK_MODEL || "",
    hardware: process.env.ASTRA_BENCHMARK_HARDWARE || "unspecified",
    concurrency: process.env.ASTRA_BENCHMARK_CONCURRENCY,
    requests: process.env.ASTRA_BENCHMARK_REQUESTS,
    maxTokens: process.env.ASTRA_BENCHMARK_MAX_TOKENS,
    timeoutMs: process.env.ASTRA_BENCHMARK_TIMEOUT_MS
  });

  const outputPath = process.env.ASTRA_BENCHMARK_OUTPUT_PATH;
  if (outputPath) {
    const resolvedPath = path.resolve(outputPath);
    await mkdir(path.dirname(resolvedPath), { recursive: true });
    await writeFile(resolvedPath, JSON.stringify(result, null, 2) + "\n", { mode: 0o600 });
    console.log("Benchmark artifact saved:", resolvedPath);
  }

  console.log(JSON.stringify(result, null, 2));
  if (result.successRate < 0.99) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error("ASTRA capacity benchmark failed:", error.message);
    process.exitCode = 1;
  });
}
