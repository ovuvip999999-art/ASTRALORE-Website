const DEFAULT_CHUNK_BYTES = 5 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function assertUuid(value, label) { if (typeof value !== "string" || !UUID.test(value)) throw new TypeError("Invalid " + label + "."); }
function expectedChunkBytes(sizeBytes, chunkBytes, index) {
  const count = Math.ceil(sizeBytes / chunkBytes);
  if (!Number.isInteger(index) || index < 0 || index >= count) return 0;
  return index === count - 1 ? sizeBytes - index * chunkBytes : chunkBytes;
}
/**
 * Provider-independent storage orchestration.
 * metadata: reserve(record, ceiling), get(ownerId, uploadId), update(ownerId, uploadId, patch), release(ownerId, uploadId)
 * objects: put(key, bytes), get(key), exists(key), deletePrefix(prefix)
 * Metadata reserve() MUST enforce the shared quota atomically.
 */
export function createStorageEngine({ metadata, objects, chunkBytes = DEFAULT_CHUNK_BYTES, maxFileBytes = 500_000_000, maxReservedBytes = 800_000_000 }) {
  if (!metadata || !objects) throw new TypeError("Metadata and object adapters are required.");
  for (const method of ["reserve", "get", "update", "release"]) if (typeof metadata[method] !== "function") throw new TypeError("Metadata adapter is missing " + method + "().");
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
      const record = { ownerId, uploadId, fileName: fileName.trim(), mimeType: mimeType.toLowerCase(), sizeBytes, chunkBytes, chunkCount: Math.ceil(sizeBytes / chunkBytes), status: "uploading", createdAt: new Date().toISOString() };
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
      await objects.put(prefixFor(record) + "/" + String(index).padStart(4, "0"), bytes);
      return { index, bytes: bytes.byteLength };
    },
    async completeUpload({ ownerId, uploadId }) {
      const record = await getOwned(ownerId, uploadId);
      if (!record) throw new Error("Upload not found.");
      if (record.status === "complete") return { uploadId, status: "complete" };
      if (record.status !== "uploading") throw new Error("Upload cannot be completed.");
      for (let index = 0; index < record.chunkCount; index++) if (!(await objects.exists(prefixFor(record) + "/" + String(index).padStart(4, "0")))) throw new Error("Upload is missing one or more chunks.");
      await metadata.update(ownerId, uploadId, { status: "complete", completedAt: new Date().toISOString() });
      return { uploadId, status: "complete" };
    },
    async *readChunks({ ownerId, uploadId }) {
      const record = await getOwned(ownerId, uploadId);
      if (!record || record.status !== "complete") throw new Error("Completed file not found.");
      for (let index = 0; index < record.chunkCount; index++) {
        const bytes = await objects.get(prefixFor(record) + "/" + String(index).padStart(4, "0"));
        if (!(bytes instanceof Uint8Array) || bytes.byteLength !== expectedChunkBytes(record.sizeBytes, record.chunkBytes, index)) throw new Error("Stored file integrity check failed at chunk " + index + ".");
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
