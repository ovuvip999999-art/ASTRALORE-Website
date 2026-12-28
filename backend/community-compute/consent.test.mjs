import test from "node:test";
import assert from "node:assert/strict";
import {
  consumeCommunityConsentReceipt,
  createSanitizedCommunityPayload,
  issueCommunityConsentReceipt,\n  issueCommunityConsentPreviewReceipt,
  revokeCommunityConsentReceipt,
  sanitizeCommunityMessages,
  sanitizeSelectedContext
} from "./consent.mjs";

const NOW = 1_800_000_000_000;
const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const SESSION_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_SESSION_ID = "44444444-4444-4444-8444-444444444444";
const RECEIPT_ID = "55555555-5555-4555-8555-555555555555";
const REVISION = "sha256:" + "a".repeat(64);

function binding(overrides = {}) {
  return {
    userId: USER_ID,
    sessionId: SESSION_ID,
    explicitConsent: true,
    conversationId: "conversation-123456",
    destinationWorkerId: "worker-12345678",
    modelId: "test-model",
    modelRevision: REVISION,
    messages: [{ role: "user", content: "Explain photosynthesis." }],
    selectedContext: ["The user explicitly selected this note."],
    generation: { maxTokens: 256, temperature: 0.2 },
    ...overrides
  };
}

function createStore() {
  const rows = new Map();
  return {
    rows,
    async insertReceipt(row) {
      rows.set(RECEIPT_ID, {
        ...row,
        receiptId: RECEIPT_ID,
        revokedAt: null,
        consumedAt: null,
        consumedRequestId: null
      });
      return RECEIPT_ID;
    },
    async consumeReceipt(input) {
      const row = rows.get(input.receiptId);
      if (!row || row.revokedAt || row.consumedAt ||
          Date.parse(row.expiresAt) <= Date.parse(input.consumedAt)) return false;
      const fields = [
        "userId", "sessionId", "purpose", "consentVersion", "conversationId",
        "destinationWorkerId", "modelId", "modelRevision", "payloadDigest",
        "contextDigest", "bindingDigest"
      ];
      if (fields.some(key => row[key] !== input[key])) return false;
      row.consumedAt = input.consumedAt;
      row.consumedRequestId = input.requestId;
      return true;
    },
    async revokeReceipt({ receiptId, userId, sessionId }) {
      const row = rows.get(receiptId);
      if (!row || row.userId !== userId || row.sessionId !== sessionId || row.revokedAt) return false;
      row.revokedAt = new Date(NOW).toISOString();
      return true;
    }
  };
}

async function issue(store, input = binding(), options = {}) {
  return issueCommunityConsentReceipt(input, { store, nowMs: NOW, ...options });
}

async function consume(store, receipt, input = binding(), requestId = "request-12345678", nowMs = NOW + 1000) {
  return consumeCommunityConsentReceipt({
    ...input,
    receiptId: receipt.receiptId,
    requestId
  }, { store, nowMs });
}

test("issues a short-lived receipt storing digests and binding metadata, never plaintext", async () => {
  const store = createStore();
  const receipt = await issue(store);
  const stored = store.rows.get(receipt.receiptId);
  assert.equal(receipt.purpose, "community-inference");
  assert.equal(receipt.destinationWorkerId, "worker-12345678");
  assert.equal(receipt.expiresAt, NOW + 10 * 60 * 1000);
  assert.equal(stored.userId, USER_ID);
  assert.match(stored.payloadDigest, /^[a-f0-9]{64}$/);
  assert.match(stored.contextDigest, /^[a-f0-9]{64}$/);
  assert.match(stored.bindingDigest, /^[a-f0-9]{64}$/);
  const serialized = JSON.stringify(stored);
  assert.equal(serialized.includes("Explain photosynthesis."), false);
  assert.equal(serialized.includes("explicitly selected this note"), false);
  assert.equal("messages" in stored, false);
  assert.equal("selectedContext" in stored, false);
  assert.equal("generation" in stored, false);
});

test("preview receipts use a distinct purpose and cannot be consumed for inference", async () => {\n  const store = createStore();\n  const preview = await issueCommunityConsentPreviewReceipt(binding(), { store, nowMs: NOW });\n  assert.equal(preview.purpose, "community-consent-preview");\n  assert.equal(store.rows.get(preview.receiptId).purpose, "community-consent-preview");\n  await assert.rejects(consume(store, preview), /CONSENT_INVALID_OR_UNAVAILABLE/);\n  assert.equal(store.rows.get(preview.receiptId).consumedAt, null);\n});\n\ntest("only an atomic, matching receipt can produce a worker payload", async () => {
  const store = createStore();
  const receipt = await issue(store);
  const verified = await consume(store, receipt);
  const payload = createSanitizedCommunityPayload(verified);
  assert.equal(payload.type, "inference.lease");
  assert.equal(payload.workerId, "worker-12345678");
  assert.equal(payload.messages[0].content, "Explain photosynthesis.");
  assert.deepEqual(payload.selectedContext, ["The user explicitly selected this note."]);
  assert.equal(payload.privacy.consentReceiptId, receipt.receiptId);
  assert.equal(payload.privacy.permitsToolExecution, false);
  assert.equal("userId" in payload, false);
  assert.equal("sessionId" in payload, false);
  assert.equal("credentials" in payload, false);
  assert.equal("connectedApps" in payload, false);
  assert.equal("memory" in payload, false);
  assert.equal("toolDefinitions" in payload, false);
});

