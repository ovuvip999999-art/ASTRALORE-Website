import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAstraStorageNode } from "./node-server.mjs";
import { handleStorageNodeRequest } from "./worker-api.mjs";

const owner = "11111111-1111-4111-8111-111111111111";
const upload = "22222222-2222-4222-8222-222222222222";
const secret = "astra-worker-gateway-test-secret-32-bytes";
const origin = "https://app.astralore.test";
const authorization = "Bearer test-user-token";

async function fixture(t, plan = "free") {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "astra-worker-api-"));
  const node = await createAstraStorageNode({ dataDir, secret, host: "127.0.0.1", port: 0 });
  const address = await node.listen();
  t.after(async () => { await node.close(); await rm(dataDir, { recursive: true, force: true }); });
  const localNode = "http://127.0.0.1:" + address.port;
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    if (url.hostname === "supabase.test") return Response.json([{ plan }]);
    if (url.hostname === "storage.test") return fetch(localNode + url.pathname + url.search, init);
    throw new Error("Unexpected test network destination.");
  };
  const env = {
    ASTRA_STORAGE_NODE_URL: "https://storage.test",
    ASTRA_STORAGE_NODE_SECRET: secret,
    SUPABASE_URL: "https://supabase.test",
    SUPABASE_ANON_KEY: "test-anon-key"
  };
  const invoke = (method, pathname, body, contentType = "application/json") => handleStorageNodeRequest({
    request: new Request("https://worker.test" + pathname, {
      method, headers: { Authorization: authorization, "Content-Type": contentType },
      body: body === undefined ? undefined : (body instanceof Uint8Array || typeof body === "string" ? body : JSON.stringify(body))
    }),
    env, user: { id: owner }, origin, authorization, fetchImpl
  });
  return { invoke };
}

test("Worker gateway enforces the 70 MB Free file limit before storage reservation", async t => {
  const { invoke } = await fixture(t, "free");
  const response = await invoke("POST", "/storage/uploads/" + upload, {
    fileName: "too-large.bin", sizeBytes: 70_000_001, mimeType: "application/octet-stream"
  });
  assert.equal(response.status, 413);
  assert.match((await response.json()).error, /70 MB/);
});

test("Worker gateway permits the exact 500 MB Premium limit and rejects one byte above", async t => {
  const { invoke } = await fixture(t, "premium");
  const response = await invoke("POST", "/storage/uploads/" + upload, {
    fileName: "premium-large.bin", sizeBytes: 500_000_000, mimeType: "application/octet-stream"
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).sizeBytes, 500_000_000);
  const over = await invoke("POST", "/storage/uploads/44444444-4444-4444-8444-444444444444", {
    fileName: "over-limit.bin", sizeBytes: 500_000_001, mimeType: "application/octet-stream"
  });
  assert.equal(over.status, 413);
});

test("Worker gateway permits the exact 70 MB Free limit", async t => {
  const { invoke } = await fixture(t, "free");
  const response = await invoke("POST", "/storage/uploads/" + upload, {
    fileName: "free-limit.bin", sizeBytes: 70_000_000, mimeType: "application/octet-stream"
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).sizeBytes, 70_000_000);
});

test("Worker gateway streams a complete Free upload through the native node", async t => {
  const { invoke } = await fixture(t, "free");
  const created = await invoke("POST", "/storage/uploads/" + upload, {
    fileName: "gateway.bin", sizeBytes: 6, mimeType: "application/octet-stream"
  });
  assert.equal(created.status, 201);
  const chunk = await invoke("PUT", "/storage/uploads/" + upload + "/chunks/0",
    new Uint8Array([1,2,3,4,5,6]), "application/octet-stream");
  assert.equal(chunk.status, 200);
  const completed = await invoke("POST", "/storage/uploads/" + upload + "/complete");
  assert.equal(completed.status, 200);
  const downloaded = await invoke("GET", "/storage/uploads/" + upload);
  assert.equal(downloaded.status, 200);
  assert.deepEqual([...new Uint8Array(await downloaded.arrayBuffer())], [1,2,3,4,5,6]);
});

test("Worker usage endpoint returns the signed-in account's usage and global capacity", async t => {
  const { invoke } = await fixture(t, "free");
  const created = await invoke("POST", "/storage/uploads/" + upload, {
    fileName: "usage.bin", sizeBytes: 9, mimeType: "application/octet-stream"
  });
  assert.equal(created.status, 201);

  const response = await invoke("GET", "/storage/usage");
  assert.equal(response.status, 200);
  const usage = await response.json();
  assert.equal(usage.account.ownerId, owner);
  assert.equal(usage.account.pendingUploadCount, 1);
  assert.equal(usage.account.totalAccountedBytes, 9);
  assert.equal(usage.global.state, "healthy");
  assert.equal(usage.global.uploadAvailable, true);
  assert.equal(usage.quota.limitBytes, 1_000_000_000);
  assert.equal(usage.quota.alert, "healthy");
  assert.equal(usage.plan, "free");
  assert.equal("reservedBytes" in usage.global, false);
  assert.equal("files" in usage.account, false);
});

test("Worker reports the Premium 10 GB account allowance separately from the 500 MB file limit", async t => {
  const { invoke } = await fixture(t, "premium");
  const response = await invoke("GET", "/storage/usage");
  assert.equal(response.status, 200);
  const usage = await response.json();
  assert.equal(usage.plan, "premium");
  assert.equal(usage.quota.limitBytes, 10_000_000_000);
  assert.equal(usage.quota.usedBytes, 0);
  assert.equal(usage.quota.alert, "healthy");
});

test("Worker file listing returns only the signed-in account's stored metadata", async t => {
  const { invoke } = await fixture(t, "free");
  const created = await invoke("POST", "/storage/uploads/" + upload, {
    fileName: "workspace-note.txt", sizeBytes: 8, mimeType: "text/plain"
  });
  assert.equal(created.status, 201);
  const response = await invoke("GET", "/storage/files");
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.plan, "free");
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].fileName, "workspace-note.txt");
  assert.equal("ownerId" in result.files[0], false);
});
