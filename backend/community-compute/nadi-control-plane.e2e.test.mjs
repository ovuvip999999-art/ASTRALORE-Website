import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createNadiConsentReceipt } from "./consent-receipt-issuer.mjs";
import { createNadiDispatchAuthorizationService } from "./dispatch-authorization.mjs";
import { createNadiGateway } from "./gateway-core.mjs";
import { createSqliteNadiStore } from "./sqlite-store.mjs";
import { signCommunityWorkerMessage } from "./worker-protocol.mjs";

// This integration test exercises authorization plus the existing benchmark-only
// gateway. It deliberately uses a synthetic task, never a real user prompt, and
// does not add or enable a production inference/dispatch route.
const MODEL_ID = "nadi-test/instruct";
const MODEL_REVISION = "sha256:" + "a".repeat(64);
const WORKER_ID = "worker-e2e-0001";
const WORKER_SECRET = "nadi-e2e-worker-secret-minimum-32-characters";
const ADMIN_TOKEN = "nadi-e2e-admin-token-minimum-32-characters";
const MASTER_KEY = "nadi-e2e-master-key-minimum-32-characters";
const SYNTHETIC_TASK = "NADI synthetic benchmark: return the word READY.";

function request(path, body, headers = {}) {
  return new Request("https://nadi-e2e.test" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? headers : { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

function memoryAuthorizationStore() {
  const byId = new Map();
  const byRequest = new Map();
  return {
    async create(record) {
      if (byId.has(record.permitId) || byRequest.has(record.requestId)) {
        throw new Error("DUPLICATE_AUTHORIZATION");
      }
      byId.set(record.permitId, { ...record });
      byRequest.set(record.requestId, record.permitId);
    },
    async get(id) {
      const value = byId.get(id);
      return value ? { ...value } : null;
    },
    async getByRequestId(id) {
      const permitId = byRequest.get(id);
      const value = permitId && byId.get(permitId);
      return value ? { ...value } : null;
    },
    async consume(id, binding, now) {
      const value = byId.get(id);
      if (!value || value.status !== "authorized" || value.expiresAt <= now ||
          value.requestId !== binding.requestId || value.modelId !== binding.modelId ||
          value.modelRevision !== binding.modelRevision ||
          value.payloadSha256 !== binding.payloadSha256) return null;
      value.status = "consumed";
      return { ...value };
    },
    async revoke(id, now) {
      const value = byId.get(id);
      if (!value || value.status !== "authorized" || value.expiresAt <= now) return null;
      value.status = "settling";
      value.settlementStars = 0;
      return { ...value };
    },
    async beginSettlement(id, actualStars) {
      const value = byId.get(id);
      if (!value) return null;
      if (value.status === "settled") {
        return { alreadySettled: true, result: value.settlementResult };
      }
      if (value.status === "settling" && value.settlementStars !== actualStars) return null;
      if (!["authorized", "consumed", "settling"].includes(value.status)) return null;
      value.status = "settling";
      value.settlementStars = actualStars;
      return { alreadySettled: false, record: { ...value } };
    },
    async completeSettlement(id, { actualStars }) {
      const value = byId.get(id);
      if (!value || value.status !== "settling") throw new Error("INVALID_SETTLEMENT_STATE");
      value.status = "settled";
      value.settlementResult = { settled: true, chargedStars: actualStars };
    }
  };
}

async function createAuthorizedFlow() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const signingEnv = {
    NADI_CONSENT_MODEL_ID: MODEL_ID,
    NADI_CONSENT_MODEL_REVISION: MODEL_REVISION,
    NADI_CONSENT_SIGNING_KEY_ID: "astra-consent-e2e-v1",
    NADI_CONSENT_SIGNING_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString()
  };
  const accountRef = "opaque-account-reference-e2e-0001";
  const message = "This is a synthetic consent integration test, not a real user prompt.";
  const issued = await createNadiConsentReceipt({
    env: signingEnv,
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    message,
    explicitConsent: true,
    store: { async getOrCreateAccountRef() { return accountRef; } }
  });
  const payload = {
    messages: [{ role: "user", content: message }],
    generation: { maxTokens: 1024, temperature: 0.6 }
  };
  const authorizationStore = memoryAuthorizationStore();
  const ledgerEvents = [];
  const starsLedger = {
    async reserve(input) {
      ledgerEvents.push({ type: "reserve", ...input });
      return { allowed: true, reservedStars: 12 };
    },
    async settle(input) {
      ledgerEvents.push({ type: "settle", ...input });
      return { settled: true, chargedStars: input.actualStars };
    }
  };
  const authorization = createNadiDispatchAuthorizationService({
    trustedConsentKeys: new Map([[signingEnv.NADI_CONSENT_SIGNING_KEY_ID, publicKey]]),
    authorizationStore,
    starsLedger,
    quoteStars: async () => 12
  });
  const requestId = issued.receiptEnvelope.payload.requestId;
  const permit = await authorization.authorize({
    receiptEnvelope: issued.receiptEnvelope,
    requestId,
    modelId: MODEL_ID,
    modelRevision: MODEL_REVISION,
    payload
  });
  return { authorization, permit, payload, ledgerEvents };
}

async function createBenchmarkGateway() {
  const store = createSqliteNadiStore(":memory:", MASTER_KEY);
  const gateway = createNadiGateway({ store, adminToken: ADMIN_TOKEN });
  const enrollment = await gateway(request("/v1/admin/workers", {
    workerId: WORKER_ID,
    secret: WORKER_SECRET,
    models: [{ id: MODEL_ID, revision: MODEL_REVISION }]
  }, { authorization: "Bearer " + ADMIN_TOKEN }));
  assert.equal(enrollment.status, 200);
  return { gateway, store };
}

test("NADI E2E synthetic path: consent -> Stars authorization -> one-time permit -> benchmark lease -> result -> settlement", async () => {
  const flow = await createAuthorizedFlow();
  const { gateway, store } = await createBenchmarkGateway();
  try {
    assert.equal(flow.ledgerEvents.filter(event => event.type === "reserve").length, 1);
    assert.equal(flow.permit.reservedStars, 12);

    const consumed = await flow.authorization.consume({
      permitId: flow.permit.permitId,
      requestId: flow.permit.requestId,
      modelId: MODEL_ID,
      modelRevision: MODEL_REVISION,
      payload: flow.payload
    });
    assert.equal(consumed.reservationId, flow.ledgerEvents[0].reservationId);

    const challenge = {
      protocolVersion: 1,
      type: "benchmark.challenge",
      workerId: WORKER_ID,
      modelId: MODEL_ID,
      modelRevision: MODEL_REVISION,
      challengeId: randomUUID(),
      challengeIndex: 1,
      issuedAt: Date.now(),
      nonce: "controller-" + randomUUID().replaceAll("-", ""),
      prompt: SYNTHETIC_TASK
    };
    const challengeSignature = await signCommunityWorkerMessage(WORKER_SECRET, challenge);
    const controllerResult = gateway(request("/v1/benchmark", challenge, {
      "x-nadi-signature": challengeSignature
    }));

    let lease;
    for (let attempt = 0; attempt < 50 && !lease; attempt++) {
      const pollPayload = {
        protocolVersion: 1,
        type: "benchmark.poll",
        workerId: WORKER_ID,
        issuedAt: Date.now(),
        nonce: "poll-" + randomUUID().replaceAll("-", "")
      };
      const pollEnvelope = {
        payload: pollPayload,
        signature: await signCommunityWorkerMessage(WORKER_SECRET, pollPayload)
      };
      const response = await gateway(request("/v1/worker/poll", pollEnvelope));
      if (response.status === 200) lease = await response.json();
      else {
        assert.equal(response.status, 204);
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    }
    assert.ok(lease, "synthetic benchmark lease was not claimed");
    assert.equal(lease.payload.prompt, SYNTHETIC_TASK);

    const resultPayload = {
      protocolVersion: 1,
      type: "benchmark.result",
      workerId: WORKER_ID,
      modelId: MODEL_ID,
      modelRevision: MODEL_REVISION,
      challengeId: challenge.challengeId,
      challengeIndex: challenge.challengeIndex,
      issuedAt: Date.now(),
      nonce: "result-" + randomUUID().replaceAll("-", ""),
      text: "READY"
    };
    const resultEnvelope = {
      payload: resultPayload,
      signature: await signCommunityWorkerMessage(WORKER_SECRET, resultPayload)
    };
    const submitted = await gateway(request("/v1/worker/result", resultEnvelope));
    assert.equal(submitted.status, 200);
    assert.deepEqual(await submitted.json(), { accepted: true });
    const controller = await controllerResult;
    assert.equal(controller.status, 200);
    assert.deepEqual((await controller.json()).payload, resultPayload);

    const settled = await flow.authorization.settle({
      permitId: flow.permit.permitId,
      actualStars: 7
    });
    assert.deepEqual(settled, { settled: true, chargedStars: 7 });
    assert.equal(flow.ledgerEvents.at(-1).actualStars, 7);
    assert.equal(flow.ledgerEvents.at(-1).accountRef, "opaque-account-reference-e2e-0001");
    assert.equal((await gateway(request("/healthz"))).status, 200);
    const health = await (await gateway(request("/healthz"))).json();
    assert.equal(health.dispatchEnabled, false);
  } finally {
    store.close();
  }
});

test("NADI E2E cancellation before gateway claim refunds the full Stars reservation", async () => {
  const flow = await createAuthorizedFlow();
  const result = await flow.authorization.revoke({ permitId: flow.permit.permitId });
  assert.deepEqual(result, { revoked: true, refundedStars: 12 });
  const settlement = flow.ledgerEvents.find(event => event.type === "settle");
  assert.equal(settlement.actualStars, 0);
  assert.equal(settlement.accountRef, "opaque-account-reference-e2e-0001");
});
