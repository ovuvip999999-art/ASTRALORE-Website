const DEFAULT_CLOUDFLARE_MODEL = "@cf/google/gemma-4-26b-a4b-it";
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
    const backoffMs = Math.min(300_000, CIRCUIT_COOLDOWN_MS * (2 ** Math.min(4, state.failures - CIRCUIT_FAILURE_THRESHOLD)));
    state.openUntil = now + Math.max(backoffMs, Number(error?.retryAfterMs) || 0);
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
    provider: prefix === "ASTRA_LLM" ? "astra-primary-private" :
      prefix === "ASTRA_LLM_FALLBACK" ? "astra-secondary-private" :
      prefix === "ASTRA_NOVA" ? "astra-nova-v2" : "astra-private"
  };
}

function buildRequestBody(input, model, preserveExtensions = false) {
  // Nova receives the complete ASTRA generation contract. Legacy private
  // endpoints keep their historical body shape to avoid compatibility changes.
  return {
    ...(preserveExtensions && input && typeof input === "object" && !Array.isArray(input) ? input : {}),
    model,
    messages: Array.isArray(input?.messages) ? input.messages : [],
    max_tokens: Number.isFinite(input?.max_tokens) ? input.max_tokens : 2048,
    temperature: Number.isFinite(input?.temperature) ? input.temperature : 0.1,
    stream: input?.stream === true
  };
}

const WORKERS_AI_ERROR_CODES = {
  "3036": { code: "WORKERS_AI_DAILY_ALLOCATION_EXHAUSTED", status: 429, reason: "daily_free_allocation_exhausted" },
  "3040": { code: "WORKERS_AI_OUT_OF_CAPACITY", status: 429, reason: "out_of_capacity" },
  "5035": { code: "WORKERS_AI_PAID_PLAN_REQUIRED", status: 403, reason: "paid_plan_required" },
  "3023": { code: "WORKERS_AI_ACCOUNT_BLOCKED", status: 403, reason: "account_blocked" },
  "5018": { code: "WORKERS_AI_MODEL_ACCESS_DENIED", status: 403, reason: "model_access_denied" },
  "3041": { code: "WORKERS_AI_MODEL_ACCESS_DENIED", status: 403, reason: "model_access_denied" },
  "5016": { code: "WORKERS_AI_MODEL_AGREEMENT_REQUIRED", status: 403, reason: "model_agreement_required" },
  "5007": { code: "WORKERS_AI_MODEL_NOT_FOUND", status: 400, reason: "model_not_found" },
  "3042": { code: "WORKERS_AI_MODEL_NOT_FOUND", status: 404, reason: "model_not_found" },
  "5028": { code: "WORKERS_AI_MODEL_DEPRECATED", status: 410, reason: "model_deprecated" },
  "3007": { code: "WORKERS_AI_TIMEOUT", status: 408, reason: "provider_timeout" },
  "3008": { code: "WORKERS_AI_ABORTED", status: 408, reason: "provider_aborted" },
  "3006": { code: "WORKERS_AI_REQUEST_TOO_LARGE", status: 413, reason: "request_too_large" },
  "3003": { code: "WORKERS_AI_INCOMPLETE_REQUEST", status: 400, reason: "incomplete_request" }
};

