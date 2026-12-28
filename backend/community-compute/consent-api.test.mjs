import test from "node:test";
import assert from "node:assert/strict";
import {
  getVerifiedSupabaseSessionId,
  handleCommunityConsentApiRequest
} from "./consent-api.mjs";

const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "33333333-3333-4333-8333-333333333333";
const RECEIPT = "55555555-5555-4555-8555-555555555555";

function token(claims = tokenClaims()) {
  const encode = value => btoa(JSON.stringify(value)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_");
  return encode({ alg: "HS256", typ: "JWT" }) + "." + encode(claims) + ".signature";
}
function tokenClaims(overrides = {}) {
  return {
    sub: USER,
    session_id: SESSION,
    aud: "authenticated",
    iss: "https://project.supabase.co/auth/v1",
    exp: Math.floor(Date.now() / 1000) + 300,
    ...overrides
  };
}
function request(path, method = "GET", body = undefined, headers = {}) {
  return new Request("https://worker.example" + path, {
    method,
    headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) })
  });
}
const READY_ENV = {
  ASTRA_COMMUNITY_CONSENT_MIGRATION_READY: "true",
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "x".repeat(40),
  NADI_COMMUNITY_WORKER_ID: "worker-12345678",
  NADI_COMMUNITY_MODEL_ID: "model",
  NADI_COMMUNITY_MODEL_REVISION: "sha256:" + "a".repeat(64)
};
const user = { id: USER };

test("session ID is accepted only from a JWT matching the already-verified Supabase user", () => {
  assert.equal(getVerifiedSupabaseSessionId("Bearer " + token(), USER), SESSION);
  assert.equal(getVerifiedSupabaseSessionId("Bearer " + token(), USER, {
    supabaseUrl: "https://project.supabase.co"
  }), SESSION);
  assert.equal(getVerifiedSupabaseSessionId("Bearer " + token(tokenClaims({ exp: 1 })), USER, {
    supabaseUrl: "https://project.supabase.co", nowSeconds: 2
  }), null);
  assert.equal(getVerifiedSupabaseSessionId("Bearer " + token(tokenClaims({
    iss: "https://other.supabase.co/auth/v1"
  })), USER, { supabaseUrl: "https://project.supabase.co" }), null);
  assert.equal(getVerifiedSupabaseSessionId("Bearer " + token(tokenClaims({
    aud: "anon"
  })), USER, { supabaseUrl: "https://project.supabase.co" }), null);
  assert.equal(getVerifiedSupabaseSessionId("Bearer " + token({ sub: "22222222-2222-4222-8222-222222222222", session_id: SESSION }), USER), null);
  assert.equal(getVerifiedSupabaseSessionId("Bearer " + token({ sub: USER }), USER), null);
  assert.equal(getVerifiedSupabaseSessionId("Bearer not-a-jwt", USER), null);
  assert.equal(getVerifiedSupabaseSessionId("Bearer " + token(), "not-a-user-id"), null);
});

