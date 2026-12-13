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
  assert.equal(a.global.state, "healthy");
  assert.equal(a.global.uploadAvailable, true);
  assert.equal("reservedBytes" in a.global, false);
  assert.equal("files" in a.account, false);
  const ownFiles = await engine.listFiles(ownerA);
  assert.equal(ownFiles.length, 1);
  assert.equal(ownFiles[0].fileName, "a.bin");
  assert.equal(ownFiles[0].sizeBytes, 12);
  assert.equal((await engine.listFiles(ownerB))[0].uploadId, uploadB);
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
  assert.equal(after.global.state, "healthy");
  assert.equal(after.global.uploadAvailable, true);
});

test("native reservations enforce account quota atomically and calculate cleanup alert thresholds", async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "astra-account-quota-"));
  const maxReservedBytes = 800_000_000;
  const accountLimitBytes = 100;
  const adapters = await createNativeStorageAdapters({ dataDir, maxReservedBytes });
  t.after(async () => { await adapters.close(); await rm(dataDir, { recursive: true, force: true }); });
  const engine = createStorageEngine({ ...adapters, maxReservedBytes });

  await engine.createUpload({ ownerId: ownerA, uploadId: uploadA, fileName: "eighty.bin", sizeBytes: 80, accountLimitBytes });
  let usage = await engine.getUsage(ownerA, accountLimitBytes);
  assert.equal(usage.quota.alert, "warning");
  assert.equal(usage.quota.utilization, 0.8);
  assert.equal(usage.quota.remainingBytes, 20);

  await engine.createUpload({ ownerId: ownerA, uploadId: uploadB, fileName: "ten.bin", sizeBytes: 10, accountLimitBytes });
  usage = await engine.getUsage(ownerA, accountLimitBytes);
  assert.equal(usage.quota.alert, "critical");
  assert.equal(usage.quota.utilization, 0.9);

  await assert.rejects(
    engine.createUpload({ ownerId: ownerA, uploadId: "55555555-5555-4555-8555-555555555555", fileName: "over.bin", sizeBytes: 11, accountLimitBytes }),
    error => error.status === 413 && error.code === "ACCOUNT_STORAGE_QUOTA"
  );
  await engine.createUpload({ ownerId: ownerA, uploadId: "66666666-6666-4666-8666-666666666666", fileName: "last-ten.bin", sizeBytes: 10, accountLimitBytes });
  usage = await engine.getUsage(ownerA, accountLimitBytes);
  assert.equal(usage.quota.alert, "full");
  assert.equal(usage.quota.utilization, 1);
  assert.equal(usage.quota.remainingBytes, 0);
});
