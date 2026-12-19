const baseUrl = (process.env.ASTRA_LLM_API_URL || "http://127.0.0.1:8080/v1/chat/completions").trim();
const apiKey = process.env.ASTRA_LLM_API_KEY;
const model = process.env.ASTRA_LLM_MODEL || process.env.ASTRA_MODEL_ALIAS || "astra-text-model";
const requestedRuns = Number(process.env.ASTRA_BENCHMARK_RUNS || 3);
const runs = Number.isInteger(requestedRuns) ? Math.min(10, Math.max(1, requestedRuns)) : 3;

if (!apiKey || apiKey.length < 16) throw new Error("Set ASTRA_LLM_API_KEY to the local model-server token.");
const endpoint = new URL(baseUrl);
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && loopback.has(endpoint.hostname))) throw new Error("Remote benchmark endpoints must use HTTPS.");
if (!endpoint.pathname.endsWith("/v1/chat/completions")) throw new Error("ASTRA_LLM_API_URL must end in /v1/chat/completions.");

const prompts = [
  "Explain the difference between a queue and a worker in two concise sentences.",
  "Write a JavaScript function that validates a positive integer and explain its edge cases.",
  "Return a JSON object with keys task, steps, and risk for building a simple calculator app."
];
const results = [];
for (let index = 0; index < runs; index += 1) {
  const started = performance.now();
  const response = await fetch(baseUrl, {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: prompts[index % prompts.length] }], max_tokens: 192, temperature: 0.1, stream: false }),
    signal: AbortSignal.timeout(120000)
  });
  if (!response.ok) throw new Error("Benchmark request " + (index + 1) + " returned HTTP " + response.status + ".");
  const payload = await response.json();
  const answer = payload?.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) throw new Error("Benchmark request " + (index + 1) + " returned no text.");
  const elapsedMs = Math.round(performance.now() - started);
  const tokens = Number(payload?.usage?.completion_tokens) || null;
  results.push({ request: index + 1, elapsed_ms: elapsedMs, completion_tokens: tokens });
  console.log("Request " + (index + 1) + ": " + elapsedMs + " ms" + (tokens ? ", " + tokens + " completion tokens" : ""));
}
const latencies = results.map(item => item.elapsed_ms).sort((a, b) => a - b);
const tokenRuns = results.filter(item => item.completion_tokens);
const totalTokens = tokenRuns.reduce((sum, item) => sum + item.completion_tokens, 0);
const totalSeconds = results.reduce((sum, item) => sum + item.elapsed_ms, 0) / 1000;
console.log(JSON.stringify({ model, runs, concurrency: 1, average_latency_ms: Math.round(results.reduce((sum, item) => sum + item.elapsed_ms, 0) / runs), p95_latency_ms: latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)], aggregate_completion_tokens_per_second: tokenRuns.length ? Number((totalTokens / totalSeconds).toFixed(2)) : null, note: "Sequential local benchmark only; not a multi-user capacity or production load test." }, null, 2));