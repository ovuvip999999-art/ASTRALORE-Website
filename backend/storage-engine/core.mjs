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
  return Object.freeze({
    limits: Object.freeze({ chunkBytes, maxFileBytes, maxReservedBytes }),
    async createUpload({ ownerId, uploadId, fileName, sizeBytes, mimeType = "application/octet-stream" }) {
      assertUuid(ownerId, "owner ID"); assertUuid(uploadId, "upload ID");
      if (typeof fileName !== "string" || !fileName.trim() || fileName.length > 240 || /[/\\\\]/.test(fileName)) throw new TypeError("Invalid file name.");
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > maxFileBytes) throw new RangeError("File size is outside the configured limit.");
      if (typeof mimeType !== "string" || !mimeType.trim() || mimeType.length > 160) throw new TypeError("Invalid MIME type.");
      const record = { ownerId, uploadId, fileName: fileName.trim(), mimeType: mimeType.toLowerCase(), sizeBytes, chunkBytes, chunkCount: Math.ceil(sizeBytes / chunkBytes), chunkHashes: {}, status: "uploading", createdAt: new Date().toISOString() };
      const reserved = await metadata.reserve(record, maxReservedBytes);
      if (!reserved) throw new RangeError("Shared storage capacity is full.");
      return Object.freeze({ uploadId, chunkBytes, chunkCount: record.chunkCount, sizeBytes, status: "uploading" });
    },
    async writeChunk({ ownerId, uploadId, index, bytes }) {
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
      const record = await getOwned(ownerId, uploadId);
      if (!record) return false;
      if (record.status === "complete") throw new Error("Completed files must be deleted explicitly.");
      await objects.deletePrefix(prefixFor(record) + "/"); await metadata.release(ownerId, uploadId); return true;
    },
    async deleteFile({ ownerId, uploadId }) {
      const record = await getOwned(ownerId, uploadId);
      if (!record) return false;
      await objects.deletePrefix(prefixFor(record) + "/"); await metadata.release(ownerId, uploadId); return true;
    }
  });
}