test("explicit affirmative consent is required before receipt issuance", async () => {
  const store = createStore();
  await assert.rejects(issue(store, binding({ explicitConsent: false })), /EXPLICIT_COMMUNITY_CONSENT_REQUIRED/);
  await assert.rejects(issue(store, binding({ explicitConsent: undefined })), /EXPLICIT_COMMUNITY_CONSENT_REQUIRED/);
});

test("a browser-forged verified flag or copied receipt object is rejected", () => {
  assert.throws(() => createSanitizedCommunityPayload({
    verified: true,
    receiptId: RECEIPT_ID,
    requestId: "request-12345678",
    messages: [{ role: "user", content: "forged" }]
  }), /backend-consumed consent receipt/i);
});

test("receipt is bound to the exact user and authenticated session", async () => {
  for (const overrides of [
    { userId: OTHER_USER_ID },
    { sessionId: OTHER_SESSION_ID }
  ]) {
    const store = createStore();
    const receipt = await issue(store);
    await assert.rejects(
      consume(store, receipt, binding(overrides)),
      /CONSENT_INVALID_OR_UNAVAILABLE/
    );
  }
});

test("receipt is bound to conversation, worker destination, model and model revision", async () => {
  const changes = [
    { conversationId: "conversation-other-123" },
    { destinationWorkerId: "worker-87654321" },
    { modelId: "different-model" },
    { modelRevision: "sha256:" + "b".repeat(64) }
  ];
  for (const change of changes) {
    const store = createStore();
    const receipt = await issue(store);
    await assert.rejects(
      consume(store, receipt, binding(change)),
      /CONSENT_INVALID_OR_UNAVAILABLE/
    );
  }
});

test("prompt, selected context and generation changes invalidate the receipt", async () => {
  const changes = [
    { messages: [{ role: "user", content: "A changed prompt." }] },
    { selectedContext: ["A different selected note."] },
    { generation: { maxTokens: 257, temperature: 0.2 } }
  ];
  for (const change of changes) {
    const store = createStore();
    const receipt = await issue(store);
    await assert.rejects(
      consume(store, receipt, binding(change)),
      /CONSENT_INVALID_OR_UNAVAILABLE/
    );
  }
});

test("expired receipts cannot be consumed", async () => {
  const store = createStore();
  const receipt = await issue(store, binding(), { ttlMs: 1000 });
  await assert.rejects(
    consume(store, receipt, binding(), "request-12345678", NOW + 2000),
    /CONSENT_INVALID_OR_UNAVAILABLE/
  );
});

test("revoked receipts cannot be consumed", async () => {
  const store = createStore();
  const receipt = await issue(store);
  assert.equal(await revokeCommunityConsentReceipt({ receiptId: receipt.receiptId, userId: USER_ID, sessionId: SESSION_ID }, { store }), true);
  await assert.rejects(consume(store, receipt), /CONSENT_INVALID_OR_UNAVAILABLE/);
});

test("a receipt is single-use and rejects replay", async () => {
  const store = createStore();
  const receipt = await issue(store);
  await consume(store, receipt);
  await assert.rejects(
    consume(store, receipt, binding(), "request-87654321"),
    /CONSENT_INVALID_OR_UNAVAILABLE/
  );
});

test("internal system, developer and tool roles are rejected", () => {
  for (const role of ["system", "developer", "tool", "function", "assistant"]) {
    assert.throws(() => sanitizeCommunityMessages([
      { role, content: "internal instruction or tool output" }
    ]), /internal roles are forbidden/i);
  }
});

test("message allowlist strips tool calls and arbitrary properties", () => {
  const messages = sanitizeCommunityMessages([{
    role: "user",
    content: "A normal user message.",
    tool_calls: [{ id: "secret-tool" }],
    function_call: { name: "dangerous" },
    privateMetadata: "must-not-cross"
  }]);
  assert.deepEqual(messages, [{ role: "user", content: "A normal user message." }]);
  assert.equal(JSON.stringify(messages).includes("secret-tool"), false);
  assert.equal(JSON.stringify(messages).includes("must-not-cross"), false);
});

test("rejects oversized messages, context and malformed generation values", () => {
  assert.throws(() => sanitizeCommunityMessages([
    { role: "user", content: "x".repeat(16_001) }
  ]), /invalid length/i);
  assert.throws(() => sanitizeSelectedContext(Array(9).fill("selected")), /no more than 8/i);
  assert.throws(() => sanitizeSelectedContext(["x".repeat(8_001)]), /bounded plain text/i);
});

test("rejects invalid receipt lifetime and malformed request identifiers", async () => {
  const store = createStore();
  await assert.rejects(issue(store, binding(), { ttlMs: 11 * 60 * 1000 }), /TTL/i);
  const receipt = await issue(store);
  await assert.rejects(
    consume(store, receipt, binding(), "bad"),
    /requestId is invalid/i
  );
});


test("revocation is restricted to the receipt owner and bound session", async () => {
  const store = createStore();
  const receipt = await issue(store);
  assert.equal(await revokeCommunityConsentReceipt({
    receiptId: receipt.receiptId, userId: OTHER_USER_ID, sessionId: SESSION_ID
  }, { store }), false);
  assert.equal(await revokeCommunityConsentReceipt({
    receiptId: receipt.receiptId, userId: USER_ID, sessionId: OTHER_SESSION_ID
  }, { store }), false);
  assert.equal(await revokeCommunityConsentReceipt({
    receiptId: receipt.receiptId, userId: USER_ID, sessionId: SESSION_ID
  }, { store }), true);
});
