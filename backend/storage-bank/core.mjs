export const STORAGE_BANK_QUOTA_BYTES = 2_000_000_000;
export const STORAGE_BANK_MAX_FILE_BYTES = 70_000_000;

export class StorageBankError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "StorageBankError";
    this.code = code;
  }
}

export function normalizeStoragePath(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new StorageBankError("INVALID_PATH", "A storage path is required.");
  }
  const normalized = value.normalize("NFC").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const parts = normalized.split("/");
  if (parts.some(part =>
    !part || part === "." || part === ".." ||
    /[\u0000-\u001f\u007f]/.test(part) ||
    /[<>:"|?*]/.test(part) ||
    /[. ]$/.test(part)
  )) {
    throw new StorageBankError("INVALID_PATH", "The storage path contains an unsupported or unsafe segment.");
  }
  if (normalized.length > 1024 || parts.some(part => part.length > 240)) {
    throw new StorageBankError("INVALID_PATH", "The storage path is too long.");
  }
  return parts.join("/");
}

export function validateStorageFile({ path, sizeBytes, mimeType = "application/octet-stream" }) {
  const safePath = normalizeStoragePath(path);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
    throw new StorageBankError("INVALID_SIZE", "File size must be a positive whole number of bytes.");
  }
  if (sizeBytes > STORAGE_BANK_MAX_FILE_BYTES) {
    throw new StorageBankError("FILE_TOO_LARGE", "The maximum ASTRA Storage Bank file size is 70 MB.");
  }
  if (typeof mimeType !== "string" || !mimeType.trim() || mimeType.length > 160) {
    throw new StorageBankError("INVALID_MIME_TYPE", "The file type is invalid.");
  }
  return Object.freeze({
    path: safePath,
    sizeBytes,
    mimeType: mimeType.trim().toLowerCase()
  });
}

export function createQuotaLedger({ quotaBytes = STORAGE_BANK_QUOTA_BYTES } = {}) {
  if (!Number.isSafeInteger(quotaBytes) || quotaBytes < 1) {
    throw new TypeError("Quota must be a positive safe integer.");
  }
  const reservations = new Map();
  const committed = new Map();
  let queue = Promise.resolve();

  async function serialized(operation) {
    const previous = queue;
    let release;
    queue = new Promise(resolve => { release = resolve; });
    await previous;
    try { return await operation(); }
    finally { release(); }
  }

  function totals() {
    let reservedBytes = 0;
    let committedBytes = 0;
    for (const bytes of reservations.values()) reservedBytes += bytes;
    for (const bytes of committed.values()) committedBytes += bytes;
    return {
      quotaBytes,
      reservedBytes,
      committedBytes,
      usedBytes: reservedBytes + committedBytes,
      remainingBytes: Math.max(0, quotaBytes - reservedBytes - committedBytes)
    };
  }

  return Object.freeze({
    async reserve(reservationId, sizeBytes) {
      if (typeof reservationId !== "string" || !reservationId.trim()) {
        throw new StorageBankError("INVALID_RESERVATION", "A reservation ID is required.");
      }
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > STORAGE_BANK_MAX_FILE_BYTES) {
        throw new StorageBankError("INVALID_SIZE", "The reservation size is invalid.");
      }
      return serialized(() => {
        if (reservations.has(reservationId) || committed.has(reservationId)) {
          throw new StorageBankError("DUPLICATE_RESERVATION", "This file already has a quota reservation.");
        }
        if (sizeBytes > totals().remainingBytes) {
          throw new StorageBankError("QUOTA_EXCEEDED", "The ASTRA Storage Bank quota has insufficient remaining space.");
        }
        reservations.set(reservationId, sizeBytes);
        return totals();
      });
    },
    async commit(reservationId) {
      return serialized(() => {
        if (!reservations.has(reservationId)) {
          throw new StorageBankError("RESERVATION_NOT_FOUND", "The file reservation does not exist.");
        }
        const bytes = reservations.get(reservationId);
        reservations.delete(reservationId);
        committed.set(reservationId, bytes);
        return totals();
      });
    },
    async release(reservationId) {
      return serialized(() => {
        if (!reservations.has(reservationId)) return false;
        reservations.delete(reservationId);
        return true;
      });
    },
    async removeCommitted(fileId) {
      return serialized(() => committed.delete(fileId));
    },
    snapshot() {
      return Object.freeze(totals());
    }
  });
}

export function assertStorageProvider(provider) {
  const required = ["requestAccess", "getCapabilities", "writeFile", "readFile", "listFiles", "deleteFile", "getFileInfo"];
  if (!provider || typeof provider !== "object") {
    throw new StorageBankError("PROVIDER_REQUIRED", "A Storage Bank provider is required.");
  }
  const missing = required.filter(method => typeof provider[method] !== "function");
  if (missing.length) {
    throw new StorageBankError("PROVIDER_INCOMPLETE", "Storage provider is missing: " + missing.join(", ") + ".");
  }
  return provider;
}
