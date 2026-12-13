const DEFAULT_CHUNK_BYTES = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function assertUuid(value, label) { if (typeof value !== "string" || !UUID.test(value)) throw new TypeError("Invalid " + label + "."); }
function expectedChunkBytes(sizeBytes, chunkBytes, index) {
  const count = Math.ceil(sizeBytes / chunkBytes);
  if (!Number.isInteger(index) || index < 0 || index >= count) return 0;
  return index === count - 1 ? sizeBytes - index * chunkBytes : chunkBytes;
}
async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function manifestHash(hashes) {
  return sha256(new TextEncoder().encode(hashes.join(":")));
}
/**
 * Provider-independent storage orchestration.
 * Metadata: reserve(record, ceiling), get(ownerId, uploadId), recordChunk(ownerId, uploadId, index, sha256), update(...), release(...)
 * Objects: put(key, bytes), get(key), exists(key), deletePrefix(prefix)
 * Metadata reservation and chunk-hash recording MUST be atomic.
 */
export function createStorageEngine({ metadata, objects, chunkBytes = DEFAULT_CHUNK_BYTES, maxFileBytes = 500_000_000, maxReservedBytes = 800_000_000 }) {
  if (!metadata || !objects) throw new TypeError("Metadata and object adapters are required.");
  for (const method of ["reserve", "get", "recordChunk", "update", "release"]) if (typeof metadata[method] !== "function") throw new TypeError("Metadata adapter is missing " + method + "().");
  for (const method of ["put", "get", "exists", "deletePrefix"]) if (typeof objects[method] !== "function") throw new TypeError("Object adapter is missing " + method + "().");
  for (const value of [chunkBytes, maxFileBytes, maxReservedBytes]) if (!Number.isSafeInteger(value) || value < 1) throw new TypeError("Storage limits must be positive safe integers.");
  const prefixFor = record => record.ownerId + "/" + record.uploadId;
  async function getOwned(ownerId, uploadId) {
    assertUuid(ownerId, "owner ID"); assertUuid(uploadId, "upload ID");
    const record = await metadata.get(ownerId, uploadId);
    return record && record.ownerId === ownerId && record.uploadId === uploadId ? record : null;
  }
  const uploadQueues = new Map();
  async function withUploadLock(ownerId, uploadId, operation) {
    const key = ownerId + ":" + uploadId;
    const previous = uploadQueues.get(key) || Promise.resolve();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const current = previous.then(() => gate);
    uploadQueues.set(key, current);
    await previous;
    try { return await operation(); }
    finally {
      release();
      if (uploadQueues.get(key) === current) uploadQueues.delete(key);
    }
  }
  return Object.freeze({
    limits: Object.freeze({ chunkBytes, maxFileBytes, maxReservedBytes }),
    async getUsage(ownerId, accountLimitBytes = maxReservedBytes) {
      assertUuid(ownerId, "owner ID");
      if (typeof metadata.getUsage !== "function" || typeof metadata.getCapacity !== "function") {
        throw new Error("Storage metadata adapter does not support usage reporting.");
      }
      if (!Number.isSafeInteger(accountLimitBytes) || accountLimitBytes < 1) throw new TypeError("Invalid account storage quota.");
      const [account, global] = await Promise.all([
        metadata.getUsage(ownerId),
        metadata.getCapacity()
      ]);
      const utilization = global.maxReservedBytes > 0 ? global.reservedBytes / global.maxReservedBytes : 1;
      const state = utilization >= 1 ? "full"
        : utilization >= 0.9 ? "critical"
          : utilization >= 0.8 ? "warning" : "healthy";
      return Object.freeze({
        account,
        // Ordinary accounts receive only a coarse capacity state. Exact shared
        // capacity figures remain internal to the operator/admin monitoring path.
        quota: {
          limitBytes: accountLimitBytes,
          usedBytes: account.totalAccountedBytes,
          remainingBytes: Math.max(0, accountLimitBytes - account.totalAccountedBytes),
          utilization: accountLimitBytes > 0 ? account.totalAccountedBytes / accountLimitBytes : 1,
          alert: account.totalAccountedBytes >= accountLimitBytes ? "full"
            : account.totalAccountedBytes / accountLimitBytes >= 0.9 ? "critical"
              : account.totalAccountedBytes / accountLimitBytes >= 0.8 ? "warning" : "healthy"
        },
        global: { state, uploadAvailable: utilization < 1 }
      });
    },
    async listFiles(ownerId) {
      assertUuid(ownerId, "owner ID");
      if (typeof metadata.listFiles !== "function") throw new Error("Storage metadata adapter does not support file listing.");
      return metadata.listFiles(ownerId);
    },
    async createUpload({ ownerId, uploadId, fileName, sizeBytes, mimeType = "application/octet-stream", accountLimitBytes = maxReservedBytes }) {
      assertUuid(ownerId, "owner ID"); assertUuid(uploadId, "upload ID");
      if (typeof fileName !== "string" || !fileName.trim() || fileName.length > 240 || /[/\\\\]/.test(fileName)) throw new TypeError("Invalid file name.");
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > maxFileBytes) throw new RangeError("File size is outside the configured limit.");
      if (typeof mimeType !== "string" || !mimeType.trim() || mimeType.length > 160) throw new TypeError("Invalid MIME type.");
      if (!Number.isSafeInteger(accountLimitBytes) || accountLimitBytes < 1) throw new TypeError("Invalid account storage quota.");
      const normalizedName = fileName.trim();
      const normalizedMime = mimeType.toLowerCase();
      const existing = await metadata.get(ownerId, uploadId);
      if (existing) {
        if (existing.fileName !== normalizedName || existing.mimeType !== normalizedMime || existing.sizeBytes !== sizeBytes) {
          throw new Error("Upload session already exists with different file metadata.");
        }
        return Object.freeze({ uploadId, chunkBytes: existing.chunkBytes, chunkCount: existing.chunkCount, sizeBytes, status: existing.status });
      }
      const record = { ownerId, uploadId, fileName: normalizedName, mimeType: normalizedMime, sizeBytes, chunkBytes, chunkCount: Math.ceil(sizeBytes / chunkBytes), chunkHashes: {}, status: "uploading", createdAt: new Date().toISOString() };
      const reserved = await metadata.reserve(record, maxReservedBytes, accountLimitBytes);
      if (reserved === "account-quota") throw Object.assign(new RangeError("Your ASTRA account storage quota is full. Delete files you no longer need to upload more."), { status: 413, code: "ACCOUNT_STORAGE_QUOTA" });
      if (!reserved) throw Object.assign(new RangeError("Shared storage capacity is full."), { status: 507, code: "SHARED_STORAGE_CAPACITY" });
      return Object.freeze({ uploadId, chunkBytes, chunkCount: record.chunkCount, sizeBytes, status: "uploading" });
    },
    async writeChunk({ ownerId, uploadId, index, bytes }) {
      return withUploadLock(ownerId, uploadId, async () => {
        const record = await getOwned(ownerId, uploadId);
        if (!record || record.status !== "uploading") throw new Error("Upload is not active.");
        if (!(bytes instanceof Uint8Array)) throw new TypeError("Chunk must be a Uint8Array.");
        const expected = expectedChunkBytes(record.sizeBytes, record.chunkBytes, index);
        if (!expected || bytes.byteLength !== expected) throw new RangeError("Chunk size or index is invalid.");
        const digest = await sha256(bytes);
        const key = prefixFor(record) + "/" + String(index).padStart(4, "0");
        await objects.put(key, bytes);
        const saved = await metadata.recordChunk(ownerId, uploadId, index, digest);
        if (!saved) throw new Error("Chunk metadata could not be committed.");
        return { index, bytes: bytes.byteLength, sha256: digest };
      });
    },
    async resumeUpload({ ownerId, uploadId }) {
      const record = await getOwned(ownerId, uploadId);
      if (!record) throw new Error("Upload not found.");
      const receivedChunks = [];
      const missingChunks = [];
      for (let index = 0; index < record.chunkCount; index++) {
        const digest = record.chunkHashes?.[String(index)];
        const key = prefixFor(record) + "/" + String(index).padStart(4, "0");
        if (digest && /^[a-f0-9]{64}$/.test(digest) && await objects.exists(key)) receivedChunks.push(index);
        else missingChunks.push(index);
      }
      return Object.freeze({
        uploadId, status: record.status, sizeBytes: record.sizeBytes,
        chunkBytes: record.chunkBytes, chunkCount: record.chunkCount,
        receivedChunks, missingChunks, manifestSha256: record.manifestSha256 || null
      });
    },
    async completeUpload({ ownerId, uploadId }) {
      return withUploadLock(ownerId, uploadId, async () => {
        const record = await getOwned(ownerId, uploadId);
        if (!record) throw new Error("Upload not found.");
        if (record.status === "complete") return { uploadId, status: "complete", manifestSha256: record.manifestSha256 };
        if (record.status !== "uploading") throw new Error("Upload cannot be completed.");
        const hashes = [];
        for (let index = 0; index < record.chunkCount; index++) {
          const hash = record.chunkHashes?.[String(index)];
          const key = prefixFor(record) + "/" + String(index).padStart(4, "0");
          if (!hash || !/^[a-f0-9]{64}$/.test(hash) || !(await objects.exists(key))) throw new Error("Upload is missing one or more verified chunks.");
          const bytes = await objects.get(key);
          if (!(bytes instanceof Uint8Array) || bytes.byteLength !== expectedChunkBytes(record.sizeBytes, record.chunkBytes, index) || await sha256(bytes) !== hash) throw new Error("Upload chunk integrity verification failed.");
          hashes.push(hash);
        }
        const manifestSha256 = await manifestHash(hashes);
        await metadata.update(ownerId, uploadId, { status: "complete", manifestSha256, completedAt: new Date().toISOString() });
        return { uploadId, status: "complete", manifestSha256 };
      });
    },
    async *readChunks({ ownerId, uploadId }) {
      const record = await getOwned(ownerId, uploadId);
      if (!record || record.status !== "complete") throw new Error("Completed file not found.");
      for (let index = 0; index < record.chunkCount; index++) {
        const bytes = await objects.get(prefixFor(record) + "/" + String(index).padStart(4, "0"));
        if (!(bytes instanceof Uint8Array) || bytes.byteLength !== expectedChunkBytes(record.sizeBytes, record.chunkBytes, index)) throw new Error("Stored file integrity check failed at chunk " + index + ".");
        if (await sha256(bytes) !== record.chunkHashes?.[String(index)]) throw new Error("Stored file checksum mismatch at chunk " + index + ".");
        yield bytes;
      }
    },
    async abortUpload({ ownerId, uploadId }) {
      return withUploadLock(ownerId, uploadId, async () => {
        const record = await getOwned(ownerId, uploadId);
        if (!record) return false;
        if (record.status === "complete") throw new Error("Completed files must be deleted explicitly.");
        await objects.deletePrefix(prefixFor(record) + "/");
        await metadata.release(ownerId, uploadId);
        return true;
      });
    },
    async deleteFile({ ownerId, uploadId }) {
      return withUploadLock(ownerId, uploadId, async () => {
        const record = await getOwned(ownerId, uploadId);
        if (!record) return false;
        await objects.deletePrefix(prefixFor(record) + "/");
        await metadata.release(ownerId, uploadId);
        return true;
      });
    },
    async sweepStaleUploads({ olderThanMs = 24 * 60 * 60 * 1000, limit = 100, now = Date.now() } = {}) {
      if (typeof metadata.listForCleanup !== "function" || typeof metadata.claimForCleanup !== "function") throw new Error("This metadata adapter does not support stale-upload cleanup.");
      if (!Number.isSafeInteger(olderThanMs) || olderThanMs < 60_000) throw new RangeError("Cleanup age must be at least one minute.");
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new RangeError("Cleanup batch size is invalid.");
      if (!Number.isFinite(now)) throw new TypeError("Invalid cleanup time.");
      const cutoffIso = new Date(now - olderThanMs).toISOString();
      const candidates = await metadata.listForCleanup(cutoffIso, limit);
      const results = { scanned: candidates.length, deleted: 0, skipped: 0, failed: 0 };
      for (const candidate of candidates) {
        await withUploadLock(candidate.ownerId, candidate.uploadId, async () => {
          try {
            if (!await metadata.claimForCleanup(candidate.ownerId, candidate.uploadId, cutoffIso)) {
              results.skipped++;
              return;
            }
            await objects.deletePrefix(prefixFor(candidate) + "/");
            await metadata.release(candidate.ownerId, candidate.uploadId);
            results.deleted++;
          } catch {
            results.failed++;
          }
        });
      }
      return results;
    }
  });
}
