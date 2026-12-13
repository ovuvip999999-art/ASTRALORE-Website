import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createNativeStorageAdapters } from "./native-adapters.mjs";
import { createStorageEngine } from "./core.mjs";

const ownerA = "11111111-1111-4111-8111-111111111111";
const ownerB = "33333333-3333-4333-8333-333333333333";
const uploadA = "22222222-2222-4222-8222-222222222222";
const uploadB = "44444444-4444-4444-8444-444444444444";

test("storage usage reports account-scoped bytes and shared capacity without cross-account file details", async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "astra-capacity-"));
  const maxReservedBytes = 800_000_000;
  const adapters = await createNativeStorageAdapters({ dataDir, maxReservedBytes });
  t.after(async () => { await adapters.close(); await rm(dataDir, { recursive: true, force: true }); });
  const engine = createStorageEngine({ ...adapters, maxReservedBytes });

  await engine.createUpload({ ownerId: ownerA, uploadId: uploadA, fileName: "a.bin", sizeBytes: 12 });
  await engine.createUpload({ ownerId: ownerB, uploadId: uploadB, fileName: "b.bin", sizeBytes: 23 });

  const a = await engine.getUsage(ownerA);
  const b = await engine.getUsage(ownerB);

  assert.deepEqual(a.account, {
    ownerId: ownerA,
    fileCount: 0,
    pendingUploadCount: 1,
    usedBytes: 0,
    reservedBytes: 12,
    totalAccountedBytes: 12
  });
  assert.equal(b.account.totalAccountedBytes, 23);
  assert.equal(a.global.reservedBytes, 35);
  assert.equal(a.global.maxReservedBytes, maxReservedBytes);
  assert.equal(a.global.availableReservedBytes, maxReservedBytes - 35);
  assert.equal(a.global.utilization, 35 / maxReservedBytes);
  assert.equal("files" in a.account, false);
});

test("deleting a file releases its capacity reservation from account and global usage", async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "astra-capacity-delete-"));
  const maxReservedBytes = 800_000_000;
  const adapters = await createNativeStorageAdapters({ dataDir, maxReservedBytes });
  t.after(async () => { await adapters.close(); await rm(dataDir, { recursive: true, force: true }); });
  const engine = createStorageEngine({ ...adapters, maxReservedBytes });

  await engine.createUpload({ ownerId: ownerA, uploadId: uploadA, fileName: "cleanup.bin", sizeBytes: 64 });
  assert.equal((await engine.getUsage(ownerA)).account.totalAccountedBytes, 64);

  await engine.deleteFile({ ownerId: ownerA, uploadId: uploadA });
  const after = await engine.getUsage(ownerA);
  assert.equal(after.account.totalAccountedBytes, 0);
  assert.equal(after.global.reservedBytes, 0);
  assert.equal(after.global.availableReservedBytes, maxReservedBytes);
});
