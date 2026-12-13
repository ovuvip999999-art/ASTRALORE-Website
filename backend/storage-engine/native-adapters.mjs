import { createHash } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat, writeFile, link } from "node:fs/promises";
import path from "node:path";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const MAX_CHUNK_BYTES = 5 * 1024 * 1024;
const emptyState = () => ({ version: 1, reservedBytes: 0, files: {} });
const clone = value => structuredClone(value);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
function validateState(value, maxReservedBytes) {
  if (!value || value.version !== 1 || !Number.isSafeInteger(value.reservedBytes) ||
      value.reservedBytes < 0 || value.reservedBytes > maxReservedBytes ||
      !value.files || typeof value.files !== "object" || Array.isArray(value.files)) return false;
  let total = 0;
  for (const [uploadId, record] of Object.entries(value.files)) {
    if (!UUID.test(uploadId) || !record || record.uploadId !== uploadId ||
        !UUID.test(record.ownerId || "") ||
        typeof record.fileName !== "string" || !record.fileName.trim() ||
        typeof record.mimeType !== "string" || !record.mimeType.trim() ||
        !Number.isSafeInteger(record.sizeBytes) || record.sizeBytes < 1 ||
        !Number.isSafeInteger(record.chunkBytes) || record.chunkBytes < 1 || record.chunkBytes > MAX_CHUNK_BYTES ||
        record.chunkCount !== Math.ceil(record.sizeBytes / record.chunkBytes) ||
        !["uploading", "deleting", "complete"].includes(record.status) ||
        typeof record.createdAt !== "string" || !Number.isFinite(Date.parse(record.createdAt)) ||
        !record.chunkHashes || typeof record.chunkHashes !== "object" || Array.isArray(record.chunkHashes)) return false;
    for (const [index, hash] of Object.entries(record.chunkHashes)) {
      if (!/^\d+$/.test(index) || Number(index) >= record.chunkCount || !HASH.test(hash)) return false;
    }
    if (record.status === "complete" &&
        (Object.keys(record.chunkHashes).length !== record.chunkCount || !HASH.test(record.manifestSha256 || ""))) return false;
    total += record.sizeBytes;
    if (!Number.isSafeInteger(total) || total > maxReservedBytes) return false;
  }
  return total === value.reservedBytes;
}

function validKey(key) {
  const parts = typeof key === "string" ? key.split("/") : [];
  return parts.length === 3 && UUID.test(parts[0]) && UUID.test(parts[1]) && /^\d{4}$/.test(parts[2]);
}
function validPrefix(prefix) {
  const parts = typeof prefix === "string" ? prefix.split("/") : [];
  if (parts.at(-1) === "") parts.pop();
  return parts.length === 2 && UUID.test(parts[0]) && UUID.test(parts[1]);
}
function safeResolve(root, relative) {
  const target = path.resolve(root, relative);
  if (target !== root && !target.startsWith(root + path.sep)) throw new TypeError("Storage path escaped its root.");
  return target;
}

/**
 * First-party, dependency-free Node.js adapter for ASTRA Storage Engine.
 * One process must own a data directory at a time. Put the directory on a
 * persistent disk and back it up; do not use ephemeral serverless filesystems.
 */
