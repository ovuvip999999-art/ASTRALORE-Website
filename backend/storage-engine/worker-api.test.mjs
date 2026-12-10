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
  const invoke = (method, pathname, body) => handleStorageNodeRequest({
    request: new Request("https://worker.test" + pathname, {
      method, headers: { Authorization: authorization, "Content-Type": "application/json" },
      body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body))
    }),
    env, user: { id: owner }, origin, authorization, fetchImpl
  });
  return { invoke, node, env, fetchImpl };
}

test("Worker gateway enforces the 70 MB Free file limit before storage reservation", async t => {
  const { invoke } = await fixture(t, "free");
  const response = await invoke("POST", "/storage/uploads/" + upload, {
    fileName: "too-large.bin", sizeBytes: 70_000_001, mimeType: "application/octet-stream"
  });
  assert.equal(response.status, 413);
  assert.match((await response.json()).error, /70 MB/);
});

test("Worker gateway permits Premium file sizes up to 500 MB", async t => {
  const { invoke } = await fixture(t, "premium");
  const response = await invoke("POST", "/storage/uploads/" + upload, {
    fileName: "premium-large.bin", sizeBytes: 70_000_001, mimeType: "application/octet-stream"
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).sizeBytes, 70_000_001);
});

test("Worker gateway streams a complete Free upload through the native node", async t => {
  const { invoke } = await fixture(t, "free");
  const created = await invoke("POST", "/storage/uploads/" + upload, {
    fileName: "gateway.bin", sizeBytes: 6, mimeType: "application/octet-stream"
  });
  assert.equal(created.status, 201);
  const chunkRequest = await handleStorageNodeRequest({
    request: new Request("https://worker.test/storage/uploads/" + upload + "/chunks/0", {
      method: "PUT", headers: { Authorization: authorization, "Content-Type": "application/octet-stream" },
      body: new Uint8Array([1,2,3,4,5,6])
    }),
    env: {
      ASTRA_STORAGE_NODE_URL: "https://storage.test",
      ASTRA_STORAGE_NODE_SECRET: secret,
      SUPABASE_URL: "https://supabase.test",
      SUPABASE_ANON_KEY: "test-anon-key"
    },
    user: { id: owner }, origin, authorization,
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      if (url.hostname === "storage.test") return fetch((await import("node:process")).env.ASTRA_TEST_NODE_URL || globalThis.__astraNodeUrl || "", init);
      if (url.hostname === "supabase.test") return Response.json([{ plan: "free" }]);
      throw new Error("Unexpected test network destination.");
    }
  });
  assert.equal(chunkRequest.status, 200);
});
