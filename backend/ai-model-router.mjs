const REQUEST_TIMEOUT_MS = 120000;
export const DEFAULT_NOVA_WORKERS_AI_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
const CIRCUIT_FAILURE_THRESHOLD = 2;
const CIRCUIT_COOLDOWN_MS = 30_000;
const providerCircuits = new Map();

function circuitFor(provider) {
  let state = providerCircuits.get(provider);
  if (!state) { state = { failures: 0, openUntil: 0 }; providerCircuits.set(provider, state); }
  return state;
}
function providerCircuitOpen(provider, now = Date.now()) { return circuitFor(provider).openUntil > now; }
function recordProviderSuccess(provider) { providerCircuits.set(provider, { failures: 0, openUntil: 0 }); }
function recordProviderFailure(provider, error, now = Date.now()) {
  const status = Number(error?.status || 0);
  if (!(status === 429 || status >= 500 || !status)) return;
  const state = circuitFor(provider);
  state.failures += 1;
  if (state.failures >= CIRCUIT_FAILURE_THRESHOLD) {
    const backoff = Math.min(300_000, CIRCUIT_COOLDOWN_MS * (2 ** Math.min(4, state.failures - CIRCUIT_FAILURE_THRESHOLD)));
    state.openUntil = now + Math.max(backoff, Number(error?.retryAfterMs) || 0);
  }
}
export function resetAstraProviderCircuits() { providerCircuits.clear(); }

function assertNovaOnly(env) {
  const selected = String(env?.ASTRA_MODEL_PROVIDER || "nova-v2").trim().toLowerCase();
  if (!["nova-v2", "astra-nova-v2"].includes(selected)) {
    const error = new Error("ASTRA runs exclusively on Nova. Configure ASTRA_MODEL_PROVIDER=nova-v2.");
    error.code = "ASTRA_NOVA_ONLY_PROVIDER_REQUIRED";
    error.status = 503;
    throw error;
  }

}

function readNovaEndpoint(env) {
  const raw = typeof env?.ASTRA_NOVA_API_URL === "string" ? env.ASTRA_NOVA_API_URL.trim() : "";
  const apiKey = env?.ASTRA_NOVA_API_KEY;
  const configuredModel = env?.ASTRA_NOVA_MODEL;
  const hasExternalEndpoint = Boolean(raw && typeof apiKey === "string" && apiKey.trim() &&
    typeof configuredModel === "string" && configuredModel.trim());
  if (!hasExternalEndpoint && env?.AI && typeof env.AI.run === "function") {
    return {
      binding: env.AI,
      model: typeof configuredModel === "string" && configuredModel.trim()
        ? configuredModel.trim()
        : DEFAULT_NOVA_WORKERS_AI_MODEL,
      provider: "cloudflare-workers-ai"
    };
  }
  if (!raw) {
    const error = new Error("Nova inference is not configured. Set the preview ASTRA_NOVA_API_URL, ASTRA_NOVA_API_KEY and ASTRA_NOVA_MODEL secrets/settings.");
    error.code = "ASTRA_NOVA_NOT_CONFIGURED";
    error.status = 503;
    throw error;
  }
  let url;
  try { url = new URL(raw); } catch {
    const error = new Error("Nova API URL must be a valid HTTPS chat-completions endpoint.");
    error.code = "ASTRA_NOVA_ENDPOINT_INVALID"; error.status = 500; throw error;
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    const error = new Error("Nova endpoint must use HTTPS and must not embed credentials in its URL.");
    error.code = "ASTRA_NOVA_ENDPOINT_INVALID"; error.status = 500; throw error;
  }
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    const error = new Error("ASTRA_NOVA_API_KEY is required when Nova is configured.");
    error.code = "ASTRA_NOVA_CREDENTIAL_MISSING"; error.status = 503; throw error;
  }
  return { url: url.toString(), apiKey: apiKey.trim(), provider: "astra-nova-v2" };
}

