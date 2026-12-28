import test from "node:test";
import assert from "node:assert/strict";
import {
  ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION,
  createCommunityInferenceLease,
  isCommunityWorkerEligible,
  normalizeCommunityWorkerAnnouncement,
  rankCommunityWorkerCandidates,
  signCommunityWorkerMessage,
  validateControllerBenchmark,
  verifyCommunityWorkerMessage
} from "./worker-protocol.mjs";

const NOW = 1_800_000_000_000;
const MODEL = "Qwen/Qwen3.8-27B";
const REVISION = "sha256:" + "a".repeat(64);

function announcement(overrides = {}) {
  return normalizeCommunityWorkerAnnouncement({
    workerId: "worker-12345678",
    models: [{
      id: MODEL,
      revision: REVISION,
      license: "Apache-2.0",
      runtime: "llama.cpp",
      contextTokens: 32768
    }],
    hardware: { accelerator: "NVIDIA GPU", vramMb: 24576, ramMb: 65536 },
    capabilities: { maxConcurrency: 8, supportsStreaming: true, supportsVision: false },
    hostname: "private-hostname",
    ipAddress: "192.0.2.10",
    env: { SECRET: "never-retain" },
    ...overrides
  });
}

function verifiedWorker() {
  return {
    ...announcement(),
    operatorApproved: true,
    verificationState: "verified",
    heartbeatAt: NOW,
    benchmarks: {
      [MODEL]: {
        modelId: MODEL,
        modelRevision: REVISION,
        measuredAt: NOW - 1_000,
        expiresAt: NOW + 60_000,
        concurrency: 4,
        successRate: 1,
        aggregateOutputTokensPerSecond: 80,
        p10EffectiveOutputTokensPerSecond: 12,
        verification: "controller-challenge"
      }
    }
  };
}

test("normalizes worker announcements and drops identifying or secret fields", () => {
  const worker = announcement();
  assert.equal(worker.protocolVersion, ASTRA_COMMUNITY_WORKER_PROTOCOL_VERSION);
  assert.equal(worker.verificationState, "unverified");
  assert.equal(worker.operatorApproved, false);
  assert.equal(worker.heartbeatAt, null);
  assert.equal("hostname" in worker, false);
  assert.equal("ipAddress" in worker, false);
  assert.equal("env" in worker, false);
  assert.equal(JSON.stringify(worker).includes("private-hostname"), false);
  assert.equal(JSON.stringify(worker).includes("never-retain"), false);
});

test("rejects invalid model digests, unsafe identifiers and excessive concurrency", () => {
  assert.throws(() => announcement({ workerId: "x" }), /workerId/i);
  assert.throws(() => normalizeCommunityWorkerAnnouncement({
    workerId: "worker-12345678",
    models: [{ id: MODEL, revision: "not-a-digest", license: "Apache-2.0", runtime: "llama.cpp", contextTokens: 4096 }],
    hardware: { accelerator: "CPU", vramMb: 0, ramMb: 8192 },
    capabilities: { maxConcurrency: 1 }
  }), /revision/i);
  assert.throws(() => normalizeCommunityWorkerAnnouncement({
    workerId: "worker-12345678",
    models: [{ id: MODEL, revision: REVISION, license: "Apache-2.0", runtime: "llama.cpp", contextTokens: 4096 }],
    hardware: { accelerator: "CPU", vramMb: 0, ramMb: 8192 },
    capabilities: { maxConcurrency: 65 }
  }), /maxConcurrency/i);
});

test("requires trusted controller proof before a worker benchmark can be accepted", () => {
  const worker = announcement();
  const artifact = {
    challengeId: "challenge-12345678",
    model: MODEL,
    modelRevision: REVISION,
    measuredAt: NOW - 1_000,
    expiresAt: NOW + 60_000,
    concurrency: 4,
    successRate: 1,
    aggregateOutputTokensPerSecond: 80,
    p10EffectiveOutputTokensPerSecond: 12
  };
  assert.deepEqual(validateControllerBenchmark(worker, artifact, { nowMs: NOW }), {
    eligible: false,
    reason: "CONTROLLER_CHALLENGE_NOT_VERIFIED"
  });
  const accepted = validateControllerBenchmark(worker, artifact, {
    nowMs: NOW,
    controllerProof: {
      signatureVerified: true,
      workerId: worker.workerId,
      challengeId: artifact.challengeId,
      modelId: MODEL,
      modelRevision: REVISION
    }
  });
  assert.equal(accepted.eligible, true);
  assert.equal(accepted.benchmark.verification, "controller-challenge");
});

