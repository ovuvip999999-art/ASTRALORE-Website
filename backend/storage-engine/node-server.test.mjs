import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAstraStorageNode, signStorageNodeRequest } from "./node-server.mjs";
import { createStorageNodeClient } from "./node-client.mjs";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "33333333-3333-4333-8333-333333333333";
const upload = "22222222-2222-4222-8222-222222222222";
const secret = "astra-test-secret-material-at-least-32-bytes";

async function fixture(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "astra-node-"));
  const node = await createAstraStorageNode({ dataDir, secret, host: "127.0.0.1", port: 0 });
  const address = await node.listen();
  t.after(async () => { await node.close(); await rm(dataDir, { recursive: true, force: true }); });
  const baseUrl = "http://127.0.0.1:" + address.port;
  return { node, baseUrl };
}

test("storage node exposes a minimal unauthenticated liveness probe on loopback", async t => {
  const { baseUrl } = await fixture(t);
  const response = await fetch(baseUrl + "/healthz");
  assert.equal(response.status, 200);
  const health = await response.json();
  assert.equal(health.service, "astra-storage-node");
  assert.equal(health.status, "ok");
  assert.ok(Number.isSafeInteger(health.uptimeSeconds));
  assert.equal("disk" in health, false);
  assert.equal("capacity" in health, false);
});

test("storage node keeps detailed health authenticated", async t => {
  const { baseUrl } = await fixture(t);
  const response = await fetch(baseUrl + "/health");
  assert.equal(response.status, 401);
});

test("storage node exposes authenticated disk and reservation health", async t => {
  const { baseUrl } = await fixture(t);
  const client = await createStorageNodeClient({ baseUrl, secret, ownerId: owner });
  const health = await client.health();
  assert.equal(health.service, "astra-storage-node");
  assert.equal(health.status, "ok");
  assert.equal(health.capacity.maxReservedBytes, 800_000_000);
  assert.ok(Number.isSafeInteger(health.disk.availableBytes));
  assert.ok(health.disk.availableBytes > 0);
});

test("storage node supports authenticated create, chunk, complete, resume and download", async t => {
  const { baseUrl } = await fixture(t);
  const client = await createStorageNodeClient({ baseUrl, secret, ownerId: owner });
  await client.createUpload({ uploadId: upload, fileName: "hello.bin", sizeBytes: 6, mimeType: "application/octet-stream" });
  await client.writeChunk({ uploadId: upload, index: 0, bytes: new Uint8Array([1,2,3,4,5,6]) });
  const resume = await client.resumeUpload(upload);
  assert.deepEqual(resume.receivedChunks, [0]);
  const completed = await client.completeUpload(upload);
  assert.equal(completed.status, "complete");
  const response = await client.download(upload);
  assert.equal(response.headers.get("content-length"), "6");
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1,2,3,4,5,6]);
});

test("storage node enforces owner isolation", async t => {
  const { baseUrl } = await fixture(t);
  const client = await createStorageNodeClient({ baseUrl, secret, ownerId: owner });
  const attacker = await createStorageNodeClient({ baseUrl, secret, ownerId: other });
  await client.createUpload({ uploadId: upload, fileName: "private.bin", sizeBytes: 1 });
  await assert.rejects(attacker.resumeUpload(upload), /not found/i);
});


test("storage node prevents cross-account deletion and confirms owner deletion", async t => {
  const { baseUrl } = await fixture(t);
  const client = await createStorageNodeClient({ baseUrl, secret, ownerId: owner });
  const attacker = await createStorageNodeClient({ baseUrl, secret, ownerId: other });
  await client.createUpload({ uploadId: upload, fileName: "private.bin", sizeBytes: 3 });
  await client.writeChunk({ uploadId: upload, index: 0, bytes: new Uint8Array([7, 8, 9]) });
  await client.completeUpload(upload);
  await assert.rejects(attacker.deleteFile(upload), /not found/i);
  const stillAvailable = await client.download(upload);
  assert.deepEqual([...new Uint8Array(await stillAvailable.arrayBuffer())], [7, 8, 9]);
  const removed = await client.deleteFile(upload);
  assert.equal(removed.deleted, true);
  await assert.rejects(client.download(upload), /not found/i);
});

test("storage node rejects replayed signed requests", async t => {
  const { baseUrl } = await fixture(t);
  const pathname = "/v1/uploads/" + upload;
  const body = Buffer.from(JSON.stringify({ fileName: "one.bin", sizeBytes: 1 }));
  const headers = signStorageNodeRequest({ secret, method: "POST", pathname, ownerId: owner, body, timestamp: Date.now(), nonce: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
  const first = await fetch(baseUrl + pathname, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body });
  assert.equal(first.status, 201);
  const second = await fetch(baseUrl + pathname, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body });
  assert.equal(second.status, 409);
});

test("storage node rejects short shared secrets", async () => {
  await assert.rejects(createAstraStorageNode({ dataDir: "/tmp/unused-astra-node", secret: "short" }), /at least 32 bytes/);
});

test("storage node lists only the authenticated owner's file metadata", async t => {
  const { baseUrl } = await fixture(t);
  const ownerClient = await createStorageNodeClient({ baseUrl, secret, ownerId: owner });
  const otherClient = await createStorageNodeClient({ baseUrl, secret, ownerId: other });
  await ownerClient.createUpload({ uploadId: upload, fileName: "private-report.pdf", sizeBytes: 17 });
  const own = await ownerClient.files();
  const theirs = await otherClient.files();
  assert.equal(own.files.length, 1);
  assert.equal(own.files[0].fileName, "private-report.pdf");
  assert.equal(own.files[0].sizeBytes, 17);
  assert.equal(theirs.files.length, 0);
  assert.equal("ownerId" in own.files[0], false);
});
