const AI_HORDE_BASE_URL = "https://oai.aihorde.net/v1";
const AI_HORDE_ANONYMOUS_KEY = "0000000000";
const MAX_MESSAGES = 24;
const MAX_MESSAGE_CHARS = 12_000;
const MAX_TOTAL_CHARS = 32_000;
const MAX_OUTPUT_TOKENS = 1024;

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeId(value) {
  return typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value);
}

function safeError(status, code) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  });
  if (status === 429) headers.set("Retry-After", "30");
  return new Response(JSON.stringify({
    error: {
      message: "Community inference is currently unavailable.",
      type: "community_inference_error",
      code: code || "AI_HORDE_UNAVAILABLE"
    }
  }), { status, headers });
}

function normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > MAX_MESSAGES) {
    throw new TypeError("messages must contain between 1 and 24 items.");
  }

  let total = 0;
  return messages.map((message, index) => {
    if (!isRecord(message) ||
        !["user", "assistant"].includes(message.role) ||
        typeof message.content !== "string") {
      throw new TypeError("messages[" + index + "] must be plain user or assistant text.");
    }
    const content = message.content.trim();
    if (!content || content.length > MAX_MESSAGE_CHARS) {
      throw new TypeError("messages[" + index + "] content has an invalid length.");
    }
    total += content.length;
    return { role: message.role, content };
  }).filter(message => {
    if (total > MAX_TOTAL_CHARS) {
      throw new TypeError("Combined message content exceeds the community inference limit.");
    }
    return true;
  });
}

function validateConsent(consent) {
  if (!isRecord(consent) || consent.verified !== true ||
      consent.granted !== true || consent.scope !== "community-inference" ||
      !safeId(consent.receiptId)) {
    throw new Error("COMMUNITY_INFERENCE_CONSENT_REQUIRED");
  }
}

function normalizeModelIds(modelIds) {
  const list = Array.isArray(modelIds) ? modelIds : [modelIds];
  const unique = [...new Set(list.map(value =>
    typeof value === "string" ? value.trim() : ""
  ).filter(Boolean))];
  if (unique.length === 0 || unique.length > 5 ||
      unique.some(value => value.length > 160 || value.includes(":"))) {
    throw new TypeError("modelIds must contain 1–5 valid AI Horde model identifiers.");
  }
  return unique;
}

function selectAvailableModels(modelCards, requestedModels) {
  const data = Array.isArray(modelCards?.data) ? modelCards.data : [];
  const available = new Map(data
    .filter(card => isRecord(card) && typeof card.id === "string" &&
      Number(card.x_horde?.workers ?? 0) > 0)
    .map(card => [card.id, card]));

  return requestedModels.filter(id => available.has(id));
}

/**
 * Read the current public model catalogue using the anonymous key.
 * Worker counts and queues are an unstable snapshot, never a capacity guarantee.
 */
export async function getAiHordeModelCatalogue(options = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const response = await fetchImpl(AI_HORDE_BASE_URL + "/models", {
    method: "GET",
    headers: {
      Authorization: "Bearer " + AI_HORDE_ANONYMOUS_KEY,
      "X-Title": "ASTRA"
    },
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) {
    throw new Error("AI_HORDE_MODEL_DISCOVERY_FAILED");
  }
  const payload = await response.json().catch(() => null);
  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error("AI_HORDE_MODEL_CATALOGUE_INVALID");
  }

  return payload.data
    .filter(card => isRecord(card) && typeof card.id === "string" &&
      Number.isSafeInteger(Number(card.x_horde?.workers)) &&
      Number(card.x_horde.workers) > 0)
    .map(card => ({
      id: card.id,
      onlineWorkers: Number(card.x_horde.workers),
      queuedTokens: Number.isFinite(Number(card.x_horde?.queued))
        ? Number(card.x_horde.queued)
        : null,
      contextLength: Number.isSafeInteger(Number(card.context_length))
        ? Number(card.context_length)
        : null,
      maxCompletionTokens: Number.isSafeInteger(Number(card.top_provider?.max_completion_tokens))
        ? Number(card.top_provider.max_completion_tokens)
        : null,
      inputModalities: Array.isArray(card.architecture?.input_modalities)
        ? card.architecture.input_modalities.filter(value => ["text", "image"].includes(value))
        : ["text"],
      supportedParameters: Array.isArray(card.supported_parameters)
        ? card.supported_parameters.filter(value => typeof value === "string" && value.length <= 64)
        : []
    }))
    .sort((left, right) =>
      right.onlineWorkers - left.onlineWorkers ||
      (left.queuedTokens ?? Number.MAX_SAFE_INTEGER) -
        (right.queuedTokens ?? Number.MAX_SAFE_INTEGER) ||
      left.id.localeCompare(right.id)
    );
}