test("status endpoint never claims community dispatch is available", async () => {
  const result = await handleCommunityConsentApiRequest({
    request: request("/community-consent/status"),
    env: {},
    user,
    sessionId: SESSION
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.available, false);
  assert.equal(result.body.consentUiEnabled, false);
  assert.equal(result.body.communityDispatchEnabled, false);
  assert.equal(result.body.consentInfrastructureReady, false);
  assert.match(result.body.message, /No prompt or conversation content will be sent/);
});

test("explicit consent creates a digest-only preview receipt bound to the verified account and session", async () => {
  let stored;
  const env = {
    ASTRA_COMMUNITY_CONSENT_MIGRATION_READY: "true",
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "x".repeat(40),
    NADI_COMMUNITY_WORKER_ID: "worker-12345678",
    NADI_COMMUNITY_MODEL_ID: "model",
    NADI_COMMUNITY_MODEL_REVISION: "sha256:" + "a".repeat(64)
  };
  const result = await handleCommunityConsentApiRequest({
    request: request("/community-consent/issue", "POST", {
      explicitConsent: true,
      userId: "forged-user",
      sessionId: "forged-session",
      conversationId: "conversation-123456",
      messages: [{ role: "user", content: "Do not send this anywhere." }],
      selectedContext: []
    }),
    env,
    user,
    sessionId: SESSION,
    storeFactory: () => ({ insertReceipt: async row => {
      stored = row;
      return RECEIPT;
    } })
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.receiptId, RECEIPT);
  assert.equal(result.body.purpose, "community-consent-preview");
  assert.equal(result.body.communityDispatchEnabled, false);
  assert.match(result.body.message, /not permission to send this prompt/i);
  assert.match(result.body.message, /No community worker received this prompt/);
  assert.equal(result.headers["Cache-Control"], "no-store, private");
  assert.equal(stored.userId, USER);
  assert.equal(stored.purpose, "community-consent-preview");
  assert.equal(stored.sessionId, SESSION);
  assert.equal(stored.destinationWorkerId, "worker-12345678");
  assert.equal(stored.modelId, "model");
  assert.equal(stored.modelRevision, "sha256:" + "a".repeat(64));
  assert.equal("messages" in stored, false);
  assert.equal(JSON.stringify(stored).includes("Do not send this anywhere."), false);
});

test("missing affirmative consent cannot create a receipt", async () => {
  const result = await handleCommunityConsentApiRequest({
    request: request("/community-consent/issue", "POST", {
      explicitConsent: false,
      conversationId: "conversation-123456",
      messages: [{ role: "user", content: "Do not send this anywhere." }]
    }),
    env: {
      ASTRA_COMMUNITY_CONSENT_MIGRATION_READY: "true",
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "x".repeat(40),
      NADI_COMMUNITY_WORKER_ID: "worker-12345678",
      NADI_COMMUNITY_MODEL_ID: "model",
      NADI_COMMUNITY_MODEL_REVISION: "sha256:" + "a".repeat(64)
    },
    user,
    sessionId: SESSION,
    storeFactory: () => ({ insertReceipt: async () => { throw new Error("must not issue"); } })
  });
  assert.equal(result.status, 400);
  assert.match(result.body.error, /Explicit affirmative consent/);
});

test("missing verified user or active session is rejected", async () => {
  const noUser = await handleCommunityConsentApiRequest({
    request: request("/community-consent/status"),
    env: {}, user: null, sessionId: SESSION
  });
  const noSession = await handleCommunityConsentApiRequest({
    request: request("/community-consent/status"),
    env: {}, user, sessionId: null
  });
  assert.equal(noUser.status, 401);
  assert.equal(noSession.status, 401);
});

test("receipt revocation is bound to the authenticated user and JWT session", async () => {
  const env = {
    ASTRA_COMMUNITY_CONSENT_MIGRATION_READY: "true",
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "x".repeat(40),
    NADI_COMMUNITY_WORKER_ID: "worker-12345678",
    NADI_COMMUNITY_MODEL_ID: "model",
    NADI_COMMUNITY_MODEL_REVISION: "sha256:" + "a".repeat(64)
  };
  const result = await handleCommunityConsentApiRequest({
    request: request("/community-consent/revoke", "POST", { receiptId: RECEIPT, userId: "forged-user" }),
    env,
    user,
    sessionId: SESSION,
    storeFactory: () => ({ revokeReceipt: async row => {
      assert.deepEqual(row, { receiptId: RECEIPT, userId: USER, sessionId: SESSION });
      return true;
    } })
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.revoked, true);
});

test("consent UI can become ready without enabling community dispatch", async () => {
  const result = await handleCommunityConsentApiRequest({
    request: request("/community-consent/status"),
    env: {
      ASTRA_COMMUNITY_CONSENT_MIGRATION_READY: "true",
      SUPABASE_URL: "https://project.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "x".repeat(40),
      NADI_COMMUNITY_WORKER_ID: "worker-12345678",
      NADI_COMMUNITY_MODEL_ID: "model",
      NADI_COMMUNITY_MODEL_REVISION: "sha256:" + "a".repeat(64)
    },
    user,
    sessionId: SESSION
  });
  assert.equal(result.body.consentUiEnabled, true);
  assert.equal(result.body.available, false);
  assert.equal(result.body.communityDispatchEnabled, false);
});


test("issue endpoint rejects non-JSON, malformed, non-object and oversized bodies", async () => {
  const base = {
    env: READY_ENV, user, sessionId: SESSION,
    storeFactory: () => ({ insertReceipt: async () => { throw new Error("must not write"); } })
  };
  const wrongType = await handleCommunityConsentApiRequest({
    ...base,
    request: request("/community-consent/issue", "POST", '{"explicitConsent":true}', { "Content-Type": "text/plain" })
  });
  const malformed = await handleCommunityConsentApiRequest({
    ...base,
    request: request("/community-consent/issue", "POST", "{", { "Content-Type": "application/json" })
  });
  const arrayBody = await handleCommunityConsentApiRequest({
    ...base,
    request: request("/community-consent/issue", "POST", "[]", { "Content-Type": "application/json" })
  });
  const oversized = await handleCommunityConsentApiRequest({
    ...base,
    request: request("/community-consent/issue", "POST", {
      explicitConsent: true, conversationId: "conversation-123456",
      messages: [{ role: "user", content: "é".repeat(45_000) }]
    })
  });
  assert.equal(wrongType.status, 415);
  assert.equal(malformed.status, 400);
  assert.equal(arrayBody.status, 400);
  assert.equal(oversized.status, 413);
});

test("storage failures are reported as unavailable rather than invalid user input", async () => {
  const result = await handleCommunityConsentApiRequest({
    request: request("/community-consent/issue", "POST", {
      explicitConsent: true,
      conversationId: "conversation-123456",
      messages: [{ role: "user", content: "A valid request." }]
    }),
    env: READY_ENV, user, sessionId: SESSION,
    storeFactory: () => ({ insertReceipt: async () => { throw new Error("database unavailable"); } })
  });
  assert.equal(result.status, 503);
  assert.match(result.body.error, /No prompt was shared/);
});

test("revocation returns a non-disclosing false result when the active owner/session match fails", async () => {
  const result = await handleCommunityConsentApiRequest({
    request: request("/community-consent/revoke", "POST", { receiptId: RECEIPT }),
    env: READY_ENV, user, sessionId: SESSION,
    storeFactory: () => ({ revokeReceipt: async () => false })
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.revoked, false);
  assert.match(result.body.message, /No active, unused preview receipt matched/);
});

test("issue and revoke reject unsupported methods", async () => {
  const issue = await handleCommunityConsentApiRequest({
    request: request("/community-consent/issue", "GET"),
    env: READY_ENV, user, sessionId: SESSION
  });
  const revoke = await handleCommunityConsentApiRequest({
    request: request("/community-consent/revoke", "GET"),
    env: READY_ENV, user, sessionId: SESSION
  });
  assert.equal(issue.status, 405);
  assert.equal(revoke.status, 405);
});
