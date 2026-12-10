export const ASTRA_ATTACHMENT_LIMITS = Object.freeze({
  freeBytes: 70_000_000,
  premiumBytes: 500_000_000,
  chunkBytes: 10 * 1024 * 1024,
  globalStorageCeilingBytes: 8_000_000_000,
  maxParts: 50
});

export const ASTRA_ATTACHMENT_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/plain",
  "text/csv",
  "text/markdown",
  "application/octet-stream"
]);

export function getAttachmentLimit(plan) {
  return plan === "premium"
    ? ASTRA_ATTACHMENT_LIMITS.premiumBytes
    : ASTRA_ATTACHMENT_LIMITS.freeBytes;
}

export function getAttachmentPartCount(sizeBytes, chunkBytes = ASTRA_ATTACHMENT_LIMITS.chunkBytes) {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 ||
      !Number.isSafeInteger(chunkBytes) || chunkBytes < 5 * 1024 * 1024) {
    throw new TypeError("Invalid attachment or multipart chunk size.");
  }
  return Math.ceil(sizeBytes / chunkBytes);
}

export function validateAttachmentUpload(input, plan = "free") {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const mimeType = typeof input?.mimeType === "string" && input.mimeType.trim()
    ? input.mimeType.trim().toLowerCase()
    : "application/octet-stream";
  const sizeBytes = input?.sizeBytes;
  if (!name || name.length > 240 || name.includes("/") || name.includes("\\\\") || [...name].some(char => char.charCodeAt(0) < 32)) {
    return { ok: false, error: "Choose a valid file name." };
  }
  if (!ASTRA_ATTACHMENT_MIME_TYPES.has(mimeType)) {
    return { ok: false, error: "This file format is not supported for document analysis." };
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
    return { ok: false, error: "The file is empty or its size is invalid." };
  }
  const limitBytes = getAttachmentLimit(plan);
  if (sizeBytes > limitBytes) {
    return { ok: false, error: "This file exceeds your plan's " + Math.round(limitBytes / 1_000_000) + " MB per-file limit." };
  }
  const partCount = getAttachmentPartCount(sizeBytes);
  if (partCount > ASTRA_ATTACHMENT_LIMITS.maxParts) {
    return { ok: false, error: "This file requires too many upload parts." };
  }
  return { ok: true, name, mimeType, sizeBytes, limitBytes, partCount };
}

export function expectedAttachmentPartBytes(sizeBytes, partNumber, chunkBytes = ASTRA_ATTACHMENT_LIMITS.chunkBytes) {
  const count = getAttachmentPartCount(sizeBytes, chunkBytes);
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count) return 0;
  return partNumber === count
    ? sizeBytes - (count - 1) * chunkBytes
    : chunkBytes;
}

export function validateUploadedParts(parts, expectedCount) {
  if (!Array.isArray(parts) || parts.length !== expectedCount) return false;
  const seen = new Set();
  for (const part of parts) {
    if (!part || !Number.isInteger(part.partNumber) ||
        part.partNumber < 1 || part.partNumber > expectedCount ||
        typeof part.etag !== "string" || !part.etag.trim() || part.etag.length > 256 ||
        seen.has(part.partNumber)) return false;
    seen.add(part.partNumber);
  }
  return seen.size === expectedCount;
}

export function buildAttachmentObjectKey(userId, conversationId, attachmentId) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (![userId, conversationId, attachmentId].every(value => typeof value === "string" && uuid.test(value))) {
    throw new TypeError("Invalid attachment ownership identifiers.");
  }
  return userId + "/" + conversationId + "/" + attachmentId;
}