export function classifyAstraModelTask(input) {
  const messages = Array.isArray(input?.messages) ? input.messages : [];
  const lastUser = [...messages].reverse().find(item => item?.role === "user");
  const raw = typeof lastUser?.content === "string" ? lastUser.content : "";
  const value = raw.toLowerCase();
  if (/\b(search|research|latest|sources|citations|compare studies|literature review|news)\b/.test(value)) return Object.freeze({ task: "research", complexity: "high" });
  if (/\b(code|debug|refactor|function|typescript|javascript|python|sql|stack trace|compile|test suite)\b/.test(value)) return Object.freeze({ task: "coding", complexity: "high" });
  if (/\b(prove|derive|analy[sz]e deeply|step by step|architecture|trade[- ]?offs|evaluate|design a system|reason through)\b/.test(value) || raw.length > 2400) return Object.freeze({ task: "reasoning", complexity: "high" });
  if (raw.length < 500 && /^(hi|hello|hey|thanks|thank you|ok|okay|yes|no|good morning|good night)[!. ]*$/i.test(raw.trim())) return Object.freeze({ task: "fast", complexity: "low" });
  return Object.freeze({ task: "general", complexity: raw.length > 1200 ? "high" : "medium" });
}
export function selectAstraNovaModelForTask(env, profile, defaultModel = "") {
  const key = profile?.task === "research" ? "ASTRA_NOVA_MODEL_RESEARCH" :
    profile?.task === "coding" ? "ASTRA_NOVA_MODEL_CODE" :
    profile?.task === "reasoning" ? "ASTRA_NOVA_MODEL_REASONING" :
    profile?.task === "fast" ? "ASTRA_NOVA_MODEL_FAST" : "";
  const configured = key && typeof env?.[key] === "string" ? env[key].trim() : "";
  return configured || (typeof env?.ASTRA_NOVA_MODEL === "string" ? env.ASTRA_NOVA_MODEL.trim() : "") || defaultModel;
}
export function selectAstraModelForTask(env, profile, defaultModel = "") {
  return selectAstraNovaModelForTask(env, profile, defaultModel);
}

async function callNovaEndpoint(endpoint, input, model, fetchImpl, timeoutMs) {
  if (!model) {
    const error = new Error("Nova requires ASTRA_NOVA_MODEL or a task-specific ASTRA_NOVA_MODEL_* setting.");
    error.code = "ASTRA_NOVA_MODEL_NOT_CONFIGURED"; error.status = 503; throw error;
  }
  const body = {
    ...(input && typeof input === "object" && !Array.isArray(input) ? input : {}),
    model,
    messages: Array.isArray(input?.messages) ? input.messages : [],
    max_tokens: Number.isFinite(input?.max_tokens) ? input.max_tokens : 2048,
    temperature: Number.isFinite(input?.temperature) ? input.temperature : 0.1,
    stream: input?.stream === true
  };
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let response;
  try {
    response = await fetchImpl(endpoint.url, {
      method: "POST",
      headers: { Authorization: "Bearer " + endpoint.apiKey, "Content-Type": "application/json",
        Accept: body.stream ? "text/event-stream" : "application/json" },
      body: JSON.stringify(body), signal: controller?.signal
    });
  } catch {
    const error = new Error("Nova inference endpoint could not be reached.");
    error.code = "ASTRA_NOVA_ENDPOINT_UNREACHABLE"; error.status = 503; throw error;
  } finally {
    if (timeout !== null) clearTimeout(timeout);
  }
  if (!response.ok) {
    const error = new Error("Nova inference endpoint returned HTTP " + response.status + ".");
    error.code = "ASTRA_NOVA_ENDPOINT_HTTP_" + response.status; error.status = response.status;
    const retryAfter = response.headers.get("retry-after");
    if (retryAfter) {
      const seconds = Number(retryAfter);
      const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
      if (Number.isFinite(delay) && delay > 0) error.retryAfterMs = Math.min(300_000, delay);
    }
    throw error;
  }
  if (body.stream) {
    if (!response.body) { const error = new Error("Nova returned no streaming body."); error.code = "ASTRA_NOVA_EMPTY_STREAM"; error.status = 502; throw error; }
    return response.body;
  }
  let payload;
  try { payload = await response.json(); } catch {
    const error = new Error("Nova returned invalid JSON."); error.code = "ASTRA_NOVA_INVALID_JSON"; error.status = 502; throw error;
  }
  const content = payload?.choices?.[0]?.message?.content ?? payload?.choices?.[0]?.text ?? payload?.response;
  const toolCalls = payload?.choices?.[0]?.message?.tool_calls;
  if ((typeof content !== "string" || !content.trim()) && !(Array.isArray(toolCalls) && toolCalls.length)) {
    const error = new Error("Nova returned no assistant content or tool calls."); error.code = "ASTRA_NOVA_EMPTY_RESPONSE"; error.status = 502; throw error;
  }
  return { ...payload, response: typeof content === "string" ? content : "", provider: "astra-nova-v2", model: payload?.model || model };
}


