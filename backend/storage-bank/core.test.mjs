import test from "node:test";
import assert from "node:assert/strict";
import {
  STORAGE_BANK_QUOTA_BYTES,
  STORAGE_BANK_MAX_FILE_BYTES,
  StorageBankError,
  normalizeStoragePath,
  validateStorageFile,
  createQuotaLedger,
  assertStorageProvider
} from "./core.mjs";

test("defines the free local storage limits", () => {
  assert.equal(STORAGE_BANK_QUOTA_BYTES, 2_000_000_000);
  assert.equal(STORAGE_BANK_MAX_FILE_BYTES, 70_000_000);
});

test("normalizes safe paths and rejects traversal", () => {
  assert.equal(normalizeStoragePath("Documents/notes.txt"), "Documents/notes.txt");
  assert.throws(() => normalizeStoragePath("../private.txt"), { code: "INVALID_PATH" });
  assert.throws(() => normalizeStoragePath("Documents/../../private.txt"), { code: "INVALID_PATH" });
  assert.throws(() => normalizeStoragePath("C:/private.txt"), { code: "INVALID_PATH" });
  assert.throws(() => normalizeStoragePath("folder/name."), { code: "INVALID_PATH" });
});

test("validates file size and MIME metadata", () => {
  assert.deepEqual(validateStorageFile({ path: "notes.txt", sizeBytes: 70_000_000, mimeType: "TEXT/PLAIN" }), {
    path: "notes.txt", sizeBytes: 70_000_000, mimeType: "text/plain"
  });
  assert.throws(() => validateStorageFile({ path: "large.bin", sizeBytes: 70_000_001 }), { code: "FILE_TOO_LARGE" });
  assert.throws(() => validateStorageFile({ path: "empty.bin", sizeBytes: 0 }), { code: "INVALID_SIZE" });
});

test("quota ledger reserves, commits and releases capacity", async () => {
  const ledger = createQuotaLedger({ quotaBytes: 100 });
  await ledger.reserve("a", 70);
  assert.equal(ledger.snapshot().remainingBytes, 30);
  await ledger.commit("a");
  assert.equal(ledger.snapshot().committedBytes, 70);
  await ledger.reserve("b", 30);
  assert.equal(ledger.snapshot().remainingBytes, 0);
  assert.equal(await ledger.release("b"), true);
  assert.equal(ledger.snapshot().remainingBytes, 30);
});

test("quota ledger rejects overcommit and duplicate reservations", async () => {
  const ledger = createQuotaLedger({ quotaBytes: 100 });
  await ledger.reserve("a", 70);
  await assert.rejects(ledger.reserve("b", 31), { code: "QUOTA_EXCEEDED" });
  await assert.rejects(ledger.reserve("a", 1), { code: "DUPLICATE_RESERVATION" });
});

test("concurrent reservations cannot exceed quota", async () => {
  const ledger = createQuotaLedger({ quotaBytes: 100 });
  const results = await Promise.allSettled([
    ledger.reserve("a", 60),
    ledger.reserve("b", 60)
  ]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(ledger.snapshot().usedBytes, 60);
});

test("committed files cannot be released as pending reservations", async () => {
  const ledger = createQuotaLedger({ quotaBytes: 100 });
  await ledger.reserve("a", 40);
  await ledger.commit("a");
  assert.equal(await ledger.release("a"), false);
  assert.equal(ledger.snapshot().committedBytes, 40);
  assert.equal(await ledger.removeCommitted("a"), true);
  assert.equal(ledger.snapshot().usedBytes, 0);
});

test("provider contract rejects missing capabilities", () => {
  assert.throws(() => assertStorageProvider({}), { code: "PROVIDER_INCOMPLETE" });
  const provider = Object.fromEntries(
    ["requestAccess", "getCapabilities", "writeFile", "readFile", "listFiles", "deleteFile", "getFileInfo"]
      .map(method => [method, async () => {}])
  );
  assert.equal(assertStorageProvider(provider), provider);
});
