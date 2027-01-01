export const ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION = 1;
export const ASTRA_COMMUNITY_WORKER_LIMITS = Object.freeze({
  heartbeatTtlMs: 45_000,
  benchmarkMaxAgeMs: 24 * 60 * 60 * 1000,
  maxLeaseTtlMs: 10 * 60 * 1000,
  minHmacSecretLength: 32,
  maxModelsPerWorker: 8,
  maxMessages: 32,
  maxMessageCharacters: 32_000,
  maxTotalMessageCharacters: 64_000
});

const WORKER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const MODEL_REVISION_PATTERN = /^sha256:[a-f0-9]{64}$/i;
const ROLES = new Set(["user", "assistant"]);

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function boundedInteger(value, label, min, max) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new TypeError(label + " must be an integer between " + min + " and " + max + ".");
  }
  return parsed;
}

function boundedString(value, label, max, pattern = null) {
  if (typeof value !== "string") throw new TypeError(label + " must be a string.");
  const result = value.trim();
  if (!result || result.length > max || (pattern && !pattern.test(result))) {
    throw new TypeError(label + " is invalid.");
  }
  return result;
}

function parseTimestamp(value, label) {
  const parsed = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new TypeError(label + " must be a valid timestamp.");
  }
  return parsed;
}

/**
 * Normalize untrusted worker-advertised metadata. The result is deliberately
 * unverified and must never be treated as available capacity.
 */
export function normalizeCommunityWorkerAnnouncement(input) {
  if (!isRecord(input)) throw new TypeError("Worker announcement must be an object.");
  const workerId = boundedString(input.workerId, "workerId", 64, WORKER_ID_PATTERN);
  if (!Array.isArray(input.models) || input.models.length === 0 ||
      input.models.length > ASTRA_COMMUNITY_WORKER_LIMITS.maxModelsPerWorker) {
    throw new TypeError("models must contain between 1 and 8 model declarations.");
  }

  const seenModels = new Set();
  const models = input.models.map((model, index) => {
    if (!isRecord(model)) throw new TypeError("models[" + index + "] must be an object.");
    const id = boundedString(model.id, "models[" + index + "].id", 160);
    if (seenModels.has(id)) throw new TypeError("Duplicate model identifier: " + id);
    seenModels.add(id);
    const revision = boundedString(model.revision, "models[" + index + "].revision", 71, MODEL_REVISION_PATTERN);
    const license = boundedString(model.license, "models[" + index + "].license", 80);
    const runtime = boundedString(model.runtime, "models[" + index + "].runtime", 80);
    const contextTokens = boundedInteger(model.contextTokens, "contextTokens", 1024, 1_000_000);
    return Object.freeze({ id, revision: revision.toLowerCase(), license, runtime, contextTokens });
  });

  if (!isRecord(input.hardware)) throw new TypeError("hardware must be an object.");
  const hardware = Object.freeze({
    accelerator: boundedString(input.hardware.accelerator, "hardware.accelerator", 100),
    vramMb: boundedInteger(input.hardware.vramMb, "hardware.vramMb", 0, 2_000_000),
    ramMb: boundedInteger(input.hardware.ramMb, "hardware.ramMb", 512, 4_000_000)
  });

  const capabilities = isRecord(input.capabilities) ? input.capabilities : {};
  const normalizedCapabilities = Object.freeze({
    maxConcurrency: boundedInteger(capabilities.maxConcurrency, "capabilities.maxConcurrency", 1, 64),
    supportsStreaming: capabilities.supportsStreaming === true,
    supportsVision: capabilities.supportsVision === true
  });

  // Hostnames, IPs, MAC addresses, usernames, file paths, environment
  // variables, free-form descriptions and unknown fields are discarded.
  return Object.freeze({
    protocolVersion: ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
    workerId,
    models: Object.freeze(models),
    hardware,
    capabilities: normalizedCapabilities,
    verificationState: "unverified",
    operatorApproved: false,
    heartbeatAt: null,
    benchmarks: Object.freeze({})
  });
}