async function callWorkersAiBinding(endpoint, input, model) {
  if (!model) {
    const error = new Error("Nova requires ASTRA_NOVA_MODEL or a task-specific ASTRA_NOVA_MODEL_* setting.");
    error.code = "ASTRA_NOVA_MODEL_NOT_CONFIGURED";
    error.status = 503;
    throw error;
  }
  const body = {
    messages: Array.isArray(input?.messages) ? input.messages : [],
    max_tokens: Number.isFinite(input?.max_tokens) ? input.max_tokens : 2048,
    temperature: Number.isFinite(input?.temperature) ? input.temperature : 0.1,
    stream: input?.stream === true
  };
  let payload;
  try {
    payload = await endpoint.binding.run(model, body);
  } catch (cause) {
    const message = String(cause?.message || "");
    const status = Number(cause?.status || cause?.statusCode || 0);
    const providerCode = String(cause?.code || cause?.error?.code || "");
    const capacityFailure = status === 429 ||
      /(?:daily|shared|account|provider)[\s_-]*(?:inference[\s_-]*)?(?:capacity|quota|limit)|(?:quota|capacity|rate[\s_-]*limit)[\s_-]*(?:exceeded|reached|exhausted)|neuron[\s_-]*(?:quota|limit)/i.test(message) ||
      /(?:rate[_-]?limit|quota[_-]?(?:exceeded|exhausted)|capacity[_-]?(?:exceeded|exhausted))/i.test(providerCode);
    const error = new Error(
      capacityFailure
        ? "Cloudflare Workers AI has reached its shared inference capacity or rate limit. Nova will retry when the provider is available."
        : "Nova's Cloudflare Workers AI inference request failed."
    );
    error.code = capacityFailure ? "NOVA_WORKERS_AI_DAILY_CAPACITY" : "NOVA_WORKERS_AI_INFERENCE_FAILED";
    error.status = status === 429 ? 429 : 503;
    error.providerStatus = status || null;
    error.providerCode = providerCode || null;
    throw error;
  }
  if (body.stream) {
    if (payload instanceof ReadableStream) return payload;
    if (payload?.stream instanceof ReadableStream) return payload.stream;
    const error = new Error("Nova's Workers AI model did not return a stream.");
    error.code = "ASTRA_NOVA_EMPTY_STREAM";
    error.status = 502;
    throw error;
  }
  const contentCandidates = [
    payload?.choices?.[0]?.message?.content,
    payload?.choices?.[0]?.text,
    payload?.response,
    payload?.result?.response,
    payload?.output_text
  ];
  const contentValue = contentCandidates.find(value =>
    (typeof value === "string" && value.trim()) ||
    (Array.isArray(value) && value.some(part => typeof part?.text === "string" && part.text.trim()))
  );
  const content = typeof payload === "string" ? payload :
    typeof contentValue === "string" ? contentValue :
    Array.isArray(contentValue) ? contentValue.map(part => part?.text || "").join("\n") :
    contentValue === undefined && payload?.response && typeof payload.response === "object"
      ? JSON.stringify(payload.response)
      : "";
  if (typeof content !== "string" || !content.trim()) {
    const error = new Error("Nova's Workers AI model returned no assistant content.");
    error.code = "ASTRA_NOVA_EMPTY_RESPONSE";
    error.status = 502;
    throw error;
  }
  return {
    ...(payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {}),
    response: content,
    provider: "cloudflare-workers-ai",
    model: payload?.model || model
  };
}

