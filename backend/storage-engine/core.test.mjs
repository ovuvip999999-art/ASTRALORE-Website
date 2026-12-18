import test from "node:test";
import assert from "node:assert/strict";
import { createStorageEngine } from "./core.mjs";
import { createMemoryStorageAdapters } from "./memory-adapters.mjs";
const owner = "11111111-1111-4111-8111-111111111111";
const upload = "22222222-2222-4222-8222-222222222222";
function setup() { const adapters = createMemoryStorageAdapters(); return { adapters, engine: createStorageEngine({ ...adapters, chunkBytes: 4, maxFileBytes: 100, maxReservedBytes: 100 }) }; }

test("writes, completes and streams verified chunks in order", async () => {
  const { engine } = setup();
  await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "notes.txt", sizeBytes: 10, mimeType: "text/plain" });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 2, bytes: new Uint8Array([9,10]) });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([1,2,3,4]) });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 1, bytes: new Uint8Array([5,6,7,8]) });
  const complete = await engine.completeUpload({ ownerId: owner, uploadId: upload });
  assert.match(complete.manifestSha256, /^[a-f0-9]{64}$/);
  const result = []; for await (const chunk of engine.readChunks({ ownerId: owner, uploadId: upload })) result.push(...chunk);
  assert.deepEqual(result, [1,2,3,4,5,6,7,8,9,10]);
});
test("rejects missing and malformed chunks", async () => {
  const { engine } = setup(); await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "a.bin", sizeBytes: 6 });
  await assert.rejects(engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([1]) }), /size or index/);
  await assert.rejects(engine.completeUpload({ ownerId: owner, uploadId: upload }), /verified chunks/);
});
test("reopening the same upload ID is idempotent and does not reserve quota twice", async () => {
  const { engine, adapters } = setup();
  const first = await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "resume.bin", sizeBytes: 8 });
  const second = await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "resume.bin", sizeBytes: 8 });
  assert.equal(second.uploadId, first.uploadId);
  assert.equal(second.status, "uploading");
  assert.equal(adapters.inspect().reservedBytes, 8);
  await assert.rejects(
    engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "different.bin", sizeBytes: 8 }),
    /different file metadata/
  );
});

test("reports missing chunks so interrupted uploads can resume", async () => {
  const { engine } = setup();
  await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "resume.bin", sizeBytes: 8 });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([1,2,3,4]) });
  const state = await engine.resumeUpload({ ownerId: owner, uploadId: upload });
  assert.deepEqual(state.receivedChunks, [0]);
  assert.deepEqual(state.missingChunks, [1]);
  assert.equal(state.status, "uploading");
});
test("prevents cross-account reads", async () => {
  const { engine } = setup(); await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "a.bin", sizeBytes: 1 });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([7]) }); await engine.completeUpload({ ownerId: owner, uploadId: upload });
  await assert.rejects(async () => { for await (const chunk of engine.readChunks({ ownerId: "33333333-3333-4333-8333-333333333333", uploadId: upload })) void chunk; }, /not found/);
});
test("enforces shared quota and releases reservations on abort", async () => {
  const { engine, adapters } = setup(); await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "a.bin", sizeBytes: 80, accountLimitBytes: 1000 });
  await assert.rejects(engine.createUpload({ ownerId: owner, uploadId: "33333333-3333-4333-8333-333333333333", fileName: "b.bin", sizeBytes: 30, accountLimitBytes: 1000 }), /capacity is full/);
  await engine.abortUpload({ ownerId: owner, uploadId: upload }); assert.equal(adapters.inspect().reservedBytes, 0);
});
test("rejects unsafe identifiers, names and file sizes", async () => {
  const { engine } = setup();
  await assert.rejects(engine.createUpload({ ownerId: "../", uploadId: upload, fileName: "x", sizeBytes: 1 }), /owner ID/);
  await assert.rejects(engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "../x", sizeBytes: 1 }), /file name/);
  await assert.rejects(engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "x", sizeBytes: 101 }), /configured limit/);
});
test("detects corrupted chunks during streaming", async () => {
  const { engine, adapters } = setup(); await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "a.bin", sizeBytes: 4 });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([1,2,3,4]) }); await engine.completeUpload({ ownerId: owner, uploadId: upload });
  await adapters.objects.put(owner + "/" + upload + "/0000", new Uint8Array([1]));
  await assert.rejects(async () => { for await (const chunk of engine.readChunks({ ownerId: owner, uploadId: upload })) void chunk; }, /integrity check failed/);
});
test("detects same-length chunk tampering through SHA-256", async () => {
  const { engine, adapters } = setup(); await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "a.bin", sizeBytes: 4 });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes: new Uint8Array([1,2,3,4]) }); await engine.completeUpload({ ownerId: owner, uploadId: upload });
  await adapters.objects.put(owner + "/" + upload + "/0000", new Uint8Array([4,3,2,1]));
  await assert.rejects(async () => { for await (const chunk of engine.readChunks({ ownerId: owner, uploadId: upload })) void chunk; }, /checksum mismatch/);
});


test("account cleanup alerts trigger at 80%, 90%, and 100% quota usage", async () => {
  const { metadata, objects } = createMemoryStorageAdapters();
  const engine = createStorageEngine({
    metadata: {
      ...metadata,
      async getUsage() { return { totalAccountedBytes: 79 }; },
      async getCapacity() { return { reservedBytes: 0, maxReservedBytes: 100 }; }
    },
    objects
  });
  const at79 = await engine.getUsage(owner, 100);
  assert.equal(at79.quota.alert, "healthy");
  const thresholds = [
    [80, "warning"],
    [90, "critical"],
    [100, "full"]
  ];
  for (const [usedBytes, expected] of thresholds) {
    const thresholdEngine = createStorageEngine({
      metadata: {
        ...metadata,
        async getUsage() { return { totalAccountedBytes: usedBytes }; },
        async getCapacity() { return { reservedBytes: 0, maxReservedBytes: 100 }; }
      },
      objects
    });
    const usage = await thresholdEngine.getUsage(owner, 100);
    assert.equal(usage.quota.alert, expected);
    assert.equal(usage.quota.remainingBytes, 100 - usedBytes);
  }
});

test("shared physical capacity alerts at 80%, 90%, and 100%", async () => {
  const { metadata, objects } = createMemoryStorageAdapters();
  for (const [reservedBytes, expectedState, uploadAvailable] of [
    [79, "healthy", true],
    [80, "warning", true],
    [90, "critical", true],
    [100, "full", false]
  ]) {
    const engine = createStorageEngine({
      metadata: {
        ...metadata,
        async getUsage() { return { totalAccountedBytes: 0 }; },
        async getCapacity() { return { reservedBytes, maxReservedBytes: 100 }; }
      },
      objects
    });
    const usage = await engine.getUsage(owner, 100);
    assert.equal(usage.global.state, expectedState);
    assert.equal(usage.global.uploadAvailable, uploadAvailable);
  }
});