export async function createNativeStorageAdapters({ dataDir, maxReservedBytes = 800_000_000 } = {}) {
  if (typeof dataDir !== "string" || !dataDir.trim()) throw new TypeError("A persistent dataDir is required.");
  if (!Number.isSafeInteger(maxReservedBytes) || maxReservedBytes < 1) throw new TypeError("Invalid storage ceiling.");
  const root = path.resolve(dataDir);
  const objectsRoot = path.join(root, "objects");
  await mkdir(objectsRoot, { recursive: true, mode: 0o700 });
  const lockPath = path.join(root, ".astra-storage.lock");
  let lockHandle;
  try {
    lockHandle = await open(lockPath, "wx", 0o600);
    await lockHandle.writeFile(String(process.pid));
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("ASTRA native storage data directory is already in use by another process.");
    throw error;
  }
  let state;
  try {
    state = JSON.parse(await readFile(path.join(root, "metadata.json"), "utf8"));
    if (!validateState(state, maxReservedBytes)) throw new Error("invalid metadata shape");
  } catch (error) {
    if (error.code === "ENOENT") state = emptyState();
    else {
      await lockHandle.close();
      await rm(lockPath, { force: true });
      throw new Error("ASTRA native storage metadata is corrupt; refusing to overwrite it.", { cause: error });
    }
  }
  let queue = Promise.resolve();
  const exclusive = fn => {
    const next = queue.then(fn, fn);
    queue = next.then(() => undefined, () => undefined);
    return next;
  };
  async function persist(next) {
    const target = path.join(root, "metadata.json");
    const temp = path.join(root, "metadata." + process.pid + ".tmp");
    await writeFile(temp, JSON.stringify(next), { mode: 0o600 });
    await rename(temp, target);
    state = next;
  }
  const metadata = {
    reserve(record, ceiling, accountLimitBytes = maxReservedBytes) {
      return exclusive(async () => {
        if (ceiling !== maxReservedBytes) throw new Error("Storage quota configuration mismatch.");
        if (!Number.isSafeInteger(accountLimitBytes) || accountLimitBytes < 1) throw new Error("Invalid account storage quota.");
        if (state.files[record.uploadId]) throw Object.assign(new Error("Upload ID already exists."), { status: 409 });
        const accountReserved = Object.values(state.files)
          .filter(item => item.ownerId === record.ownerId)
          .reduce((sum, item) => sum + item.sizeBytes, 0);
        if (accountReserved + record.sizeBytes > accountLimitBytes) return "account-quota";
        if (state.reservedBytes + record.sizeBytes > maxReservedBytes) return false;
        const next = clone(state);
        next.files[record.uploadId] = clone(record);
        next.reservedBytes += record.sizeBytes;
        await persist(next);
        return true;
      });
    },
    get(ownerId, uploadId) {
      return exclusive(async () => {
        const record = state.files[uploadId];
        return record?.ownerId === ownerId ? clone(record) : null;
      });
    },
    getUsage(ownerId) {
      return exclusive(async () => {
        const files = Object.values(state.files).filter(record => record.ownerId === ownerId);
        const completedBytes = files.filter(record => record.status === "complete").reduce((sum, record) => sum + record.sizeBytes, 0);
        const pendingBytes = files.filter(record => record.status !== "complete").reduce((sum, record) => sum + record.sizeBytes, 0);
        return {
          ownerId,
          fileCount: files.filter(record => record.status === "complete").length,
          pendingUploadCount: files.filter(record => record.status !== "complete").length,
          usedBytes: completedBytes,
          reservedBytes: pendingBytes,
          totalAccountedBytes: completedBytes + pendingBytes
        };
      });
    },
    getCapacity() {
      return exclusive(async () => ({
        reservedBytes: state.reservedBytes,
        maxReservedBytes,
        availableReservedBytes: Math.max(0, maxReservedBytes - state.reservedBytes)
      }));
    },
    listFiles(ownerId) {
      return exclusive(async () => Object.values(state.files)
        .filter(record => record.ownerId === ownerId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(record => ({
          uploadId: record.uploadId,
          fileName: record.fileName,
          mimeType: record.mimeType,
          sizeBytes: record.sizeBytes,
          status: record.status,
          createdAt: record.createdAt
        })));
    },
    listForCleanup(cutoffIso, limit = 100) {
      return exclusive(async () => Object.values(state.files)
        .filter(record => record.status === "deleting" || (record.status === "uploading" && record.createdAt <= cutoffIso))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit).map(clone));
    },
    claimForCleanup(ownerId, uploadId, cutoffIso) {
      return exclusive(async () => {
        const record = state.files[uploadId];
        if (!record || record.ownerId !== ownerId) return false;
        if (record.status === "deleting") return true;
        if (record.status !== "uploading" || record.createdAt > cutoffIso) return false;
        const next = clone(state);
        next.files[uploadId].status = "deleting";
        next.files[uploadId].deletingAt = new Date().toISOString();
        await persist(next);
        return true;
      });
    },
    recordChunk(ownerId, uploadId, index, hash) {
      return exclusive(async () => {
        const record = state.files[uploadId];
        if (!record || record.ownerId !== ownerId || record.status !== "uploading" || !Number.isInteger(index) || index < 0 || index >= record.chunkCount || !HASH.test(hash)) return false;
        const old = record.chunkHashes[String(index)];
        if (old && old !== hash) throw new Error("Chunk checksum conflict.");
        const next = clone(state);
        next.files[uploadId].chunkHashes[String(index)] = hash;
        await persist(next);
        return true;
      });
    },
    update(ownerId, uploadId, patch) {
      return exclusive(async () => {
        const record = state.files[uploadId];
        if (!record || record.ownerId !== ownerId) throw new Error("Upload not found.");
        if (patch.status === "complete" && record.status !== "uploading") throw new Error("Upload is no longer active.");
        if (patch.status === "deleting" && !["uploading", "deleting"].includes(record.status)) throw new Error("Completed upload cannot enter cleanup.");
        const next = clone(state);
        Object.assign(next.files[uploadId], clone(patch));
        await persist(next);
        return clone(next.files[uploadId]);
      });
    },
    release(ownerId, uploadId) {
      return exclusive(async () => {
        const record = state.files[uploadId];
        if (!record || record.ownerId !== ownerId) return false;
        const next = clone(state);
        delete next.files[uploadId];
        next.reservedBytes -= record.sizeBytes;
        await persist(next);
        return true;
      });
    }
  };
  const objects = {
    async put(key, bytes) {
      if (!validKey(key) || !(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > MAX_CHUNK_BYTES) throw new TypeError("Invalid ASTRA storage chunk.");
      const target = safeResolve(objectsRoot, key);
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      const temp = target + "." + process.pid + ".tmp";
      try {
        await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
        try {
          await link(temp, target);
          await rm(temp, { force: true });
        } catch (error) {
          await rm(temp, { force: true });
          if (error.code !== "EEXIST") throw error;
          const old = await readFile(target);
          if (old.length !== bytes.length || digest(old) !== digest(bytes)) throw new Error("Existing chunk differs from retry.");
        }
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const old = await readFile(target);
        if (old.length !== bytes.length || digest(old) !== digest(bytes)) throw new Error("Existing chunk differs from retry.");
      }
      return true;
    },
    async get(key) {
      if (!validKey(key)) return null;
      try { return new Uint8Array(await readFile(safeResolve(objectsRoot, key))); }
      catch (error) { if (error.code === "ENOENT") return null; throw error; }
    },
    async exists(key) {
      if (!validKey(key)) return false;
      try { return (await stat(safeResolve(objectsRoot, key))).isFile(); }
      catch (error) { if (error.code === "ENOENT") return false; throw error; }
    },
    async deletePrefix(prefix) {
      if (!validPrefix(prefix)) throw new TypeError("Invalid ASTRA storage prefix.");
      await rm(safeResolve(objectsRoot, prefix), { recursive: true, force: true });
      return true;
    }
  };
  let closed = false;
  return {
    metadata, objects,
    close: async () => {
      if (closed) return;
      await queue;
      closed = true;
      await lockHandle.close();
      await rm(lockPath, { force: true });
    }
  };
}