function readNovaFallbackEndpoints(env) {
  const slots = [{
    suffix: "",
    url: env?.ASTRA_NOVA_FALLBACK_API_URL,
    apiKey: env?.ASTRA_NOVA_FALLBACK_API_KEY,
    model: env?.ASTRA_NOVA_FALLBACK_MODEL
  }];
  for (let index = 1; index <= 3; index += 1) {
    const suffix = String(index);
    slots.push({
      suffix,
      url: env?.[`ASTRA_NOVA_FALLBACK_${suffix}_API_URL`],
      apiKey: env?.[`ASTRA_NOVA_FALLBACK_${suffix}_API_KEY`],
      model: env?.[`ASTRA_NOVA_FALLBACK_${suffix}_MODEL`]
    });
  }
  const endpoints = [];
  for (const slot of slots) {
    const url = String(slot.url || "").trim();
    const apiKey = slot.apiKey;
    const model = String(slot.model || "").trim();
    if (!url && !apiKey && !model) continue;
    if (!url || typeof apiKey !== "string" || !apiKey.trim() || !model) {
      const error = new Error("Nova's configured fallback provider is incomplete.");
      error.code = "ASTRA_NOVA_FALLBACK_INCOMPLETE"; error.status = 503; throw error;
    }
    let parsed;
    try { parsed = new URL(url); } catch {}
    if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password) {
      const error = new Error("Nova's fallback endpoint must be a valid HTTPS URL.");
      error.code = "ASTRA_NOVA_FALLBACK_INVALID"; error.status = 500; throw error;
    }
    endpoints.push({
      url: parsed.toString(),
      apiKey: apiKey.trim(),
      provider: slot.suffix ? `nova-fallback-${slot.suffix}` : "nova-fallback",
      model
    });
  }
  return endpoints;
}
function hasConfiguredNovaFallback(env) {
  const slots = [{
    url: env?.ASTRA_NOVA_FALLBACK_API_URL,
    apiKey: env?.ASTRA_NOVA_FALLBACK_API_KEY,
    model: env?.ASTRA_NOVA_FALLBACK_MODEL
  }];
  for (let index = 1; index <= 3; index += 1) {
    const suffix = String(index);
    slots.push({
      url: env?.[`ASTRA_NOVA_FALLBACK_${suffix}_API_URL`],
      apiKey: env?.[`ASTRA_NOVA_FALLBACK_${suffix}_API_KEY`],
      model: env?.[`ASTRA_NOVA_FALLBACK_${suffix}_MODEL`]
    });
  }
  return slots.some(slot => Boolean(String(slot.url || "").trim() &&
    typeof slot.apiKey === "string" && slot.apiKey.trim() && String(slot.model || "").trim()));
}