test("rejects expired, stale, overloaded or slow benchmark attestations", () => {
  const worker = announcement();
  const base = {
    challengeId: "challenge-12345678",
    model: MODEL,
    modelRevision: REVISION,
    measuredAt: NOW - 1_000,
    expiresAt: NOW + 60_000,
    concurrency: 4,
    successRate: 1,
    aggregateOutputTokensPerSecond: 80,
    p10EffectiveOutputTokensPerSecond: 12
  };
  const proof = {
    signatureVerified: true,
    workerId: worker.workerId,
    challengeId: base.challengeId,
    modelId: MODEL,
    modelRevision: REVISION
  };
  assert.equal(validateControllerBenchmark(worker, { ...base, expiresAt: NOW - 1 }, { nowMs: NOW, controllerProof: proof }).reason, "BENCHMARK_EXPIRED_OR_STALE");
  assert.equal(validateControllerBenchmark(worker, { ...base, p10EffectiveOutputTokensPerSecond: 9 }, { nowMs: NOW, controllerProof: proof }).reason, "BENCHMARK_BELOW_CAPACITY_POLICY");
  assert.equal(validateControllerBenchmark(worker, { ...base, successRate: 0.95 }, { nowMs: NOW, controllerProof: proof }).reason, "BENCHMARK_BELOW_CAPACITY_POLICY");
  assert.equal(validateControllerBenchmark(worker, { ...base, concurrency: 9 }, { nowMs: NOW, controllerProof: proof }).reason, "BENCHMARK_BELOW_CAPACITY_POLICY");
});

test("only operator-approved, freshly heartbeating, benchmark-verified workers are eligible", () => {
  const worker = verifiedWorker();
  assert.equal(isCommunityWorkerEligible(worker, { nowMs: NOW, modelId: MODEL, activeLeases: 0 }), true);
  assert.equal(isCommunityWorkerEligible({ ...worker, operatorApproved: false }, { nowMs: NOW, modelId: MODEL }), false);
  assert.equal(isCommunityWorkerEligible({ ...worker, heartbeatAt: NOW - 60_000 }, { nowMs: NOW, modelId: MODEL }), false);
  assert.equal(isCommunityWorkerEligible(worker, { nowMs: NOW, modelId: MODEL, activeLeases: 4 }), false);
});

test("ranks only eligible workers by load and measured throughput", () => {
  const leastLoaded = {
    ...verifiedWorker(),
    workerId: "worker-abcdefgh",
    heartbeatAt: NOW
  };
  const busier = {
    ...verifiedWorker(),
    workerId: "worker-bcdefghi",
    heartbeatAt: NOW
  };
  const unapproved = {
    ...verifiedWorker(),
    workerId: "worker-cdefghij",
    operatorApproved: false
  };
  const stale = {
    ...verifiedWorker(),
    workerId: "worker-defghijk",
    heartbeatAt: NOW - 60_000
  };

  const ranked = rankCommunityWorkerCandidates(
    [busier, unapproved, stale, leastLoaded],
    {
      modelId: MODEL,
      nowMs: NOW,
      activeLeaseCounts: {
        [leastLoaded.workerId]: 0,
        [busier.workerId]: 2
      }
    }
  );

  assert.deepEqual(ranked.map(worker => worker.workerId), [
    leastLoaded.workerId,
    busier.workerId
  ]);
  assert.equal(ranked[0].availableSlots, 4);
  assert.equal(ranked[1].availableSlots, 2);
  assert.equal(ranked.some(worker => worker.workerId === unapproved.workerId), false);
  assert.equal(ranked.some(worker => worker.workerId === stale.workerId), false);
  assert.equal(rankCommunityWorkerCandidates([leastLoaded], { modelId: MODEL, nowMs: NOW, limit: 1 }).length, 1);
});

