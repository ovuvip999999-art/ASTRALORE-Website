const DEFAULT_CLOUDFLARE_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";
const GROQ_CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions";
const REQUEST_TIMEOUT_MS = 120000;

const CIRCUIT_FAILURE_THRESHOLD = 2;
const CIRCUIT_COOLDOWN_MS = 30_000;
const providerCircuits = new Map();

function circuitFor(provider) {
  let state = providerCircuits.get(provider);
  if (!state) {
    state = { failures: 0, openUntil: 0 };
    providerCircuits.set(provider, state);
  }
  return state;
}

function providerCircuitOpen(provider, now = Date.now()) {
  return circuitFor(provider).openUntil > now;
}

function recordProviderSuccess(provider) {
  providerCircuits.set(provider, { failures: 0, openUntil: 0 });
}

function recordProviderFailure(provider, error, now = Date.now()) {
  const status = Number(error?.status || 0);
  // Authentication/configuration errors need operator correction, not cooldown retries.
  if (!(status === 429 || status >= 500 || !status)) return;
  const state = circuitFor(provider);
  state.failures += 1;
  if (state.failures >= CIRCUIT_FAILURE_THRESHOLD) {
    state.openUntil = now + CIRCUIT_COOLDOWN_MS;
  }
}

/** Test/diagnostic hook; returns no credentials or endpoint data. */
export function resetAstraProviderCircuits() {
  providerCircuits.clear();
}

function readEndpoint(env, prefix, label) {
  const raw = typeof env?.[prefix + "_API_URL"] === "string" ? env[prefix + "_API_URL"].trim() : "";
  if (!raw) return null;
  let url;
  try { url = new URL(raw); }
  catch { throw new Error(label + " API URL must be a valid HTTPS chat-completions endpoint."); }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error(label + " endpoint must use HTTPS and must not embed credentials in its URL.");
  }
  const apiKey = env?.[prefix + "_API_KEY"];
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error(prefix + "_API_KEY is required when " + prefix + "_API_URL is configured.");
  }
  return {
    url: url.toString(),
    apiKey,
    model: typeof env?.[prefix + "_MODEL"] === "string" && env[prefix + "_MODEL"].trim()
      ? env[prefix + "_MODEL"].trim()
      : null,
    provider: prefix === "ASTRA_LLM" ? "astra-primary-private" : "astra-secondary-private"
  };
}

function readGroqEndpoint(env) {
  const apiKey = typeof env?.ASTRA_GROQ_API_KEY === "string" ? env.ASTRA_GROQ_API_KEY.trim() : "";
  if (!apiKey) return null;
  return {
    url: GROQ_CHAT_COMPLETIONS_URL,
    apiKey,
    model: typeof env?.ASTRA_GROQ_MODEL === "string" && env.ASTRA_GROQ_MODEL.trim()
      ? env.ASTRA_GROQ_MODEL.trim()
      : DEFAULT_GROQ_MODEL,
    provider: "groq-free"
  };
}

function buildRequestBody(input, model) {
  return {
    model,
    messages: Array.isArray(input?.messages) ? input.messages : [],
    max_tokens: Number.isFinite(input?.max_tokens) ? input.max_tokens : 2048,
    temperature: Number.isFinite(input?.temperature) ? input.temperature : 0.1,
    stream: input?.stream === true
  };
}

async function callPrivateEndpoint(endpoint, input, defaultModel, fetchImpl) {
  const body = buildRequestBody(input, endpoint.model || defaultModel);
  let response;
  try {
    response = await fetchImpl(endpoint.url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + endpoint.apiKey,
        "Content-Type": "application/json",
        Accept: body.stream ? "text/event-stream" : "application/json"
      },
      body: JSON.stringify(body),
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        : undefined
    });
  } catch (cause) {
    const error = new Error("ASTRA's " + endpoint.provider + " model endpoint could not be reached.");
    error.code = "ASTRA_MODEL_ENDPOINT_UNREACHABLE";
    error.status = 503;
    error.cause = cause;
    throw error;
  }

  if (!response.ok) {
    const error = new Error("ASTRA's " + endpoint.provider + " endpoint returned HTTP " + response.status + ".");
    error.code = "ASTRA_MODEL_ENDPOINT_HTTP_" + response.status;
    error.status = response.status;
    throw error;
  }
  if (body.stream) {
    if (!response.body) {
      const error = new Error("ASTRA model endpoint returned no streaming body.");
      error.code = "ASTRA_MODEL_ENDPOINT_EMPTY_STREAM";
      error.status = 502;
      throw error;
    }
    return response.body;
  }

  let payload;
  try { payload = await response.json(); }
  catch {
    const error = new Error("ASTRA model endpoint returned invalid JSON.");
    error.code = "ASTRA_MODEL_ENDPOINT_INVALID_JSON";
    error.status = 502;
    throw error;
  }
  const content = payload?.choices?.[0]?.message?.content ??
    payload?.choices?.[0]?.text ??
    payload?.response;
  if (typeof content !== "string" || !content.trim()) {
    const error = new Error("ASTRA model endpoint returned no assistant content.");
    error.code = "ASTRA_MODEL_ENDPOINT_EMPTY_RESPONSE";
    error.status = 502;
    throw error;
  }
  return { response: content, provider: endpoint.provider, model: payload?.model || body.model };
}