/**
 * AI Horde connector for explicitly consented, non-sensitive plain-text tasks.
 * It uses Horde's shared anonymous key; caller-supplied API keys are not accepted.
 *
 * This adapter is not connected to ASTRA's live model router. The caller must
 * obtain and verify a durable consent receipt before calling it.
 */
export async function createAiHordeChatCompletion(input, options = {}) {
  if (!isRecord(input)) throw new TypeError("Community inference input is required.");
  validateConsent(input.consent);

  const models = normalizeModelIds(input.modelIds);
  const messages = normalizeMessages(input.messages);
  const maxTokens = Number(input.maxTokens ?? 256);
  const temperature = Number(input.temperature ?? 0.2);
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 16 || maxTokens > MAX_OUTPUT_TOKENS) {
    throw new TypeError("maxTokens must be between 16 and 1024.");
  }
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new TypeError("temperature must be between 0 and 2.");
  }

  const fetchImpl = options.fetchImpl || fetch;
  const baseUrl = options.baseUrl || AI_HORDE_BASE_URL;
  if (baseUrl !== AI_HORDE_BASE_URL) {
    throw new Error("AI Horde endpoint override is disabled.");
  }

  const timeoutMs = Number(options.timeoutMs ?? 120_000);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 180_000) {
    throw new TypeError("timeoutMs must be between 1000 and 180000.");
  }

  const headers = {
    Authorization: "Bearer " + AI_HORDE_ANONYMOUS_KEY,
    "Content-Type": "application/json",
    Accept: input.stream === false ? "application/json" : "text/event-stream",
    "X-Title": "ASTRA",
    "User-Agent": "ASTRA-community-inference/1.0"
  };

  let modelResponse;
  try {
    modelResponse = await fetchImpl(baseUrl + "/models", {
      method: "GET",
      headers: { Authorization: headers.Authorization, "X-Title": "ASTRA" },
      signal: AbortSignal.timeout(Math.min(timeoutMs, 15_000))
    });
  } catch {
    return safeError(503, "AI_HORDE_MODEL_DISCOVERY_FAILED");
  }

  if (!modelResponse.ok) {
    return safeError(modelResponse.status === 429 ? 429 : 503, "AI_HORDE_MODEL_DISCOVERY_FAILED");
  }

  const modelCards = await modelResponse.json().catch(() => null);
  const availableModels = selectAvailableModels(modelCards, models);
  if (availableModels.length === 0) {
    return safeError(503, "AI_HORDE_MODEL_UNAVAILABLE");
  }

  const body = {
    models: availableModels,
    messages,
    max_tokens: maxTokens,
    temperature,
    stream: input.stream !== false,
    horde: {
      trusted_workers: true,
      validated_backends: true,
      conformance: "strict",
      availability_mode: "fail_fast",
      max_kudos: 1,
      include_reasoning: false,
      context_fit: "truncate_oldest"
    }
  };

  let response;
  try {
    response = await fetchImpl(baseUrl + "/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch {
    return safeError(503, "AI_HORDE_REQUEST_FAILED");
  }

  if (!response.ok) {
    const status = response.status === 429 ? 429 :
      response.status === 400 || response.status === 404 ? 503 : 502;
    const retryAfter = response.headers.get("Retry-After");
    const errorCode = status === 429 ? "AI_HORDE_RATE_LIMITED" :
      response.status === 404 ? "AI_HORDE_NO_ELIGIBLE_WORKER" :
      response.status === 400 ? "AI_HORDE_REQUEST_NOT_SUPPORTED" :
      "AI_HORDE_UPSTREAM_FAILED";
    const result = safeError(status, errorCode);
    if (retryAfter) result.headers.set("Retry-After", retryAfter);
    return result;
  }

  if (input.stream === false) {
    const payload = await response.json().catch(() => null);
    if (!isRecord(payload) || payload.error) {
      return safeError(502, "AI_HORDE_INVALID_COMPLETION");
    }
    const choices = Array.isArray(payload.choices) ? payload.choices : [];
    if (choices.some(choice =>
      (Array.isArray(choice?.message?.tool_calls) && choice.message.tool_calls.length > 0) ||
      Boolean(choice?.message?.function_call)
    )) {
      return safeError(502, "AI_HORDE_UNEXPECTED_TOOL_CALL");
    }
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: new Headers({
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-ASTRA-Community-Provider": "ai-horde"
      })
    });
  }

  const contentType = response.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("text/event-stream")) {
    return safeError(502, "AI_HORDE_INVALID_STREAM_CONTENT_TYPE");
  }
  const safeBody = createSafeSseBody(response.body);
  if (!safeBody) return safeError(502, "AI_HORDE_EMPTY_STREAM");

  return new Response(safeBody, {
    status: 200,
    headers: new Headers({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      "X-ASTRA-Community-Provider": "ai-horde"
    })
  });
}


