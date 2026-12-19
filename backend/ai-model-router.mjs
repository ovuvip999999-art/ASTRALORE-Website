const DEFAULT_CLOUDFLARE_MODEL = "@cf/google/gemma-4-26b-a4b-it";

function configuredEndpoint(env) {
  const raw = typeof env?.ASTRA_LLM_API_URL === "string" ? env.ASTRA_LLM_API_URL.trim() : "";
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { throw new Error("ASTRA_LLM_API_URL must be a valid HTTPS chat-completions endpoint."); }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("ASTRA's external model endpoint must use HTTPS and must not embed credentials in its URL.");
  }
  if (!env?.ASTRA_LLM_API_KEY || typeof env.ASTRA_LLM_API_KEY !== "string") {
    throw new Error("ASTRA_LLM_API_KEY is required when an external model endpoint is configured.");
  }
  return url.toString();
}

/**
 * Provider-neutral inference adapter for ASTRA. A private OpenAI-compatible
 * endpoint takes precedence; Workers AI remains a temporary development fallback.
 */
export async function runAstraModel({
  env,
  model = DEFAULT_CLOUDFLARE_MODEL,
  input,
  fetchImpl = fetch
}) {
  const endpoint = configuredEndpoint(env);
  if (!endpoint) {
    if (typeof env?.AI?.run !== "function") {
      const error = new Error("No ASTRA model provider is configured. Configure the private ASTRA model endpoint or the development AI binding.");
      error.code = "ASTRA_MODEL_PROVIDER_NOT_CONFIGURED";
      error.status = 503;
      throw error;
    }
    return env.AI.run(model, input);
  }

  const requestBody = {
    model: typeof env.ASTRA_LLM_MODEL === "string" && env.ASTRA_LLM_MODEL.trim()
      ? env.ASTRA_LLM_MODEL.trim()
      : model,
    messages: Array.isArray(input?.messages) ? input.messages : [],
    max_tokens: Number.isFinite(input?.max_tokens) ? input.max_tokens : 2048,
    temperature: Number.isFinite(input?.temperature) ? input.temperature : 0.1,
    stream: input?.stream === true
  };

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.ASTRA_LLM_API_KEY,
        "Content-Type": "application/json",
        Accept: requestBody.stream ? "text/event-stream" : "application/json"
      },
      body: JSON.stringify(requestBody),
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(120000)
        : undefined
    });
  } catch (cause) {
    const error = new Error("ASTRA's configured model endpoint could not be reached.");
    error.code = "ASTRA_MODEL_ENDPOINT_UNREACHABLE";
    error.status = 503;
    error.cause = cause;
    throw error;
  }

  if (!response.ok) {
    const raw = await response.text();
    const error = new Error("ASTRA model endpoint returned HTTP " + response.status + ".");
    error.code = "ASTRA_MODEL_ENDPOINT_HTTP_" + response.status;
    error.status = response.status;
    throw error;
  }
  if (requestBody.stream) {
    if (!response.body) {
      const error = new Error("ASTRA model endpoint returned no streaming body.");
      error.code = "ASTRA_MODEL_ENDPOINT_EMPTY_STREAM";
      error.status = 502;
      throw error;
    }
    return response.body;
  }

  const raw = await response.text();
  let payload;
  try { payload = JSON.parse(raw); }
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
  return { response: content, provider: "astra-private-endpoint", model: payload?.model || requestBody.model };
}

export function hasAstraModelProvider(env) {
  return Boolean(
    (typeof env?.ASTRA_LLM_API_URL === "string" && env.ASTRA_LLM_API_URL.trim()) ||
    typeof env?.AI?.run === "function"
  );
}


/** Call signature compatible with the existing Workers AI binding. */
export function runAstraModelCall(env, model, input, options = {}) {
  return runAstraModel({ env, model, input, fetchImpl: options.fetchImpl || fetch });
}
