import {
  ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
  signCommunityWorkerMessage,
  verifyCommunityWorkerMessage
} from "./worker-protocol.mjs";

const WORKER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const MODEL_REVISION_PATTERN = /^sha256:[a-f0-9]{64}$/;
const NONCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const MAX_RESPONSE_BYTES = 8192;
const MAX_OUTPUT_CHARS = 4096;
const DEFAULT_TIMEOUT_MS = 30_000;

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function randomNonce() {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure randomness is unavailable.");
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}

function validateGatewayUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError("NADI_WORKER_GATEWAY_URL must be a valid HTTPS origin.");
  }
  const hostname = url.hostname.toLowerCase();
  const isIpLiteral = hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
  if (url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash || isIpLiteral ||
      hostname === "localhost" || hostname.endsWith(".localhost") ||
      hostname.endsWith(".local")) {
    throw new TypeError("NADI worker gateway must be a public HTTPS origin without credentials or path.");
  }
  return url.origin;
}

async function readBoundedJson(response) {
  const contentType = response.headers.get("content-type") || "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw new Error("NADI_WORKER_RESPONSE_CONTENT_TYPE_INVALID");
  }
  const declaredLength = Number(response.headers.get("content-length") || 0);
  if (declaredLength > MAX_RESPONSE_BYTES) throw new Error("NADI_WORKER_RESPONSE_TOO_LARGE");
  if (!response.body?.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
      throw new Error("NADI_WORKER_RESPONSE_TOO_LARGE");
    }
    return JSON.parse(text);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("NADI_WORKER_RESPONSE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

function validateResponseShape(envelope, request) {
  if (!isRecord(envelope) || !isRecord(envelope.payload) ||
      typeof envelope.signature !== "string") {
    throw new Error("NADI_WORKER_RESPONSE_ENVELOPE_INVALID");
  }
  const payload = envelope.payload;
  const expectedKeys = [
    "challengeId", "challengeIndex", "issuedAt", "modelId", "modelRevision",
    "nonce", "protocolVersion", "text", "type", "workerId"
  ].sort();
  if (Object.keys(payload).sort().join("|") !== expectedKeys.join("|") ||
      payload.protocolVersion !== ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION ||
      payload.type !== "benchmark.result" ||
      payload.workerId !== request.workerId ||
      payload.modelId !== request.modelId ||
      payload.modelRevision !== request.modelRevision ||
      payload.challengeId !== request.challengeId ||
      payload.challengeIndex !== request.challenge.index ||
      typeof payload.text !== "string" || payload.text.length < 1 ||
      payload.text.length > MAX_OUTPUT_CHARS ||
      !NONCE_PATTERN.test(payload.nonce || "")) {
    throw new Error("NADI_WORKER_RESPONSE_BINDING_INVALID");
  }
  return payload;
}

/**
 * Build the benchmark-only outbound transport.
 *
 * The gateway origin and worker-secret resolver are trusted server configuration.
 * Neither is accepted from benchmark input, worker metadata, or user requests.
 * The gateway route is fixed; redirects are never followed.
 */
export function createAuthenticatedWorkerTransport({
  gatewayUrl,
  getWorkerSecret,
  consumeResponseNonce,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  const origin = validateGatewayUrl(gatewayUrl);
  if (typeof getWorkerSecret !== "function" ||
      typeof consumeResponseNonce !== "function" ||
      typeof fetchImpl !== "function") {
    throw new TypeError("Trusted worker secret, nonce store and fetch adapters are required.");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60_000) {
    throw new TypeError("timeoutMs must be between 1000 and 60000.");
  }

  return async function runInference(input) {
    if (!isRecord(input) || !isRecord(input.challenge) ||
        !WORKER_ID_PATTERN.test(input.workerId || "") ||
        typeof input.modelId !== "string" || !input.modelId.trim() ||
        input.modelId.length > 160 ||
        !MODEL_REVISION_PATTERN.test(input.modelRevision || "") ||
        typeof input.challenge.prompt !== "string" ||
        input.challenge.prompt.length < 1 || input.challenge.prompt.length > 2048 ||
        !Number.isSafeInteger(input.challenge.index) || input.challenge.index < 0 ||
        typeof input.challengeId !== "string" || !NONCE_PATTERN.test(input.challengeId)) {
      throw new TypeError("NADI benchmark transport input is invalid.");
    }

    const secret = await getWorkerSecret(input.workerId);
    if (typeof secret !== "string" || secret.length < 32) {
      throw new Error("NADI_WORKER_AUTHENTICATION_NOT_CONFIGURED");
    }

    const issuedAt = now();
    if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0) {
      throw new Error("NADI_WORKER_TRUSTED_CLOCK_UNAVAILABLE");
    }
    const payload = Object.freeze({
      protocolVersion: ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
      type: "benchmark.challenge",
      workerId: input.workerId,
      modelId: input.modelId,
      modelRevision: input.modelRevision,
      challengeId: input.challengeId,
      challengeIndex: input.challenge.index,
      issuedAt,
      nonce: randomNonce(),
      prompt: input.challenge.prompt
    });
    const signature = await signCommunityWorkerMessage(secret, payload);
    const url = origin + "/v1/benchmark";
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = input.signal
      ? AbortSignal.any([input.signal, timeoutSignal])
      : timeoutSignal;

    let response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          "content-type": "application/json",
          "accept": "application/json",
          "cache-control": "no-store",
          "x-nadi-signature": signature
        },
        body: JSON.stringify(payload)
      });
    } catch {
      throw new Error("NADI_WORKER_TRANSPORT_FAILED");
    }
    if (!response.ok) throw new Error("NADI_WORKER_HTTP_" + response.status);

    const envelope = await readBoundedJson(response);
    const responsePayload = validateResponseShape(envelope, input);
    const verified = await verifyCommunityWorkerMessage({
      secret,
      payload: responsePayload,
      signature: envelope.signature,
      nowMs: now(),
      consumeNonce: consumeResponseNonce
    });
    if (!verified.valid) throw new Error("NADI_WORKER_RESPONSE_" + verified.reason);
    return responsePayload.text;
  };
}
