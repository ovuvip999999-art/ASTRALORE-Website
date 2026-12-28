/**
 * Durable, request-bound consent for community inference.
 *
 * SERVER-ONLY MODULE. Never import this file into browser bundles. The caller
 * must authenticate the user, validate the active session, and obtain an
 * explicit user action before issuing a receipt. The store adapter must call
 * the service-role-only Supabase RPCs defined by the companion migration.
 *
 * No prompt, selected context, credential, memory object, or connected-app data
 * is persisted here. Only SHA-256 digests and bounded binding metadata persist.
 */

export const ASTRA_COMMUNITY_CONSENT_VERSION = 1;
export const ASTRA_COMMUNITY_CONSENT_LIMITS = Object.freeze({
  maxMessages: 32,
  maxMessageCharacters: 16_000,
  maxTotalMessageCharacters: 48_000,
  maxContextItems: 8,
  maxContextItemCharacters: 8_000,
  maxTotalContextCharacters: 16_000,
  maxRequestIdCharacters: 128,
  maxConversationIdCharacters: 128,
  maxModelIdCharacters: 160,
  maxReceiptTtlMs: 10 * 60 * 1000
});

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MODEL_REVISION = /^sha256:[a-f0-9]{64}$/i;
const VERIFIED_RECEIPTS = new WeakSet();

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requiredString(value, label, max, pattern = null) {
  if (typeof value !== "string") throw new TypeError(label + " must be a string.");
  if (!value || value.length > max || (pattern && !pattern.test(value))) {
    throw new TypeError(label + " is invalid.");
  }
  return value;
}

function safeTimestamp(value, label) {
  const result = Number(value);
  if (!Number.isFinite(result) || result <= 0) {
    throw new TypeError(label + " must be a valid timestamp.");
  }
  return result;
}

function stableJson(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Canonical data contains a non-finite number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (!isRecord(value)) throw new TypeError("Canonical data must contain only JSON values.");
  const keys = Object.keys(value).sort();
  return "{" + keys.map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
}

async function sha256(value) {
  if (!globalThis.crypto?.subtle) throw new Error("WEB_CRYPTO_UNAVAILABLE");
  const bytes = new TextEncoder().encode(stableJson(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Reject internal roles rather than silently forwarding them. Extra message
 * properties are discarded, so tool_calls, function_call, metadata, and
 * arbitrary caller fields cannot cross the worker boundary.
 */
export function sanitizeCommunityMessages(messages) {
  const limits = ASTRA_COMMUNITY_CONSENT_LIMITS;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > limits.maxMessages) {
    throw new TypeError("messages must contain between 1 and 32 items.");
  }

  let total = 0;
  return messages.map((message, index) => {
    if (!isRecord(message) || message.role !== "user" ||
        typeof message.content !== "string") {
      throw new TypeError("messages[" + index + "] must be user-authored plain text only; assistant and internal roles are forbidden.");
    }
    if (!message.content.trim() || message.content.length > limits.maxMessageCharacters) {
      throw new TypeError("messages[" + index + "].content has an invalid length.");
    }
    total += message.content.length;
    if (total > limits.maxTotalMessageCharacters) {
      throw new TypeError("Combined message content exceeds the community consent limit.");
    }
    return Object.freeze({ role: message.role, content: message.content });
  });
}

/** Only explicitly selected plain-text context is accepted. */
export function sanitizeSelectedContext(items = []) {
  const limits = ASTRA_COMMUNITY_CONSENT_LIMITS;
  if (!Array.isArray(items) || items.length > limits.maxContextItems) {
    throw new TypeError("selectedContext must contain no more than 8 text items.");
  }
  let total = 0;
  return items.map((item, index) => {
    if (typeof item !== "string" || !item.trim() ||
        item.length > limits.maxContextItemCharacters) {
      throw new TypeError("selectedContext[" + index + "] must be bounded plain text.");
    }
    total += item.length;
    if (total > limits.maxTotalContextCharacters) {
      throw new TypeError("Selected context exceeds the community consent limit.");
    }
    return item;
  });
}

function normalizeGeneration(generation = {}) {
  if (!isRecord(generation)) throw new TypeError("generation must be an object.");
  const maxTokens = Number(generation.maxTokens ?? 1024);
  const temperature = Number(generation.temperature ?? 0.2);
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 8192) {
    throw new TypeError("generation.maxTokens must be between 1 and 8192.");
  }
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new TypeError("generation.temperature must be between 0 and 2.");
  }
  return Object.freeze({ maxTokens, temperature });
}

