import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createStorageEngine } from "./core.mjs";
import { createNativeStorageAdapters } from "./native-adapters.mjs";
import { backupAstraStorage, restoreAstraStorage, verifyStorageSnapshot } from "./backup.mjs";

const owner = "11111111-1111-4111-8111-111111111111";
const upload = "22222222-2222-4222-8222-222222222222";

test("offline backup and restore preserve complete files and verify chunk hashes", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "astra-backup-test-"));
  const data = path.join(root, "data");
  const backup = path.join(root, "backup");
  const restored = path.join(root, "restored");
  t.after(() => rm(root, { recursive: true, force: true }));

  const adapters = await createNativeStorageAdapters({ dataDir: data });
  const engine = createStorageEngine({ ...adapters });
  const bytes = new Uint8Array([10, 20, 30, 40, 50]);
  await engine.createUpload({ ownerId: owner, uploadId: upload, fileName: "sample.bin", sizeBytes: bytes.length });
  await engine.writeChunk({ ownerId: owner, uploadId: upload, index: 0, bytes });
  await engine.completeUpload({ ownerId: owner, uploadId: upload });
  await adapters.close();

  const backupReport = await backupAstraStorage(data, backup);
  assert.deepEqual(backupReport, { files: 1, reservedBytes: 5, verifiedChunks: 1, completeFiles: 1 });
  const restoreReport = await restoreAstraStorage(backup, restored);
  assert.deepEqual(restoreReport, backupReport);
  assert.deepEqual(await verifyStorageSnapshot(restored), backupReport);
  await writeFile(path.join(backup, "objects", owner, upload, "0000"), new Uint8Array([99, 99]));
  await assert.rejects(verifyStorageSnapshot(backup), /integrity check failed/);

  const restoredAdapters = await createNativeStorageAdapters({ dataDir: restored });
  const restoredEngine = createStorageEngine({ ...restoredAdapters });
  const output = [];
  for await (const chunk of restoredEngine.readChunks({ ownerId: owner, uploadId: upload })) output.push(...chunk);
  assert.deepEqual(output, [...bytes]);
  await restoredAdapters.close();
});


test("backup rejects symbolic links anywhere inside the storage tree", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "astra-backup-symlink-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = path.join(root, "data");
  const outside = path.join(root, "outside");
  await mkdir(data);
  await mkdir(outside);
  await writeFile(path.join(outside, "private.txt"), "not storage data");
  await symlink(outside, path.join(data, "objects"));
  await assert.rejects(verifyStorageSnapshot(data), /symbolic links/);
});

test("backup refuses to copy a live storage data directory", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "astra-backup-live-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = path.join(root, "data");
  const adapters = await createNativeStorageAdapters({ dataDir: data });
  await assert.rejects(backupAstraStorage(data, path.join(root, "backup")), /Stop the ASTRA Storage Node/);
  await adapters.close();
});
