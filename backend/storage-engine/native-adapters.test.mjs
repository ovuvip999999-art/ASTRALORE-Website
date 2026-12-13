import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createStorageEngine } from "./core.mjs";
import { createNativeStorageAdapters } from "./native-adapters.mjs";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "33333333-3333-4333-8333-333333333333";
const upload = "22222222-2222-4222-8222-222222222222";

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "astra-storage-"));
  const adapters = await createNativeStorageAdapters({ dataDir: dir, maxReservedBytes: 100 });
  t.after(async () => { await adapters.close(); await rm(dir, { recursive: true, force: true }); });
  const engine = createStorageEngine({ ...adapters, chunkBytes: 4, maxFileBytes: 100, maxReservedBytes: 100 });
  return { dir, adapters, engine };
}

test("native adapter persists metadata and verified chunks across restart", async t => {
  const { dir, adapters, engine } = await fixture(t);
  await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "local.bin", sizeBytes: 6 });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([1,2,3,4]) });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 1, bytes: new Uint8Array([5,6]) });
  await engine.completeUpload({ ownerId: owner, uploadId: upload });
  await adapters.close();
  const reopened = await createNativeStorageAdapters({ dataDir: dir, maxReservedBytes: 100 });
  t.after(async () => reopened.close());
  const restored = createStorageEngine({ ...reopened, chunkBytes: 4, maxFileBytes: 100, maxReservedBytes: 100 });
  const chunks = [];
  for await (const chunk of restored.readChunks({ ownerId: owner, uploadId: upload })) chunks.push(...chunk);
  assert.deepEqual(chunks, [1,2,3,4,5,6]);
});

test("native adapter prevents two processes from opening the same data directory", async t => {
  const { dir } = await fixture(t);
  await assert.rejects(createNativeStorageAdapters({ dataDir: dir, maxReservedBytes: 100 }), /already in use/);
});

test("native adapter resumes matching upload IDs and rejects mismatched metadata", async t => {
  const { engine } = await fixture(t);
  const first = await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "first.bin", sizeBytes: 4 });
  const resumed = await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "first.bin", sizeBytes: 4 });
  assert.equal(resumed.uploadId, first.uploadId);
  assert.equal(resumed.status, "uploading");
  await engine.createUpload({ ownerId: owner, uploadId: "33333333-3333-4333-8333-333333333333", fileName: "quota.bin", sizeBytes: 96 });
  await assert.rejects(
    engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "second.bin", sizeBytes: 4 }),
    /different file metadata/
  );
});

test("native adapter enforces owner isolation and quota release", async t => {
  const { engine, adapters } = await fixture(t);
  await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "private.bin", sizeBytes: 80 });
  assert.equal(await adapters.metadata.get(other, upload), null);
  await assert.rejects(engine.createUpload({ ownerId: other, uploadId: "44444444-4444-4444-8444-444444444444", fileName: "full.bin", sizeBytes: 30 }), /capacity is full/);
  await engine.abortUpload({ ownerId: owner, uploadId: upload });
  const next = "44444444-4444-4444-8444-444444444444";
  await engine.createUpload({ ownerId: other, uploadId: next, fileName: "after-release.bin", sizeBytes: 30 });
  assert.ok(await adapters.metadata.get(other, next));
});

test("native object writes reject changed retries instead of overwriting data", async t => {
  const { adapters } = await fixture(t);
  const key = owner + "/" + upload + "/0000";
  await adapters.objects.put(key, new Uint8Array([1,2,3]));
  await assert.rejects(adapters.objects.put(key, new Uint8Array([3,2,1])), /differs from retry/);
  assert.deepEqual([...await adapters.objects.get(key)], [1,2,3]);
});

test("stale upload cleanup releases reservation only after deleting chunks", async t => {
  const { engine, adapters } = await fixture(t);
  await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "stale.bin", sizeBytes: 4 });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([9,8,7,6]) });
  const result = await engine.sweepStaleUploads({ olderThanMs: 60_000, now: Date.now() + 120_000 });
  assert.deepEqual(result, { scanned: 1, deleted: 1, skipped: 0, failed: 0 });
  assert.equal(await adapters.metadata.get(owner, upload), null);
  const next = "44444444-4444-4444-8444-444444444444";
  await engine.createUpload({ ownerId: other, uploadId: next, fileName: "new.bin", sizeBytes: 90 });
  assert.ok(await adapters.metadata.get(other, next));
});

test("stale cleanup waits for an in-flight chunk write and leaves no orphan", async t => {
  const { engine, adapters } = await fixture(t);
  await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "race.bin", sizeBytes: 4 });
  const put = adapters.objects.put;
  let started;
  const began = new Promise(resolve => { started = resolve; });
  let continuePut;
  const gate = new Promise(resolve => { continuePut = resolve; });
  adapters.objects.put = async (key, bytes) => { started(); await gate; return put(key, bytes); };
  const writing = engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([7,7,7,7]) });
  await began;
  const sweeping = engine.sweepStaleUploads({ olderThanMs: 60_000, now: Date.now() + 120_000 });
  continuePut();
  await writing;
  const result = await sweeping;
  assert.equal(result.deleted, 1);
  assert.equal(await adapters.objects.exists(owner + "/" + upload + "/0000"), false);
  assert.equal(await adapters.metadata.get(owner, upload), null);
});

test("cleanup retains reservation when object deletion fails and retries later", async t => {
  const { engine, adapters } = await fixture(t);
  await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "retry-cleanup.bin", sizeBytes: 4 });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([4,3,2,1]) });
  const remove = adapters.objects.deletePrefix;
  let first = true;
  adapters.objects.deletePrefix = async prefix => {
    if (first) { first = false; throw new Error("simulated disk error"); }
    return remove(prefix);
  };
  const failed = await engine.sweepStaleUploads({ olderThanMs: 60_000, now: Date.now() + 120_000 });
  assert.equal(failed.failed, 1);
  assert.equal((await adapters.metadata.get(owner, upload)).status, "deleting");
  const retried = await engine.sweepStaleUploads();
  assert.equal(retried.deleted, 1);
  assert.equal(await adapters.metadata.get(owner, upload), null);
});

test("cleanup resumes records already marked deleting after a crash", async t => {
  const { engine, adapters } = await fixture(t);
  await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "interrupted.bin", sizeBytes: 4 });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([1,1,1,1]) });
  await adapters.metadata.update(owner, upload, { status: "deleting" });
  const result = await engine.sweepStaleUploads();
  assert.equal(result.deleted, 1);
  assert.equal(await adapters.metadata.get(owner, upload), null);
});

test("native adapter refuses inconsistent quota metadata on startup", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "astra-storage-quota-corrupt-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, "metadata.json"), JSON.stringify({ version: 1, reservedBytes: 100, files: {} }));
  await assert.rejects(createNativeStorageAdapters({ dataDir: dir, maxReservedBytes: 100 }), /metadata is corrupt/);
  assert.equal(await readFile(path.join(dir, ".astra-storage.lock")).catch(() => null), null);
});

test("native adapter refuses corrupt metadata rather than resetting quota", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "astra-storage-corrupt-"));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, "metadata.json"), "{broken");
  await assert.rejects(createNativeStorageAdapters({ dataDir: dir }), /metadata is corrupt/);
  assert.equal(await readFile(path.join(dir, ".astra-storage.lock")).catch(() => null), null);
});