function normalizeBinding(input, purpose = "community-inference") {
  if (!isRecord(input)) throw new TypeError("Consent binding is required.");
  if (input.explicitConsent !== true) throw new Error("EXPLICIT_COMMUNITY_CONSENT_REQUIRED");
  const messages = sanitizeCommunityMessages(input.messages);
  const selectedContext = sanitizeSelectedContext(input.selectedContext ?? []);
  const generation = normalizeGeneration(input.generation);
  const binding = {
    consentVersion: ASTRA_COMMUNITY_CONSENT_VERSION,
    purpose,
    userId: requiredString(input.userId, "userId", 36, UUID),
    sessionId: requiredString(input.sessionId, "sessionId", 36, UUID),
    conversationId: requiredString(input.conversationId, "conversationId", ASTRA_COMMUNITY_CONSENT_LIMITS.maxConversationIdCharacters, SAFE_ID),
    destinationWorkerId: requiredString(input.destinationWorkerId, "destinationWorkerId", 64, /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/),
    modelId: requiredString(input.modelId, "modelId", ASTRA_COMMUNITY_CONSENT_LIMITS.maxModelIdCharacters),
    modelRevision: requiredString(input.modelRevision, "modelRevision", 71, MODEL_REVISION).toLowerCase(),
    messages,
    selectedContext,
    generation
  };
  return Object.freeze(binding);
}

async function digestBinding(binding) {
  const payloadDigest = await sha256({
    messages: binding.messages,
    selectedContext: binding.selectedContext,
    generation: binding.generation
  });
  const contextDigest = await sha256(binding.selectedContext);
  const bindingDigest = await sha256({
    consentVersion: binding.consentVersion,
    purpose: binding.purpose,
    userId: binding.userId,
    sessionId: binding.sessionId,
    conversationId: binding.conversationId,
    destinationWorkerId: binding.destinationWorkerId,
    modelId: binding.modelId,
    modelRevision: binding.modelRevision,
    payloadDigest,
    contextDigest
  });
  return { payloadDigest, contextDigest, bindingDigest };
}

/**
 * Persist a receipt only after a trusted server has verified the user's
 * authenticated session and received a distinct, explicit consent action.
 *
 * store.insertReceipt must be a server-side service-role adapter. It receives
 * hashes and binding metadata only; never pass plaintext messages to storage.
 */
async function issueReceiptForPurpose(input, options = {}, purpose = "community-inference") {
  const store = options.store;
  if (!store || typeof store.insertReceipt !== "function") {
    throw new TypeError("A trusted durable consent store is required.");
  }
  const nowMs = safeTimestamp(options.nowMs ?? Date.now(), "nowMs");
  const ttlMs = Number(options.ttlMs ?? ASTRA_COMMUNITY_CONSENT_LIMITS.maxReceiptTtlMs);
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1_000 ||
      ttlMs > ASTRA_COMMUNITY_CONSENT_LIMITS.maxReceiptTtlMs) {
    throw new TypeError("Consent receipt TTL must be between 1 second and 10 minutes.");
  }
  const binding = normalizeBinding(input, purpose);
  const digests = await digestBinding(binding);
  const expiresAt = nowMs + ttlMs;
  const receiptId = await store.insertReceipt({
    ...Object.fromEntries(Object.entries(binding).filter(([key]) =>
      !["messages", "selectedContext", "generation"].includes(key))),
    ...digests,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(expiresAt).toISOString()
  });
  if (typeof receiptId !== "string" || !UUID.test(receiptId)) {
    throw new Error("CONSENT_STORE_RETURNED_INVALID_RECEIPT");
  }
  return Object.freeze({
    receiptId,
    purpose: binding.purpose,
    destinationWorkerId: binding.destinationWorkerId,
    modelId: binding.modelId,
    expiresAt
  });
}