function workersAiProviderFailure(error, model) {
  // Inspect only the thrown error text for known Cloudflare error signatures.
  // Never add raw provider messages, prompts, response bodies, or credentials to logs.
  const message = [
    error?.message,
    error?.cause?.message,
    error?.cause?.error?.message
  ].filter(value => typeof value === "string").join(" ").slice(0, 1200);
  const codeMatch = message.match(/(?:\b(?:internal\s+)?(?:error|code)\s*[:=# ]+)?\b(\d{4})\b/i);
  const rawCode = error?.code ?? error?.cause?.code;
  const internalCode = codeMatch?.[1] || (/^\d{4}$/.test(String(rawCode ?? "")) ? String(rawCode) : null);
  const known = internalCode ? WORKERS_AI_ERROR_CODES[internalCode] : null;
  const lower = message.toLowerCase();
  let reason = known?.reason || null;
  if (!reason && /daily free allocation|used up.*\bneurons\b|\bneurons\b.*allocation|quota.*exhausted/i.test(lower)) reason = "daily_free_allocation_exhausted";
  if (!reason && /capacity temporarily exceeded|out of capacity|capacity (?:is )?temporarily unavailable/i.test(lower)) reason = "out_of_capacity";
  if (!reason && /requires? a workers paid plan|workers paid plan required/i.test(lower)) reason = "paid_plan_required";
  if (!reason && /account blocked|service unavailable for account/i.test(lower)) reason = "account_blocked";
  if (!reason && /no such model|invalid model id|model .* not found/i.test(lower)) reason = "model_not_found";
  if (!reason && /model agreement|terms.*not.*accepted/i.test(lower)) reason = "model_agreement_required";
  if (!reason && /not allowed to access this model|model access denied/i.test(lower)) reason = "model_access_denied";
  if (!reason && /timed? ?out|timeout/i.test(lower)) reason = "provider_timeout";
  if (!reason && /aborted|aborterror/i.test(lower)) reason = "provider_aborted";
  if (!reason && /request too large|payload too large/i.test(lower)) reason = "request_too_large";
  const categoryStatus = {
    daily_free_allocation_exhausted: 429, out_of_capacity: 429,
    paid_plan_required: 403, account_blocked: 403,
    model_not_found: 400, model_agreement_required: 403,
    model_access_denied: 403, provider_timeout: 408,
    provider_aborted: 408, request_too_large: 413
  };
  const rawStatus = Number(error?.status ?? error?.cause?.status);
  const status = known?.status ?? categoryStatus[reason] ??
    (Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : null);
  const safeRawCode = rawCode == null ? null : String(rawCode).replace(/[^A-Z0-9_-]/gi, "").slice(0, 80);
  const categoryCode = reason ? "WORKERS_AI_" + reason.toUpperCase() : null;
  return {
    provider: "cloudflare-workers-ai",
    model,
    code: known?.code || categoryCode || safeRawCode || "WORKERS_AI_PROVIDER_ERROR",
    status,
    ...(reason ? { reason } : {}),
    ...(internalCode ? { internalCode } : {})
  };
}

async function callPrivateEndpoint(endpoint, input, defaultModel, fetchImpl, timeoutMs = REQUEST_TIMEOUT_MS) {
  const body = buildRequestBody(input, endpoint.model || defaultModel, endpoint.provider === "astra-nova-v2");
  let response;
  const requestController = typeof AbortController === "function" ? new AbortController() : null;
  const requestTimeout = requestController
    ? setTimeout(() => requestController.abort(new Error("ASTRA model endpoint connection timed out.")), timeoutMs)
    : null;
  const clearRequestTimeout = () => {
    if (requestTimeout !== null) clearTimeout(requestTimeout);
  };
  try {
    response = await fetchImpl(endpoint.url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + endpoint.apiKey,
        "Content-Type": "application/json",
        Accept: body.stream ? "text/event-stream" : "application/json"
      },
      body: JSON.stringify(body),
      signal: requestController?.signal
    });
  } catch (cause) {
    clearRequestTimeout();
    const error = new Error("ASTRA's " + endpoint.provider + " model endpoint could not be reached.");
    error.code = "ASTRA_MODEL_ENDPOINT_UNREACHABLE";
    error.status = 503;
    error.cause = cause;
    throw error;
  }

  if (!response.ok) {
    clearRequestTimeout();
    const error = new Error("ASTRA's " + endpoint.provider + " endpoint returned HTTP " + response.status + ".");
    error.code = "ASTRA_MODEL_ENDPOINT_HTTP_" + response.status;
    error.status = response.status;
    const retryAfter = response.headers.get("retry-after");
    if (retryAfter) {
      const seconds = Number(retryAfter);
      const dateDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
      if (Number.isFinite(dateDelay) && dateDelay > 0) error.retryAfterMs = Math.min(300_000, dateDelay);
    }
    throw error;
  }
  if (body.stream) {
    // The connection deadline protects response-header establishment only.
    // Once streaming begins, the chat layer enforces an idle-read timeout;
    // a total fetch deadline would abort healthy long generations mid-stream.
    clearRequestTimeout();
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
  } finally {
    clearRequestTimeout();
  }
  const content = payload?.choices?.[0]?.message?.content ??
    payload?.choices?.[0]?.text ??
    payload?.response;
  const message = payload?.choices?.[0]?.message;
  const hasToolCalls = Array.isArray(message?.tool_calls) && message.tool_calls.length > 0;
  if ((typeof content !== "string" || !content.trim()) && !hasToolCalls) {
    const error = new Error("ASTRA model endpoint returned no assistant content or tool calls.");
    error.code = "ASTRA_MODEL_ENDPOINT_EMPTY_RESPONSE";
    error.status = 502;
    throw error;
  }
  // Keep structured provider output (tool calls, usage, finish reason, and
  // metadata) while exposing the legacy ASTRA response field.
  return { ...payload, response: typeof content === "string" ? content : "", provider: endpoint.provider, model: payload?.model || body.model };
}

/**
 * Provider-neutral inference adapter.
 * ASTRA-owned private endpoints are tried first. A second independently hosted
 * endpoint can fail over the primary. Workers AI is used only when explicitly
 * enabled as a fallback, or when no private endpoint is configured (legacy dev).
 */
async function runAstraLegacyModel({
  env,
  model = DEFAULT_CLOUDFLARE_MODEL,
  input,
  fetchImpl = fetch,
  timeoutMs = REQUEST_TIMEOUT_MS
}) {
  const taskProfile = classifyAstraModelTask(input);
  const selectedModel = selectAstraModelForTask(env, taskProfile, model);
  const primary = readEndpoint(env, "ASTRA_LLM", "ASTRA primary");
  const secondary = readEndpoint(env, "ASTRA_LLM_FALLBACK", "ASTRA secondary");
  if (primary && selectedModel !== model) primary.model = selectedModel;
  const endpoints = [primary, secondary].filter(Boolean);
  const errors = [];

  for (const endpoint of endpoints) {
    if (providerCircuitOpen(endpoint.provider)) {
      errors.push({ provider: endpoint.provider, code: "ASTRA_PROVIDER_CIRCUIT_OPEN", status: 503 });
      continue;
    }
    try {
      const result = await callPrivateEndpoint(endpoint, input, selectedModel, fetchImpl, timeoutMs);
      recordProviderSuccess(endpoint.provider);
      return result;
    } catch (error) {
      recordProviderFailure(endpoint.provider, error);
      errors.push({ provider: endpoint.provider, code: error?.code || "ASTRA_MODEL_PROVIDER_ERROR", status: error?.status || 503 });
    }
  }

  const allowWorkersFallback = env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === true ||
    env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === "true";
  const shouldUseWorkers = typeof env?.AI?.run === "function" &&
    (endpoints.length === 0 || allowWorkersFallback);

  if (shouldUseWorkers) {
    try {
      const result = await env.AI.run(selectedModel, input);
      if (input?.stream === true) return result;
      return { ...result, provider: "cloudflare-workers-ai", model: selectedModel };
    } catch (error) {
      errors.push(workersAiProviderFailure(error, selectedModel));
    }
  }

  if (errors.length) {
    // Preserve only provider identity, machine-readable code, and HTTP status.
    // Never copy provider response bodies, prompts, credentials, or endpoint URLs
    // into the top-level error message or operational logs.
    const summary = errors.map(item => {
      const code = String(item.code || "UNKNOWN").replace(/[^A-Z0-9_-]/gi, "").slice(0, 80);
      const status = Number.isInteger(item.status) ? String(item.status) : "unknown";
      const model = item.model ? " model=" + String(item.model).replace(/[^A-Z0-9@._/-]/gi, "").slice(0, 120) : "";
      const reason = item.reason ? " reason=" + String(item.reason).replace(/[^A-Z0-9_-]/gi, "").slice(0, 80) : "";
      const internalCode = item.internalCode ? " internalCode=" + String(item.internalCode).replace(/[^0-9]/g, "").slice(0, 8) : "";
      return item.provider + " code=" + code + " status=" + status + model + reason + internalCode;
    }).join("; ");
    const error = new Error("All configured ASTRA model providers failed (" + summary + "). No request was sent to an unconfigured provider.");
    error.code = "ASTRA_ALL_MODEL_PROVIDERS_FAILED";
    error.status = 503;
    error.providerErrors = errors;
    throw error;
  }

  const error = new Error("No ASTRA model provider is configured. Configure an ASTRA private model endpoint or a development AI binding.");
  error.code = "ASTRA_MODEL_PROVIDER_NOT_CONFIGURED";
  error.status = 503;
  throw error;
}


function configuredModelProvider(env) {
  const value = typeof env?.ASTRA_MODEL_PROVIDER === "string"
    ? env.ASTRA_MODEL_PROVIDER.trim().toLowerCase()
    : "";
  if (!value || value === "legacy") return "legacy";
  if (value === "cloudflare-workers-ai" || value === "workers-ai") return "cloudflare-workers-ai";
  if (value === "nova-v2" || value === "astra-nova-v2") return "nova-v2";
  const error = new Error("ASTRA_MODEL_PROVIDER must be legacy, cloudflare-workers-ai, or nova-v2.");
  error.code = "ASTRA_MODEL_PROVIDER_INVALID";
  error.status = 500;
  throw error;
}

function configuredFallbackProvider(env, selectedProvider) {
  const value = typeof env?.ASTRA_MODEL_FALLBACK_PROVIDER === "string"
    ? env.ASTRA_MODEL_FALLBACK_PROVIDER.trim().toLowerCase()
    : "";
  if (!value) return null;
  const normalized = value === "workers-ai" ? "cloudflare-workers-ai" :
    value === "astra-nova-v2" ? "nova-v2" : value;
  if (!["cloudflare-workers-ai", "nova-v2"].includes(normalized) || normalized === selectedProvider) {
    const error = new Error("ASTRA_MODEL_FALLBACK_PROVIDER must name the other configured model provider.");
    error.code = "ASTRA_MODEL_FALLBACK_INVALID";
    error.status = 500;
    throw error;
  }
  return normalized;
}

export function selectAstraNovaModelForTask(env, profile, defaultModel = "") {
  const key = profile?.task === "research" ? "ASTRA_NOVA_MODEL_RESEARCH" :
    profile?.task === "coding" ? "ASTRA_NOVA_MODEL_CODE" :
    profile?.task === "reasoning" ? "ASTRA_NOVA_MODEL_REASONING" :
    profile?.task === "fast" ? "ASTRA_NOVA_MODEL_FAST" : "";
  const configured = key && typeof env?.[key] === "string" ? env[key].trim() : "";
  return configured || (typeof env?.ASTRA_NOVA_MODEL === "string" && env.ASTRA_NOVA_MODEL.trim()
    ? env.ASTRA_NOVA_MODEL.trim()
    : defaultModel);
}

async function invokeNovaV2({ env, model, input, fetchImpl, timeoutMs }) {
  const endpoint = readEndpoint(env, "ASTRA_NOVA", "ASTRA Nova V2");
  if (!endpoint) {
    const error = new Error("ASTRA Nova V2 is not configured. Set ASTRA_NOVA_API_URL and ASTRA_NOVA_API_KEY on the preview Worker.");
    error.code = "ASTRA_NOVA_NOT_CONFIGURED";
    error.status = 503;
    throw error;
  }
  const profile = classifyAstraModelTask(input);
  // Never leak a Cloudflare model ID or a made-up placeholder into Nova.
  endpoint.model = selectAstraNovaModelForTask(env, profile, endpoint.model || "");
  if (!endpoint.model) {
    const error = new Error("ASTRA Nova V2 requires ASTRA_NOVA_MODEL or a task-specific ASTRA_NOVA_MODEL_* setting.");
    error.code = "ASTRA_NOVA_MODEL_NOT_CONFIGURED";
    error.status = 503;
    throw error;
  }
  if (providerCircuitOpen(endpoint.provider)) {
    const error = new Error("ASTRA Nova V2 is temporarily unavailable.");
    error.code = "ASTRA_PROVIDER_CIRCUIT_OPEN";
    error.status = 503;
    throw error;
  }
  try {
    const result = await callPrivateEndpoint(endpoint, input, endpoint.model, fetchImpl, timeoutMs);
    recordProviderSuccess(endpoint.provider);
    return result;
  } catch (error) {
    recordProviderFailure(endpoint.provider, error);
    throw error;
  }
}

async function invokeWorkersAi({ env, model, input }) {
  if (typeof env?.AI?.run !== "function") {
    const error = new Error("Cloudflare Workers AI is not configured on this Worker.");
    error.code = "WORKERS_AI_NOT_CONFIGURED";
    error.status = 503;
    throw error;
  }
  try {
    const result = await env.AI.run(model, input);
    if (input?.stream === true) return result;
    return { ...result, provider: "cloudflare-workers-ai", model };
  } catch (error) {
    const failure = workersAiProviderFailure(error, model);
    const normalized = new Error("Cloudflare Workers AI request failed (" + failure.code + ").");
    normalized.code = failure.code;
    normalized.status = failure.status || 503;
    normalized.providerFailure = failure;
    throw normalized;
  }
}

/**
 * Explicit two-model route. The legacy route remains the default until an
 * operator opts into a named provider, so existing preview/production behavior
 * is unchanged. Fallback is opt-in and can occur only before a stream is returned.
 */
export async function runAstraModel(args) {
  const env = args?.env;
  const selectedProvider = configuredModelProvider(env);
  if (selectedProvider === "legacy") return runAstraLegacyModel(args);

  const model = args?.model || DEFAULT_CLOUDFLARE_MODEL;
  const input = args?.input || {};
  const fetchImpl = args?.fetchImpl || fetch;
  const timeoutMs = args?.timeoutMs || REQUEST_TIMEOUT_MS;
  const profile = classifyAstraModelTask(input);
  const workersModel = selectAstraModelForTask(env, profile, model);
  const fallbackProvider = configuredFallbackProvider(env, selectedProvider);
  const errors = [];

  const invoke = provider => provider === "nova-v2"
    ? invokeNovaV2({ env, model, input, fetchImpl, timeoutMs })
    : invokeWorkersAi({ env, model: workersModel, input });

  try {
    return await invoke(selectedProvider);
  } catch (error) {
    errors.push(selectedProvider === "cloudflare-workers-ai"
      ? (error.providerFailure || workersAiProviderFailure(error, workersModel))
      : {
          provider: "astra-nova-v2",
          code: error?.code || "ASTRA_NOVA_PROVIDER_ERROR",
          status: Number.isInteger(error?.status) ? error.status : 503
        });
  }

  if (fallbackProvider) {
    try {
      return await invoke(fallbackProvider);
    } catch (error) {
      errors.push(fallbackProvider === "cloudflare-workers-ai"
        ? (error.providerFailure || workersAiProviderFailure(error, workersModel))
        : {
            provider: "astra-nova-v2",
            code: error?.code || "ASTRA_NOVA_PROVIDER_ERROR",
            status: Number.isInteger(error?.status) ? error.status : 503
          });
    }
  }

  const summary = errors.map(item => {
    const provider = String(item.provider || "unknown").replace(/[^A-Z0-9_-]/gi, "").slice(0, 80);
    const code = String(item.code || "UNKNOWN").replace(/[^A-Z0-9_-]/gi, "").slice(0, 80);
    const status = Number.isInteger(item.status) ? item.status : "unknown";
    return provider + " code=" + code + " status=" + status;
  }).join("; ");
  const error = new Error("Configured ASTRA model provider failed (" + summary + ").");
  error.code = "ASTRA_ALL_MODEL_PROVIDERS_FAILED";
  error.status = 503;
  error.providerErrors = errors;
  throw error;
}

export function hasAstraModelProvider(env) {
  const selectedProvider = configuredModelProvider(env);
  const workersReady = typeof env?.AI?.run === "function";
  const novaReady = typeof env?.ASTRA_NOVA_API_URL === "string" && env.ASTRA_NOVA_API_URL.trim() &&
    typeof env?.ASTRA_NOVA_API_KEY === "string" && env.ASTRA_NOVA_API_KEY.trim() &&
    typeof env?.ASTRA_NOVA_MODEL === "string" && env.ASTRA_NOVA_MODEL.trim();
  const fallback = configuredFallbackProvider(env, selectedProvider);
  if (selectedProvider === "nova-v2") return Boolean(novaReady || (fallback === "cloudflare-workers-ai" && workersReady));
  if (selectedProvider === "cloudflare-workers-ai") return Boolean(workersReady || (fallback === "nova-v2" && novaReady));
  return Boolean(
    (typeof env?.ASTRA_LLM_API_URL === "string" && env.ASTRA_LLM_API_URL.trim()) ||
    (typeof env?.ASTRA_LLM_FALLBACK_API_URL === "string" && env.ASTRA_LLM_FALLBACK_API_URL.trim()) ||
    workersReady
  );
}

/** Call signature compatible with the existing Workers AI binding. */
export function runAstraModelCall(env, model, input, options = {}) {
  return runAstraModel({ env, model, input, fetchImpl: options.fetchImpl || fetch, timeoutMs: options.timeoutMs || REQUEST_TIMEOUT_MS });
}

/** Safe operational view: never returns endpoint URLs, API keys, or user data. */
export function getAstraModelProviderStatus(env, now = Date.now()) {
  const primaryConfigured = Boolean(env?.ASTRA_LLM_API_URL);
  const secondaryConfigured = Boolean(env?.ASTRA_LLM_FALLBACK_API_URL);
  const workersConfigured = typeof env?.AI?.run === "function";
  const novaConfigured = Boolean(env?.ASTRA_NOVA_API_URL);
  const novaCredentialConfigured = typeof env?.ASTRA_NOVA_API_KEY === "string" && env.ASTRA_NOVA_API_KEY.trim();
  const novaModelConfigured = typeof env?.ASTRA_NOVA_MODEL === "string" && env.ASTRA_NOVA_MODEL.trim();
  const selectedProvider = configuredModelProvider(env);
  const circuitStatus = provider => {
    const state = providerCircuits.get(provider);
    const remainingMs = Math.max(0, Number(state?.openUntil || 0) - now);
    return {
      state: remainingMs > 0 ? "open" : "closed",
      cooldownSeconds: Math.ceil(remainingMs / 1000)
    };
  };
  return {
    primary: primaryConfigured ? "configured" : "not-configured",
    primaryCircuit: circuitStatus("astra-primary-private"),
    secondary: secondaryConfigured ? "configured" : "not-configured",
    secondaryCircuit: circuitStatus("astra-secondary-private"),
    workersAi: workersConfigured ? "configured" : "not-configured",
    novaV2: novaConfigured ? (novaCredentialConfigured && novaModelConfigured ? "configured" : "incomplete") : "not-configured",
    novaV2Circuit: circuitStatus("astra-nova-v2"),
    selectedProvider,
    fallbackProvider: env?.ASTRA_MODEL_FALLBACK_PROVIDER || null,
    workersAiFallbackEnabled: env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === true ||
      env?.ASTRA_ALLOW_WORKERS_AI_FALLBACK === "true",
    modelRouting: {
      fastConfigured: Boolean(env?.ASTRA_LLM_MODEL_FAST),
      reasoningConfigured: Boolean(env?.ASTRA_LLM_MODEL_REASONING),
      codingConfigured: Boolean(env?.ASTRA_LLM_MODEL_CODE),
      researchConfigured: Boolean(env?.ASTRA_LLM_MODEL_RESEARCH),
      novaFastConfigured: Boolean(env?.ASTRA_NOVA_MODEL_FAST),
      novaReasoningConfigured: Boolean(env?.ASTRA_NOVA_MODEL_REASONING),
      novaCodingConfigured: Boolean(env?.ASTRA_NOVA_MODEL_CODE),
      novaResearchConfigured: Boolean(env?.ASTRA_NOVA_MODEL_RESEARCH)
    },
    providerMode: selectedProvider !== "legacy" ? selectedProvider :
      primaryConfigured || secondaryConfigured ? "private-first" :
      workersConfigured ? "development-fallback" : "unconfigured"
  };
}


/** Deterministic, zero-inference task classification. It never grants tools or permissions. */
export function classifyAstraModelTask(input) {
  const messages = Array.isArray(input?.messages) ? input.messages : [];
  const lastUser = [...messages].reverse().find(item => item?.role === "user");
  const raw = typeof lastUser?.content === "string" ? lastUser.content : "";
  const value = raw.toLowerCase();
  if (/\b(search|research|latest|sources|citations|compare studies|literature review|news)\b/.test(value)) {
    return Object.freeze({ task: "research", complexity: "high" });
  }
  if (/\b(code|debug|refactor|function|typescript|javascript|python|sql|stack trace|compile|test suite)\b/.test(value)) {
    return Object.freeze({ task: "coding", complexity: "high" });
  }
  if (/\b(prove|derive|analy[sz]e deeply|step by step|architecture|trade[- ]?offs|evaluate|design a system|reason through)\b/.test(value) ||
      raw.length > 2400) {
    return Object.freeze({ task: "reasoning", complexity: "high" });
  }
  if (raw.length < 500 && /^(hi|hello|hey|thanks|thank you|ok|okay|yes|no|good morning|good night)[!. ]*$/i.test(raw.trim())) {
    return Object.freeze({ task: "fast", complexity: "low" });
  }
  return Object.freeze({ task: "general", complexity: raw.length > 1200 ? "high" : "medium" });
}

/** Specialized model IDs are opt-in; absent configuration preserves the caller's existing model. */
export function selectAstraModelForTask(env, profile, defaultModel = DEFAULT_CLOUDFLARE_MODEL) {
  const key = profile?.task === "research" ? "ASTRA_LLM_MODEL_RESEARCH" :
    profile?.task === "coding" ? "ASTRA_LLM_MODEL_CODE" :
    profile?.task === "reasoning" ? "ASTRA_LLM_MODEL_REASONING" :
    profile?.task === "fast" ? "ASTRA_LLM_MODEL_FAST" : "";
  const configured = key && typeof env?.[key] === "string" ? env[key].trim() : "";
  return configured || defaultModel;
}

/** Non-generative reachability check. HEAD may be unsupported; any HTTP response proves the host was reached. */
export async function probeAstraModelProviders(env, { fetchImpl = fetch, timeoutMs = 3500 } = {}) {
  const entries = [
    ["primary", env?.ASTRA_LLM_API_URL],
    ["secondary", env?.ASTRA_LLM_FALLBACK_API_URL],
    ["novaV2", env?.ASTRA_NOVA_API_URL]
  ];
  const results = {};
  for (const [name, raw] of entries) {
    if (typeof raw !== "string" || !raw.trim()) {
      results[name] = { state: "not-configured" };
      continue;
    }
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:" || url.username || url.password) throw new Error("invalid endpoint");
      const response = await fetchImpl(url.toString(), {
        method: "HEAD",
        redirect: "manual",
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
      });
      results[name] = { state: response.status < 500 ? "reachable" : "unavailable", httpStatus: response.status };
    } catch (error) {
      results[name] = { state: error?.name === "TimeoutError" ? "timeout" : "unreachable" };
    }
  }
  results.workersAi = { state: typeof env?.AI?.run === "function" ? "configured-not-probed" : "not-configured" };
  return results;
}