/**
 * Provider-neutral inference adapter.
 * Order: ASTRA-owned private primary, private secondary, optional Groq free tier,
 * then Workers AI only when explicitly opted in. No provider is silently enabled.
 */
export async function runAstraModel({
  env,
  model = DEFAULT_CLOUDFLARE_MODEL,
  input,
  fetchImpl = fetch
}) {
  const primary = readEndpoint(env, "ASTRA_LLM", "ASTRA primary");
  const secondary = readEndpoint(env, "ASTRA_LLM_FALLBACK", "ASTRA secondary");
  const groq = readGroqEndpoint(env);
  const endpoints = [primary, secondary, groq].filter(Boolean);
  const errors = [];

  for (const endpoint of endpoints) {
    if (providerCircuitOpen(endpoint.provider)) {
      errors.push({ provider: endpoint.provider, code: "ASTRA_PROVIDER_CIRCUIT_OPEN", status: 503 });
      continue;
    }
    try {
      const result = await callPrivateEndpoint(endpoint, input, model, fetchImpl);
      recordProviderSuccess(endpoint.provider);
      return result;
    } catch (error) {
      recordProviderFailure(endpoint.provider, error);
      errors.push({ provider: endpoint.provider, code: error?.code || "ASTRA_MODEL_PROVIDER_ERROR", status: error?.status || 503 });
    }
  }

  const allowWorkersFallback = env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === true ||
    env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === "true";

  // Workers AI is never selected implicitly, including when no other provider exists.
  if (allowWorkersFallback && typeof env?.AI?.run === "function") {
    try {
      const result = await env.AI.run(model, input);
      if (input?.stream === true) return result;
      return { ...result, provider: "cloudflare-workers-ai", model };
    } catch (error) {
      errors.push({ provider: "cloudflare-workers-ai", code: error?.code || "WORKERS_AI_PROVIDER_ERROR", status: error?.status || 503 });
    }
  }

  if (errors.length) {
    const error = new Error("All configured ASTRA model providers failed. No request was sent to an unconfigured provider.");
    error.code = "ASTRA_ALL_MODEL_PROVIDERS_FAILED";
    error.status = 503;
    error.providerErrors = errors;
    throw error;
  }

  const error = new Error("No ASTRA model provider is configured. Configure a private model endpoint or ASTRA_GROQ_API_KEY. Workers AI requires explicit opt-in.");
  error.code = "ASTRA_MODEL_PROVIDER_NOT_CONFIGURED";
  error.status = 503;
  throw error;
}

export function hasAstraModelProvider(env) {
  const allowWorkersFallback = env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === true ||
    env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === "true";
  return Boolean(
    (typeof env?.ASTRA_LLM_API_URL === "string" && env.ASTRA_LLM_API_URL.trim()) ||
    (typeof env?.ASTRA_LLM_FALLBACK_API_URL === "string" && env.ASTRA_LLM_FALLBACK_API_URL.trim()) ||
    (typeof env?.ASTRA_GROQ_API_KEY === "string" && env.ASTRA_GROQ_API_KEY.trim()) ||
    (allowWorkersFallback && typeof env?.AI?.run === "function")
  );
}

/** Call signature compatible with the existing Workers AI binding. */
export function runAstraModelCall(env, model, input, options = {}) {
  return runAstraModel({ env, model, input, fetchImpl: options.fetchImpl || fetch });
}

/** Safe operational view: never returns endpoint URLs, API keys, or user data. */
export function getAstraModelProviderStatus(env, now = Date.now()) {
  const primaryConfigured = Boolean(env?.ASTRA_LLM_API_URL);
  const secondaryConfigured = Boolean(env?.ASTRA_LLM_FALLBACK_API_URL);
  const groqConfigured = typeof env?.ASTRA_GROQ_API_KEY === "string" && Boolean(env.ASTRA_GROQ_API_KEY.trim());
  const workersConfigured = typeof env?.AI?.run === "function";
  const workersFallbackEnabled = env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === true ||
    env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === "true";
  const circuitStatus = provider => {
    const state = providerCircuits.get(provider);
    const remainingMs = Math.max(0, Number(state?.openUntil || 0) - now);
    return {
      state: remainingMs > 0 ? "open" : "closed",
      cooldownSeconds: Math.ceil(remainingMs / 1000)
    };
  };
  const providerMode = primaryConfigured || secondaryConfigured
    ? "private-first"
    : groqConfigured
      ? "groq-free"
      : workersConfigured && workersFallbackEnabled
        ? "workers-ai-explicit-fallback"
        : "unconfigured";
  return {
    primary: primaryConfigured ? "configured" : "not-configured",
    primaryCircuit: circuitStatus("astra-primary-private"),
    secondary: secondaryConfigured ? "configured" : "not-configured",
    secondaryCircuit: circuitStatus("astra-secondary-private"),
    groq: groqConfigured ? "configured" : "not-configured",
    groqCircuit: circuitStatus("groq-free"),
    workersAi: workersConfigured ? "configured" : "not-configured",
    workersAiFallbackEnabled: workersFallbackEnabled,
    providerMode
  };
}