export function validateControllerBenchmark(worker, artifact, options = {}) {
  if (!isRecord(worker) || !isRecord(artifact)) {
    throw new TypeError("Worker and benchmark artifact are required.");
  }

  const nowMs = Number(options.nowMs ?? Date.now());
  const targetTokensPerSecond = Number(options.targetTokensPerSecond ?? 10);
  if (!Number.isFinite(nowMs) || nowMs <= 0) throw new TypeError("nowMs is invalid.");
  if (!Number.isFinite(targetTokensPerSecond) || targetTokensPerSecond <= 0) {
    throw new TypeError("targetTokensPerSecond must be positive.");
  }

  const proof = options.controllerProof;
  if (!isRecord(proof) || proof.signatureVerified !== true ||
      proof.workerId !== worker.workerId || proof.challengeId !== artifact.challengeId ||
      proof.modelId !== artifact.model || proof.modelRevision !== artifact.modelRevision) {
    return { eligible: false, reason: "CONTROLLER_CHALLENGE_NOT_VERIFIED" };
  }

  const model = worker.models?.find(entry =>
    entry.id === artifact.model && entry.revision === artifact.modelRevision
  );
  if (!model) return { eligible: false, reason: "MODEL_REVISION_NOT_DECLARED" };

  let verifiedAt;
  let expiresAt;
  try {
    verifiedAt = parseTimestamp(artifact.measuredAt, "measuredAt");
    expiresAt = parseTimestamp(artifact.expiresAt, "expiresAt");
  } catch {
    return { eligible: false, reason: "BENCHMARK_TIMESTAMP_INVALID" };
  }

  const maxAge = Number(options.maxAgeMs ?? ASTRA_COMMUNITY_WORKER_LIMITS.benchmarkMaxAgeMs);
  if (verifiedAt > nowMs + 30_000 || nowMs - verifiedAt > maxAge ||
      expiresAt <= nowMs || expiresAt > verifiedAt + maxAge) {
    return { eligible: false, reason: "BENCHMARK_EXPIRED_OR_STALE" };
  }

  const concurrency = Number(artifact.concurrency);
  const successRate = Number(artifact.successRate);
  const aggregateTps = Number(artifact.aggregateOutputTokensPerSecond);
  const p10Tps = Number(artifact.p10EffectiveOutputTokensPerSecond);
  if (!Number.isSafeInteger(concurrency) || concurrency < 1 ||
      concurrency > worker.capabilities.maxConcurrency ||
      !Number.isFinite(successRate) || successRate < 0.99 || successRate > 1 ||
      !Number.isFinite(aggregateTps) || aggregateTps <= 0 ||
      !Number.isFinite(p10Tps) || p10Tps < targetTokensPerSecond) {
    return { eligible: false, reason: "BENCHMARK_BELOW_CAPACITY_POLICY" };
  }

  return {
    eligible: true,
    benchmark: Object.freeze({
      modelId: model.id,
      modelRevision: model.revision,
      challengeId: artifact.challengeId,
      measuredAt: verifiedAt,
      expiresAt,
      concurrency,
      successRate,
      aggregateOutputTokensPerSecond: aggregateTps,
      p10EffectiveOutputTokensPerSecond: p10Tps,
      verification: "controller-challenge"
    })
  };
}

export function isCommunityWorkerEligible(worker, options = {}) {
  if (!isRecord(worker) || worker.protocolVersion !== ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION ||
      worker.operatorApproved !== true || worker.verificationState !== "verified") return false;

  const nowMs = Number(options.nowMs ?? Date.now());
  const heartbeatTtlMs = Number(options.heartbeatTtlMs ?? ASTRA_COMMUNITY_WORKER_LIMITS.heartbeatTtlMs);
  const heartbeatAt = Number(worker.heartbeatAt);
  if (!Number.isFinite(heartbeatAt) || nowMs - heartbeatAt > heartbeatTtlMs ||
      heartbeatAt > nowMs + 5_000) return false;

  const modelId = options.modelId;
  const benchmark = worker.benchmarks?.[modelId];
  if (!benchmark || benchmark.expiresAt <= nowMs || benchmark.measuredAt > nowMs ||
      benchmark.verification !== "controller-challenge") return false;

  const activeLeases = Number(options.activeLeases ?? 0);
  const maxConcurrency = Number(worker.capabilities?.maxConcurrency);
  const benchmarkConcurrency = Number(benchmark.concurrency);
  return Number.isSafeInteger(activeLeases) && activeLeases >= 0 &&
    Number.isSafeInteger(maxConcurrency) && maxConcurrency > 0 &&
    Number.isSafeInteger(benchmarkConcurrency) && benchmarkConcurrency > 0 &&
    activeLeases < Math.min(maxConcurrency, benchmarkConcurrency);
}

