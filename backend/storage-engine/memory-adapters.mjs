// Test-only adapters. Production adapters must enforce atomic reservations and owner-scoped access.
export function createMemoryStorageAdapters() {
  const records = new Map(), objects = new Map(); let reservedBytes = 0;
  const metadata = {
    async reserve(record, ceiling, accountLimitBytes = ceiling) {
      const key = record.ownerId + ":" + record.uploadId;
      if (records.has(key)) throw new Error("Upload already exists.");
      const accountReserved = [...records.values()].filter(item => item.ownerId === record.ownerId).reduce((sum, item) => sum + item.sizeBytes, 0);
      if (accountReserved + record.sizeBytes > accountLimitBytes) return "account-quota";
      if (reservedBytes + record.sizeBytes > ceiling) return null;
      records.set(key, structuredClone(record)); reservedBytes += record.sizeBytes; return structuredClone(record);
    },
    async get(ownerId, uploadId) { const value = records.get(ownerId + ":" + uploadId); return value ? structuredClone(value) : null; },
    async recordChunk(ownerId, uploadId, index, digest) {
      const value = records.get(ownerId + ":" + uploadId);
      if (!value || value.status !== "uploading") return false;
      const key = String(index), old = value.chunkHashes?.[key];
      if (old && old !== digest) throw new Error("Chunk index already has a different checksum.");
      value.chunkHashes = { ...(value.chunkHashes || {}), [key]: digest }; return true;
    },
    async update(ownerId, uploadId, patch) {
      const value = records.get(ownerId + ":" + uploadId); if (!value) throw new Error("Upload not found.");
      Object.assign(value, structuredClone(patch)); return structuredClone(value);
    },
    async release(ownerId, uploadId) {
      const key = ownerId + ":" + uploadId, value = records.get(key); if (!value) return;
      reservedBytes -= value.sizeBytes; records.delete(key);
    }
  };
  const objectStore = {
    async put(key, bytes) { objects.set(key, new Uint8Array(bytes)); },
    async get(key) { const value = objects.get(key); return value ? new Uint8Array(value) : null; },
    async exists(key) { return objects.has(key); },
    async deletePrefix(prefix) { for (const key of objects.keys()) if (key.startsWith(prefix)) objects.delete(key); }
  };
  return { metadata, objects: objectStore, inspect: () => ({ reservedBytes, objectCount: objects.size, uploadCount: records.size }) };
}
