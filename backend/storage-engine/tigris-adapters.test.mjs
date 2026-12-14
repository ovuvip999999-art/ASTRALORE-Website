import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { createTigrisObjectAdapter } from "./tigris-adapters.mjs";

if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto });

const env = {
  ASTRA_TIGRIS_BUCKET: "astralore-2",
  ASTRA_TIGRIS_ACCESS_KEY_ID: "tid_test-access",
  ASTRA_TIGRIS_SECRET_ACCESS_KEY: "test-secret-key"
};
const owner = "11111111-1111-4111-8111-111111111111";
const upload = "22222222-2222-4222-8222-222222222222";
const key = owner + "/" + upload + "/0000";

function memoryFetch() {
  const objects = new Map();
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: String(url), ...init });
    const objectKey = new URL(url).pathname.slice(1);
    if (init.method === "HEAD") return new Response(null, { status: objects.has(objectKey) ? 200 : 404 });
    if (init.method === "GET") {
      const value = objects.get(objectKey);
      return value ? new Response(value) : new Response(null, { status: 404 });
    }
    if (init.method === "PUT") {
      objects.set(objectKey, new Uint8Array(init.body));
      return new Response(null, { status: 200 });
    }
    if (init.method === "DELETE") {
      objects.delete(objectKey);
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 405 });
  };
  return { objects, requests, fetchImpl };
}

test("Tigris adapter signs S3 requests and writes/readbacks chunk bytes", async () => {
  const mock = memoryFetch();
  const adapter = createTigrisObjectAdapter({ env, fetchImpl: mock.fetchImpl });
  const bytes = new Uint8Array([1, 2, 3, 4]);
  assert.equal(await adapter.put(key, bytes), true);
  assert.deepEqual(await adapter.get(key), bytes);
  assert.equal(await adapter.exists(key), true);
  const put = mock.requests.find(request => request.method === "PUT");
  assert.match(put.url, /^https:\/\/astralore-2\.t3\.storage\.dev\//);
  assert.match(put.headers.Authorization, /^AWS4-HMAC-SHA256 Credential=tid_test-access\//);
  assert.match(put.headers.Authorization, /SignedHeaders=host;x-amz-content-sha256;x-amz-date/);
  assert.equal(put.headers["x-amz-content-sha256"].length, 64);
});

test("Tigris adapter rejects conflicting chunks and unsafe keys", async () => {
  const mock = memoryFetch();
  const adapter = createTigrisObjectAdapter({ env, fetchImpl: mock.fetchImpl });
  await adapter.put(key, new Uint8Array([1]));
  await assert.rejects(adapter.put(key, new Uint8Array([2])), /different content/i);
  assert.equal(await adapter.get("../private"), null);
  assert.equal(await adapter.exists("../private"), false);
  await assert.rejects(adapter.put("../private", new Uint8Array([1])), /invalid/i);
});

test("Tigris cleanup only addresses the validated upload prefix", async () => {
  const mock = memoryFetch();
  const adapter = createTigrisObjectAdapter({ env, fetchImpl: mock.fetchImpl });
  await adapter.deletePrefix(owner + "/" + upload + "/");
  const deletes = mock.requests.filter(request => request.method === "DELETE");
  assert.equal(deletes.length, 96);
  assert.ok(deletes.every(request => new URL(request.url).hostname === "astralore-2.t3.storage.dev"));
  await assert.rejects(adapter.deletePrefix("../../private/"), /invalid/i);
});

test("Tigris adapter refuses missing credentials and oversized chunks", async () => {
  assert.throws(() => createTigrisObjectAdapter({ env: { ASTRA_TIGRIS_BUCKET: "astralore-2" } }), /credentials/i);
  const adapter = createTigrisObjectAdapter({ env, fetchImpl: memoryFetch().fetchImpl });
  await assert.rejects(adapter.put(key, new Uint8Array(5 * 1024 * 1024 + 1)), /invalid/i);
});
