import test from "node:test";
import assert from "node:assert/strict";
import {
  createAuthenticatedWorkerTransport
} from "./worker-transport.mjs";
import { signCommunityWorkerMessage } from "./worker-protocol.mjs";

const NOW = 1_800_000_000_000;
const SECRET = "test-only-shared-worker-secret-with-32-bytes";
const MODEL = "example/instruct-model";
const REVISION = "sha256:" + "a".repeat(64);

function input(overrides = {}) {
  return {
    workerId: "worker-12345678",
    modelId: MODEL,
    modelRevision: REVISION,
    challengeId: "bench-12345678",
    challenge: {
      index: 3,
      prompt: "Return the one-time benchmark response."
    },
    ...overrides
  };
}

async function signedResponse(request, overrides = {}) {
  const payload = {
    protocolVersion: 1,
    type: "benchmark.result",
    workerId: request.workerId,
    modelId: request.modelId,
    modelRevision: request.modelRevision,
    challengeId: request.challengeId,
    challengeIndex: request.challengeIndex ?? request.challenge?.index,
    issuedAt: NOW,
    nonce: "response-nonce-12345678",
    text: '{"nonce":"abc","answer":42}',
    ...overrides
  };
  return { payload, signature: await signCommunityWorkerMessage(SECRET, payload) };
}

function response(envelope, status = 200) {
  return new Response(JSON.stringify(envelope), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function createTransport(fetchImpl, nonceStore = async () => true) {
  return createAuthenticatedWorkerTransport({
    gatewayUrl: "https://trusted-gateway.example",
    getWorkerSecret: async workerId => workerId === "worker-12345678" ? SECRET : null,
    consumeResponseNonce: nonceStore,
    fetchImpl,
    now: () => NOW
  });
}

test("sends a signed challenge only to the fixed HTTPS gateway route and verifies the response", async () => {
  let requestUrl;
  let requestOptions;
  const runInference = createTransport(async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    const request = JSON.parse(options.body);
    const envelope = await signedResponse(request);
    return response(envelope);
  });
  const result = await runInference(input());
  assert.equal(result, '{"nonce":"abc","answer":42}');
  assert.equal(requestUrl, "https://trusted-gateway.example/v1/benchmark");
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.redirect, "error");
  assert.equal(requestOptions.headers["x-nadi-signature"].length, 64);
  const sent = JSON.parse(requestOptions.body);
  assert.equal(sent.type, "benchmark.challenge");
  assert.equal(sent.workerId, "worker-12345678");
  assert.equal(sent.modelRevision, REVISION);
  assert.equal(typeof sent.nonce, "string");
  assert.equal("gatewayUrl" in sent, false);
});

test("rejects invalid gateway origins and missing trusted adapters", () => {
  assert.throws(() => createAuthenticatedWorkerTransport({
    gatewayUrl: "http://gateway.example",
    getWorkerSecret: async () => SECRET,
    consumeResponseNonce: async () => true
  }), /HTTPS origin/);
  assert.throws(() => createAuthenticatedWorkerTransport({
    gatewayUrl: "https://localhost",
    getWorkerSecret: async () => SECRET,
    consumeResponseNonce: async () => true
  }), /public HTTPS origin/);
  assert.throws(() => createAuthenticatedWorkerTransport({
    gatewayUrl: "https://gateway.example/path",
    getWorkerSecret: async () => SECRET,
    consumeResponseNonce: async () => true
  }), /public HTTPS origin/);
  assert.throws(() => createAuthenticatedWorkerTransport({
    gatewayUrl: "https://gateway.example",
    getWorkerSecret: async () => SECRET
  }), /adapters are required/);
});

test("rejects unsigned, wrong-worker, wrong-model and wrong-challenge responses", async () => {
  const cases = [
    { signature: "0".repeat(64) },
    { payload: { ...(await signedResponse(input())).payload, workerId: "worker-other-1234" } },
    { payload: { ...(await signedResponse(input())).payload, modelRevision: "sha256:" + "b".repeat(64) } },
    { payload: { ...(await signedResponse(input())).payload, challengeId: "bench-other-12345678" } }
  ];
  for (const envelope of cases) {
    const runInference = createTransport(async () => response(envelope));
    await assert.rejects(() => runInference(input()));
  }
});

test("rejects replayed response nonces and consumes valid nonces only after signature verification", async () => {
  let consumed = 0;
  const envelope = await signedResponse(input());
  const runInference = createTransport(
    async () => response(envelope),
    async nonce => {
      consumed += 1;
      return nonce === envelope.payload.nonce && consumed === 1;
    }
  );
  assert.equal(await runInference(input()), envelope.payload.text);
  await assert.rejects(() => runInference(input()), /NONCE_REPLAYED/);
  assert.equal(consumed, 2);
});

test("rejects oversized and non-JSON responses", async () => {
  const oversized = new Response("x".repeat(9000), {
    headers: { "content-type": "application/json" }
  });
  await assert.rejects(() => createTransport(async () => oversized)(input()), /TOO_LARGE/);
  const wrongType = new Response("{}", { headers: { "content-type": "text/plain" } });
  await assert.rejects(() => createTransport(async () => wrongType)(input()), /CONTENT_TYPE/);
});

test("does not follow redirects and fails closed when worker authentication is missing", async () => {
  const runInference = createTransport(async (_url, options) => {
    assert.equal(options.redirect, "error");
    return new Response(null, { status: 302, headers: { location: "https://attacker.example" } });
  });
  await assert.rejects(() => runInference(input()), /HTTP_302/);
  const missingSecret = createAuthenticatedWorkerTransport({
    gatewayUrl: "https://trusted-gateway.example",
    getWorkerSecret: async () => null,
    consumeResponseNonce: async () => true,
    fetchImpl: async () => { throw new Error("must not fetch"); },
    now: () => NOW
  });
  await assert.rejects(() => missingSecret(input()), /AUTHENTICATION_NOT_CONFIGURED/);
});

test("rejects malformed transport inputs before any network request", async () => {
  let called = false;
  const runInference = createTransport(async () => { called = true; });
  await assert.rejects(() => runInference(input({ modelRevision: "latest" })));
  await assert.rejects(() => runInference(input({ challenge: { index: 0, prompt: "" } })));
  assert.equal(called, false);
});