function safeSseError(code) {
  const payload = JSON.stringify({
    error: {
      message: "Community inference stream failed; discard any partial response.",
      type: "community_inference_error",
      code
    }
  });
  return "data: " + payload + "\n\ndata: [DONE]\n\n";
}

function eventHasToolCalls(payload) {
  const choices = Array.isArray(payload?.choices) ? payload.choices : [];
  return choices.some(choice =>
    (Array.isArray(choice?.delta?.tool_calls) && choice.delta.tool_calls.length > 0) ||
    (Array.isArray(choice?.message?.tool_calls) && choice.message.tool_calls.length > 0) ||
    Boolean(choice?.delta?.function_call) ||
    Boolean(choice?.message?.function_call)
  );
}

function createSafeSseBody(upstreamBody) {
  if (!upstreamBody) return null;
  const reader = upstreamBody.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const maxFrameBuffer = 256 * 1024;

  return new ReadableStream({
    async start(controller) {
      let buffer = "";
      let stopped = false;

      const sendError = async code => {
        if (stopped) return;
        stopped = true;
        try {
          controller.enqueue(encoder.encode(safeSseError(code)));
        } catch {}
        try {
          await reader.cancel();
        } catch {}
        try {
          controller.close();
        } catch {}
      };

      const processEvent = eventText => {
        if (!eventText) return true;
        const lines = eventText.split(/\r?\n/);
        const dataLines = lines
          .filter(line => line.startsWith("data:"))
          .map(line => line.slice(5).replace(/^ /, ""));
        if (dataLines.length === 0) {
          controller.enqueue(encoder.encode(eventText + "\n\n"));
          return true;
        }

        const data = dataLines.join("\n");
        if (data.trim() === "[DONE]") {
          controller.enqueue(encoder.encode(eventText + "\n\n"));
          stopped = true;
          return false;
        }

        let parsed;
        try {
          parsed = JSON.parse(data);
        } catch {
          controller.enqueue(encoder.encode(safeSseError("AI_HORDE_INVALID_STREAM_FRAME")));
          stopped = true;
          return false;
        }

        if (parsed?.error) {
          controller.enqueue(encoder.encode(safeSseError("AI_HORDE_STREAM_FAILED")));
          stopped = true;
          return false;
        }
        if (eventHasToolCalls(parsed)) {
          controller.enqueue(encoder.encode(safeSseError("AI_HORDE_UNEXPECTED_TOOL_CALL")));
          stopped = true;
          return false;
        }

        controller.enqueue(encoder.encode(eventText + "\n\n"));
        return true;
      };

      try {
        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > maxFrameBuffer) {
            await sendError("AI_HORDE_STREAM_FRAME_TOO_LARGE");
            return;
          }

          while (!stopped) {
            const match = /\r?\n\r?\n/.exec(buffer);
            if (!match) break;
            const eventText = buffer.slice(0, match.index);
            buffer = buffer.slice(match.index + match[0].length);
            if (!processEvent(eventText)) {
              try { await reader.cancel(); } catch {}
              break;
            }
          }
        }

        if (!stopped) {
          buffer += decoder.decode();
          if (buffer.trim()) processEvent(buffer);
        }
        try { controller.close(); } catch {}
      } catch {
        await sendError("AI_HORDE_STREAM_FAILED");
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } catch {}
    }
  });
}

export const AI_HORDE_COMMUNITY_LIMITS = Object.freeze({
  maxMessages: MAX_MESSAGES,
  maxMessageCharacters: MAX_MESSAGE_CHARS,
  maxTotalCharacters: MAX_TOTAL_CHARS,
  maxOutputTokens: MAX_OUTPUT_TOKENS,
  maximumKudosEstimate: 1,
  trustedWorkersOnly: true,
  validatedBackendsOnly: true,
  failFast: true,
  anonymousKeyOnly: true
});
