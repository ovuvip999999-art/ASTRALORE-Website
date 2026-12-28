import test from "node:test";
import assert from "node:assert/strict";
import { createSupabaseCommunityConsentStore } from "./consent-store.mjs";

const UUID = "55555555-5555-4555-8555-555555555555";
const BASE_ENV = {
  SUPABASE_URL: "https://example-project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "server-only-test-secret"
};

function response(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

test("store maps receipt creation to the restricted RPC without sending plaintext", async () => {
  const calls = [];
  const store = createSupabaseCommunityConsentStore({
    env: BASE_ENV,
    fetchImpl: async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      return response(UUID);
    }
  });
  const result = await store.insertReceipt({
    userId: "user-uuid",
    purpose: "community-consent-preview",
    sessionId: "session-uuid",
    conversationId: "conversation-123456",
    destinationWorkerId: "worker-12345678",
    modelId: "test-model",
    modelRevision: "sha256:" + "a".repeat(64),
    payloadDigest: "a".repeat(64),
    contextDigest: "b".repeat(64),
    bindingDigest: "c".repeat(64),
    consentVersion: 1,
    expiresAt: "2026-12-28T13:20:00.000Z",
    promptText: "must never be persisted"
  });
  assert.equal(result, UUID);
  assert.equal(calls[0].url, "https://example-project.supabase.co/rest/v1/rpc/astra_community_issue_consent");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer server-only-test-secret");
  assert.equal(calls[0].init.headers.apikey, "server-only-test-secret");
  assert.equal(calls[0].body.p_purpose, "community-consent-preview");
  assert.equal("p_prompt_text" in calls[0].body, false);
  assert.equal(JSON.stringify(calls[0].body).includes("must never be persisted"), false);
  assert.equal(JSON.stringify(calls[0].body).includes("server-only-test-secret"), false);
});

test("store atomically consumes and revokes receipts through dedicated RPCs", async () => {
  const calls = [];
  const store = createSupabaseCommunityConsentStore({
    env: BASE_ENV,
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return response(true);
    }
  });
  assert.equal(await store.consumeReceipt({
    receiptId: UUID,
    requestId: "request-12345678",
    userId: "user-uuid",
    sessionId: "session-uuid",
    conversationId: "conversation-123456",
    destinationWorkerId: "worker-12345678",
    modelId: "test-model",
    modelRevision: "sha256:" + "a".repeat(64),
    payloadDigest: "a".repeat(64),
    contextDigest: "b".repeat(64),
    bindingDigest: "c".repeat(64),
    consentVersion: 1
  }), true);
  assert.equal(await store.revokeReceipt({
    receiptId: UUID,
    userId: "user-uuid",
    sessionId: "session-uuid"
  }), true);
  assert.match(calls[0].url, /rpc\/astra_community_consume_consent$/);
  assert.match(calls[1].url, /rpc\/astra_community_revoke_consent$/);
  assert.equal(calls[0].body.p_request_id, "request-12345678");
  assert.equal(calls[1].body.p_session_id, "session-uuid");
});

test("server role credentials and HTTPS are required", () => {
  assert.throws(() => createSupabaseCommunityConsentStore({
    env: { SUPABASE_URL: BASE_ENV.SUPABASE_URL }
  }), /NOT_CONFIGURED/);
  assert.throws(() => createSupabaseCommunityConsentStore({
    env: { ...BASE_ENV, SUPABASE_URL: "http://example-project.supabase.co" }
  }), /URL_INVALID/);
  assert.throws(() => createSupabaseCommunityConsentStore({
    env: { ...BASE_ENV, SUPABASE_URL: "https://user:pass@example-project.supabase.co" }
  }), /URL_INVALID/);
});

test("RPC failures return bounded errors without echoing database response bodies", async () => {
  const store = createSupabaseCommunityConsentStore({
    env: BASE_ENV,
    fetchImpl: async () => new Response("sensitive database diagnostic", { status: 500 })
  });
  await assert.rejects(
    store.revokeReceipt({
      receiptId: UUID,
      userId: "user-uuid",
      sessionId: "session-uuid"
    }),
    error => {
      assert.equal(error.message, "COMMUNITY_CONSENT_RPC_FAILED:500");
      assert.equal(error.message.includes("sensitive database diagnostic"), false);
      return true;
    }
  );
});