/**
 * Atomically consume a receipt for one exact request. The store must compare
 * every binding field, digest, expiry and revocation state in one DB UPDATE.
 * It must reject replay and return true only for the first successful consume.
 */
export async function issueCommunityConsentReceipt(input, options = {}) {\n  return issueReceiptForPurpose(input, options, "community-inference");\n}\n\n/** Preview receipts are categorically ineligible for the real inference consume path. */\nexport async function issueCommunityConsentPreviewReceipt(input, options = {}) {\n  return issueReceiptForPurpose(input, options, "community-consent-preview");\n}\n\nexport async function consumeCommunityConsentReceipt(input, options = {}) {
  const store = options.store;
  if (!store || typeof store.consumeReceipt !== "function") {
    throw new TypeError("A trusted atomic consent store is required.");
  }
  const receiptId = requiredString(input?.receiptId, "receiptId", 36, UUID);
  const requestId = requiredString(input?.requestId, "requestId",
    ASTRA_COMMUNITY_CONSENT_LIMITS.maxRequestIdCharacters, SAFE_ID);
  const binding = normalizeBinding(input);
  const digests = await digestBinding(binding);
  const nowMs = safeTimestamp(options.nowMs ?? Date.now(), "nowMs");

  const consumed = await store.consumeReceipt({
    receiptId,
    requestId,
    ...Object.fromEntries(Object.entries(binding).filter(([key]) =>
      !["messages", "selectedContext", "generation"].includes(key))),
    ...digests,
    consumedAt: new Date(nowMs).toISOString()
  });
  if (consumed !== true) throw new Error("COMMUNITY_INFERENCE_CONSENT_INVALID_OR_UNAVAILABLE");

  const verified = Object.freeze({
    receiptId,
    requestId,
    destinationWorkerId: binding.destinationWorkerId,
    modelId: binding.modelId,
    modelRevision: binding.modelRevision,
    messages: binding.messages,
    selectedContext: binding.selectedContext,
    generation: binding.generation
  });
  VERIFIED_RECEIPTS.add(verified);
  return verified;
}

/**
 * Construct the strict worker payload. A caller cannot create a "verified"
 * receipt by passing { verified: true } or by copying receipt fields.
 */
export function createSanitizedCommunityPayload(verifiedReceipt) {
  if (!verifiedReceipt || !VERIFIED_RECEIPTS.has(verifiedReceipt)) {
    throw new Error("A backend-consumed consent receipt is required.");
  }
  return Object.freeze({
    protocolVersion: ASTRA_COMMUNITY_CONSENT_VERSION,
    type: "inference.lease",
    requestId: verifiedReceipt.requestId,
    workerId: verifiedReceipt.destinationWorkerId,
    model: verifiedReceipt.modelId,
    modelRevision: verifiedReceipt.modelRevision,
    messages: verifiedReceipt.messages,
    selectedContext: verifiedReceipt.selectedContext,
    generation: verifiedReceipt.generation,
    privacy: Object.freeze({
      profile: "user-consented-content-only",
      consentReceiptId: verifiedReceipt.receiptId,
      includesUserIdentity: false,
      includesSessionIdentity: false,
      includesPrivateMemoryByDefault: false,
      includesConnectedAppData: false,
      includesCredentials: false,
      includesToolDefinitions: false,
      permitsToolExecution: false
    })
  });
}


/** Revoke a receipt owned by the authenticated user and bound to this session. */
export async function revokeCommunityConsentReceipt(input, options = {}) {
  const store = options.store;
  if (!store || typeof store.revokeReceipt !== "function") {
    throw new TypeError("A trusted durable consent store is required.");
  }
  const receiptId = requiredString(input?.receiptId, "receiptId", 36, UUID);
  const userId = requiredString(input?.userId, "userId", 36, UUID);
  const sessionId = requiredString(input?.sessionId, "sessionId", 36, UUID);
  return await store.revokeReceipt({ receiptId, userId, sessionId }) === true;
}