test("leases require explicit per-request community consent and expose only a minimal payload", () => {
  const worker = verifiedWorker();
  const input = {
    worker,
    modelId: MODEL,
    requestId: "request-12345678",
    leaseId: "lease-12345678",
    messages: [{ role: "user", content: "Explain photosynthesis." }],
    maxTokens: 128,
    temperature: 0.2,
    consent: { granted: true, scope: "community-inference", receiptId: "receipt-12345678" },
    userId: "private-account-id",
    memory: { secret: "private-memory" },
    connectedApps: { gmail: "private-mail" },
    toolCredentials: { secret: "tool-key" }
  };
  const lease = createCommunityInferenceLease(input, { nowMs: NOW });
  assert.equal(lease.type, "inference.lease");
  assert.equal(lease.workerId, worker.workerId);
  assert.equal(lease.messages[0].content, "Explain photosynthesis.");
  assert.equal(lease.privacy.profile, "user-consented-content-only");
  assert.equal("userId" in lease, false);
  assert.equal("memory" in lease, false);
  assert.equal("connectedApps" in lease, false);
  assert.equal("toolCredentials" in lease, false);
  assert.equal(JSON.stringify(lease).includes("private-memory"), false);
  assert.equal(JSON.stringify(lease).includes("private-mail"), false);
});

test("requires consent and strips arbitrary message fields before dispatch", () => {
  const worker = verifiedWorker();
  const base = {
    worker,
    modelId: MODEL,
    requestId: "request-12345678",
    leaseId: "lease-12345678",
    messages: [{ role: "user", content: "Hello" }],
    consent: { granted: true, scope: "community-inference", receiptId: "receipt-12345678" }
  };
  assert.throws(() => createCommunityInferenceLease({ ...base, consent: { granted: false } }, { nowMs: NOW }), /CONSENT_REQUIRED/);
  assert.throws(() => createCommunityInferenceLease({ ...base, messages: [{ role: "system", content: "private system instruction" }] }, { nowMs: NOW }), /supported role/);
  const lease = createCommunityInferenceLease({
    ...base,
    messages: [{ role: "assistant", content: "hello", tool_calls: [{ id: "tool" }], privateField: "must-not-cross-boundary" }]
  }, { nowMs: NOW });
  assert.deepEqual(lease.messages, [{ role: "assistant", content: "hello" }]);
  assert.equal(JSON.stringify(lease).includes("must-not-cross-boundary"), false);
});

test("HMAC messages reject tampering, expiry and replayed nonces", async () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const payload = {
    workerId: "worker-12345678",
    action: "heartbeat",
    issuedAt: NOW,
    nonce: "nonce-12345678"
  };
  const signature = await signCommunityWorkerMessage(secret, payload);
  const consumed = new Set();
  const consumeNonce = async nonce => {
    if (consumed.has(nonce)) return false;
    consumed.add(nonce);
    return true;
  };

  assert.deepEqual(await verifyCommunityWorkerMessage({
    secret, payload, signature, nowMs: NOW, consumeNonce
  }), { valid: true });
  assert.equal((await verifyCommunityWorkerMessage({
    secret, payload, signature, nowMs: NOW, consumeNonce
  })).reason, "NONCE_REPLAYED");
  assert.equal((await verifyCommunityWorkerMessage({
    secret, payload: { ...payload, action: "register" }, signature,
    nowMs: NOW, consumeNonce: async () => true
  })).reason, "SIGNATURE_INVALID");
  assert.equal((await verifyCommunityWorkerMessage({
    secret, payload, signature, nowMs: NOW + 120_000, consumeNonce: async () => true
  })).reason, "MESSAGE_EXPIRED");
});

test("fails closed when nonce persistence or signing material is unavailable", async () => {
  const secret = "0123456789abcdef0123456789abcdef";
  const payload = {
    workerId: "worker-12345678",
    action: "heartbeat",
    issuedAt: NOW,
    nonce: "nonce-abcdefgh"
  };
  const signature = await signCommunityWorkerMessage(secret, payload);
  assert.equal((await verifyCommunityWorkerMessage({
    secret, payload, signature, nowMs: NOW
  })).reason, "INVALID_VERIFICATION_INPUT");
  assert.equal((await verifyCommunityWorkerMessage({
    secret, payload, signature, nowMs: NOW,
    consumeNonce: async () => { throw new Error("database unavailable"); }
  })).reason, "NONCE_STORE_UNAVAILABLE");
  await assert.rejects(() => signCommunityWorkerMessage("short", payload), /32 characters/);
});