/**
 * Rank fresh, approved and benchmark-verified workers for a scheduler to claim.
 * This is a read-only candidate view, not an atomic lease reservation. The
 * durable scheduler must still claim a slot transactionally before dispatch.
 */
export function rankCommunityWorkerCandidates(workers, options = {}) {
  if (!Array.isArray(workers)) throw new TypeError("workers must be an array.");
  const modelId = boundedString(options.modelId, "modelId", 160);
  const nowMs = Number(options.nowMs ?? Date.now());
  const activeLeaseCounts = isRecord(options.activeLeaseCounts) ? options.activeLeaseCounts : {};
  const limit = boundedInteger(options.limit ?? 16, "limit", 1, 100);
  const candidates = [];

  for (const worker of workers) {
    const activeLeases = Number(activeLeaseCounts[worker?.workerId] ?? 0);
    if (!isCommunityWorkerEligible(worker, { nowMs, modelId, activeLeases })) continue;
    const benchmark = worker.benchmarks[modelId];
    const capacity = Math.min(worker.capabilities.maxConcurrency, benchmark.concurrency);
    candidates.push({
      workerId: worker.workerId,
      modelId,
      modelRevision: benchmark.modelRevision,
      activeLeases,
      availableSlots: capacity - activeLeases,
      concurrency: capacity,
      loadRatio: activeLeases / capacity,
      p10EffectiveOutputTokensPerSecond: benchmark.p10EffectiveOutputTokensPerSecond,
      aggregateOutputTokensPerSecond: benchmark.aggregateOutputTokensPerSecond
    });
  }

  candidates.sort((left, right) =>
    left.loadRatio - right.loadRatio ||
    right.p10EffectiveOutputTokensPerSecond - left.p10EffectiveOutputTokensPerSecond ||
    right.aggregateOutputTokensPerSecond - left.aggregateOutputTokensPerSecond ||
    left.workerId.localeCompare(right.workerId)
  );
  return candidates.slice(0, limit);
}

function randomProtocolNonce() {\n  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(24));\n  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");\n}\n\nfunction normalizeMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 ||
      messages.length > ASTRA_COMMUNITY_WORKER_LIMITS.maxMessages) {
    throw new TypeError("messages must contain between 1 and 32 items.");
  }
  let totalCharacters = 0;
  const normalized = messages.map((message, index) => {
    if (!isRecord(message) || !ROLES.has(message.role) || typeof message.content !== "string") {
      throw new TypeError("messages[" + index + "] must contain only a supported role and string content.");
    }
    if (message.content.length === 0 ||
        message.content.length > ASTRA_COMMUNITY_WORKER_LIMITS.maxMessageCharacters) {
      throw new TypeError("messages[" + index + "].content has an invalid length.");
    }
    totalCharacters += message.content.length;
    return Object.freeze({ role: message.role, content: message.content });
  });
  if (totalCharacters > ASTRA_COMMUNITY_WORKER_LIMITS.maxTotalMessageCharacters) {
    throw new TypeError("Combined message content exceeds the community-worker payload limit.");
  }
  return normalized;
}

/**
 * Build the only payload a community model worker may receive. Callers must
 * have explicit per-request consent and must omit private memory, documents,
 * connected-app data, ASTRA credentials and tool execution capabilities.
 */