export async function runAstraModel(args = {}) {
  const env = args.env || {};
  assertNovaOnly(env);
  const profile = classifyAstraModelTask(args.input || {});
  const endpoint = readNovaEndpoint(env);
  const model = selectAstraNovaModelForTask(env, profile, endpoint.model || "");
  const provider = endpoint.provider;
  try {
    if (providerCircuitOpen(provider)) {
      const error = new Error("Nova's primary inference provider is temporarily paused.");
      error.code = "ASTRA_NOVA_CIRCUIT_OPEN"; error.status = 503; throw error;
    }
    const result = endpoint.binding
      ? await callWorkersAiBinding(endpoint, args.input || {}, model)
      : await callNovaEndpoint(endpoint, args.input || {}, model, args.fetchImpl || fetch, args.timeoutMs || REQUEST_TIMEOUT_MS);
    recordProviderSuccess(provider);
    return result;
  } catch (primaryError) {
    recordProviderFailure(provider, primaryError);
    const fallbacks = readNovaFallbackEndpoints(env);
    // Emit safe operational metadata only. Never log prompts, response bodies,
    // endpoint URLs, account identifiers, or provider credentials.
    console.warn("[nova-inference]", JSON.stringify({
      event: "primary_provider_failed",
      provider,
      code: primaryError?.code || "PRIMARY_PROVIDER_FAILED",
      status: Number(primaryError?.status || 0) || null,
      fallbackConfigured: Boolean(fallbacks.length),
      fallbackCount: fallbacks.length
    }));
    if (!fallbacks.length || primaryError?.code === "NOVA_DAILY_CREDITS_EXHAUSTED") throw primaryError;
    let lastFallbackError = null;
    for (const fallback of fallbacks) {
      if (providerCircuitOpen(fallback.provider)) continue;
      try {
        const fallbackResult = await callNovaEndpoint(
          fallback, args.input || {}, fallback.model,
          args.fetchImpl || fetch, args.timeoutMs || REQUEST_TIMEOUT_MS
        );
        recordProviderSuccess(fallback.provider);
        return { ...fallbackResult, provider: fallback.provider, fallbackFrom: provider };
      } catch (fallbackError) {
        recordProviderFailure(fallback.provider, fallbackError);
        fallbackError.primaryProviderError = primaryError?.code || "PRIMARY_PROVIDER_FAILED";
        lastFallbackError = fallbackError;
        console.error("[nova-inference]", JSON.stringify({
          event: "fallback_provider_failed",
          provider: fallback.provider,
          code: fallbackError?.code || "FALLBACK_PROVIDER_FAILED",
          status: Number(fallbackError?.status || 0) || null,
          primaryCode: primaryError?.code || "PRIMARY_PROVIDER_FAILED"
        }));
      }
    }
    throw lastFallbackError || primaryError;
  }
}
export function runAstraModelCall(env, _model, input, options = {}) {
  return runAstraModel({ env, input, fetchImpl: options.fetchImpl || fetch, timeoutMs: options.timeoutMs || REQUEST_TIMEOUT_MS });
}
export function hasAstraModelProvider(env) {
  try {
    assertNovaOnly(env);
    const externalConfigured = Boolean(env?.ASTRA_NOVA_API_URL &&
      typeof env?.ASTRA_NOVA_API_KEY === "string" && env.ASTRA_NOVA_API_KEY.trim() &&
      typeof env?.ASTRA_NOVA_MODEL === "string" && env.ASTRA_NOVA_MODEL.trim());
    return externalConfigured || Boolean(env?.AI && typeof env.AI.run === "function");
  } catch { return false; }
}
export function getAstraModelProviderStatus(env, now = Date.now()) {
  const externalConfigured = Boolean(env?.ASTRA_NOVA_API_URL &&
    typeof env?.ASTRA_NOVA_API_KEY === "string" && env.ASTRA_NOVA_API_KEY.trim() &&
    typeof env?.ASTRA_NOVA_MODEL === "string" && env.ASTRA_NOVA_MODEL.trim());
  const workersAi = !externalConfigured && Boolean(env?.AI && typeof env.AI.run === "function");
  const configured = workersAi || Boolean(env?.ASTRA_NOVA_API_URL);
  const credential = workersAi || (typeof env?.ASTRA_NOVA_API_KEY === "string" && env.ASTRA_NOVA_API_KEY.trim());
  const model = workersAi
    ? (typeof env?.ASTRA_NOVA_MODEL === "string" && env.ASTRA_NOVA_MODEL.trim()) || DEFAULT_NOVA_WORKERS_AI_MODEL
    : typeof env?.ASTRA_NOVA_MODEL === "string" && env.ASTRA_NOVA_MODEL.trim();
  const state = providerCircuits.get(workersAi ? "cloudflare-workers-ai" : "astra-nova-v2");
  const remaining = Math.max(0, Number(state?.openUntil || 0) - now);
  return {
    selectedProvider: "nova-v2",
    novaV2: configured ? (credential && model ? "configured" : "incomplete") : "not-configured",
    inferenceProvider: workersAi ? "cloudflare-workers-ai" : configured ? "openai-compatible" : "unconfigured",
    inferenceModel: model || null,
    novaV2Circuit: { state: remaining > 0 ? "open" : "closed", cooldownSeconds: Math.ceil(remaining / 1000) },
    fallbackProvider: hasConfiguredNovaFallback(env) ? "configured-provider-pool" : null,
    providerMode: configured && credential && model ? (workersAi ? "workers-ai-binding" : "nova-only") : "nova-only-unconfigured",
    fallbackConfigured: hasConfiguredNovaFallback(env),
    modelRouting: {
      fastConfigured: Boolean(env?.ASTRA_NOVA_MODEL_FAST),
      reasoningConfigured: Boolean(env?.ASTRA_NOVA_MODEL_REASONING),
      codingConfigured: Boolean(env?.ASTRA_NOVA_MODEL_CODE),
      researchConfigured: Boolean(env?.ASTRA_NOVA_MODEL_RESEARCH)
    }
  };
}
export async function probeAstraModelProviders(env, { fetchImpl = fetch, timeoutMs = 3500 } = {}) {
  const status = getAstraModelProviderStatus(env);
  if (status.novaV2 === "not-configured") return { novaV2: { state: "not-configured" } };
  if (status.inferenceProvider === "cloudflare-workers-ai" && env?.AI && typeof env.AI.run === "function") {
    return { novaV2: { state: "configured", transport: "workers-ai-binding", model: status.inferenceModel } };
  }
  try {
    const response = await fetchImpl(env.ASTRA_NOVA_API_URL, {
      method: "HEAD", redirect: "manual",
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
    });
    return { novaV2: { state: response.status < 500 ? "reachable" : "unavailable", httpStatus: response.status } };
  } catch (error) {
    return { novaV2: { state: error?.name === "TimeoutError" ? "timeout" : "unreachable" }, workersAi: { state: "removed" } };
  }
}