export function createCommunityInferenceLease(input, options = {}) {
  if (!isRecord(input) || !isRecord(input.worker)) throw new TypeError("Lease input and worker are required.");
  const nowMs = Number(options.nowMs ?? Date.now());
  if (!isCommunityWorkerEligible(input.worker, {
    nowMs,
    modelId: input.modelId,
    activeLeases: options.activeLeases ?? 0
  })) throw new Error("COMMUNITY_WORKER_NOT_ELIGIBLE");

  const consent = input.consent;
  if (!isRecord(consent) || consent.granted !== true ||
      consent.scope !== "community-inference" ||
      typeof consent.receiptId !== "string" || !SAFE_ID_PATTERN.test(consent.receiptId)) {
    throw new Error("COMMUNITY_INFERENCE_CONSENT_REQUIRED");
  }

  const requestId = boundedString(input.requestId, "requestId", 128, SAFE_ID_PATTERN);
  const leaseId = boundedString(input.leaseId, "leaseId", 128, SAFE_ID_PATTERN);
  const model = input.worker.models.find(entry => entry.id === input.modelId);
  if (!model) throw new Error("COMMUNITY_WORKER_MODEL_NOT_AVAILABLE");

  const ttlMs = boundedInteger(input.ttlMs ?? 120_000, "ttlMs", 1_000,
    ASTRA_COMMUNITY_WORKER_LIMITS.maxLeaseTtlMs);
  const maxTokens = boundedInteger(input.maxTokens ?? 1024, "maxTokens", 1, 8192);
  const temperature = Number(input.temperature ?? 0.2);
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
    throw new TypeError("temperature must be between 0 and 2.");
  }

  return Object.freeze({
    protocolVersion: ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
    type: "inference.lease",
    requestId,
    leaseId,
    workerId: input.worker.workerId,
    model: model.id,
    modelRevision: model.revision,
    issuedAt: nowMs,
    expiresAt: nowMs + ttlMs,
    messages: Object.freeze(normalizeMessages(input.messages)),
    generation: Object.freeze({ maxTokens, temperature }),
    privacy: Object.freeze({
      profile: "user-consented-content-only",
      consentReceiptId: consent.receiptId,
      includesUserIdentity: false,
      includesConnectedAppCredentials: false,
      includesToolExecutionCredentials: false
    })
  });
}

function stableJson(value) {
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  if (!isRecord(value)) return JSON.stringify(value);
  const keys = Object.keys(value).sort();
  return "{" + keys.map(key => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}";
}

function toHex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new TypeError("HMAC signature must be a 32-byte hexadecimal value.");
  }
  return new Uint8Array(value.match(/.{2}/g).map(part => parseInt(part, 16)));
}

async function importHmacKey(secret) {
  if (typeof secret !== "string" ||
      secret.length < ASTRA_COMMUNITY_WORKER_LIMITS.minHmacSecretLength) {
    throw new TypeError("Worker signing secret must contain at least 32 characters.");
  }
  if (!globalThis.crypto?.subtle) throw new Error("WebCrypto is unavailable.");
  return globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signCommunityWorkerMessage(secret, payload) {
  if (!isRecord(payload)) throw new TypeError("Signed payload must be an object.");
  const key = await importHmacKey(secret);
  const bytes = new TextEncoder().encode(stableJson(payload));
  const signature = await globalThis.crypto.subtle.sign("HMAC", key, bytes);
  return toHex(signature);
}

/**
 * Verify an HMAC envelope, enforce clock skew, and atomically consume its nonce.
 * consumeNonce must be backed by a durable compare-and-set store in production.
 */
export async function verifyCommunityWorkerMessage({
  secret, payload, signature, nowMs = Date.now(),
  maxClockSkewMs = 60_000, consumeNonce
}) {
  if (!isRecord(payload) || typeof consumeNonce !== "function") {
    return { valid: false, reason: "INVALID_VERIFICATION_INPUT" };
  }

  const issuedAt = Number(payload.issuedAt);
  if (!Number.isFinite(issuedAt) || Math.abs(nowMs - issuedAt) > maxClockSkewMs) {
    return { valid: false, reason: "MESSAGE_EXPIRED" };
  }
  if (typeof payload.nonce !== "string" || !SAFE_ID_PATTERN.test(payload.nonce)) {
    return { valid: false, reason: "INVALID_NONCE" };
  }

  try {
    const key = await importHmacKey(secret);
    const bytes = new TextEncoder().encode(stableJson(payload));
    const signatureBytes = fromHex(signature);
    const valid = await globalThis.crypto.subtle.verify("HMAC", key, signatureBytes, bytes);
    if (!valid) return { valid: false, reason: "SIGNATURE_INVALID" };
  } catch {
    return { valid: false, reason: "SIGNATURE_INVALID" };
  }

  let consumed = false;
  try {
    consumed = await consumeNonce(payload.nonce, issuedAt + maxClockSkewMs);
  } catch {
    return { valid: false, reason: "NONCE_STORE_UNAVAILABLE" };
  }
  if (consumed !== true) return { valid: false, reason: "NONCE_REPLAYED" };
  return { valid: true };
}
