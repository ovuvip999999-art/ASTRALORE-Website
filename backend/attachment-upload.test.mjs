import test from "node:test";
import assert from "node:assert/strict";
import {
  ASTRA_ATTACHMENT_LIMITS,
  buildAttachmentObjectKey,
  expectedAttachmentPartBytes,
  getAttachmentLimit,
  getAttachmentPartCount,
  validateAttachmentUpload,
  validateUploadedParts
} from "./attachment-upload.mjs";

const user = "11111111-1111-4111-8111-111111111111";
const conversation = "22222222-2222-4222-8222-222222222222";
const attachment = "33333333-3333-4333-8333-333333333333";

test("free and premium attachment limits are enforced server-side", () => {
  assert.equal(getAttachmentLimit("free"), 70_000_000);
  assert.equal(getAttachmentLimit("premium"), 500_000_000);
  assert.equal(validateAttachmentUpload({ name: "a.pdf", mimeType: "application/pdf", sizeBytes: 70_000_000 }).ok, true);
  assert.equal(validateAttachmentUpload({ name: "a.pdf", mimeType: "application/pdf", sizeBytes: 70_000_001 }).ok, false);
  assert.equal(validateAttachmentUpload({ name: "a.pdf", mimeType: "application/pdf", sizeBytes: 500_000_000 }, "premium").ok, true);
  assert.equal(validateAttachmentUpload({ name: "a.pdf", mimeType: "application/pdf", sizeBytes: 500_000_001 }, "premium").ok, false);
});

test("unsupported types and unsafe names are rejected", () => {
  assert.equal(validateAttachmentUpload({ name: "../a.pdf", mimeType: "application/pdf", sizeBytes: 100 }).ok, false);
  assert.equal(validateAttachmentUpload({ name: "a.exe", mimeType: "application/x-msdownload", sizeBytes: 100 }).ok, false);
  assert.equal(validateAttachmentUpload({ name: "a.pdf", mimeType: "application/pdf", sizeBytes: 0 }).ok, false);
});

test("multipart sizes obey the 5 MiB minimum and 10 MiB chunk target", () => {
  assert.equal(getAttachmentPartCount(70_000_000), 7);
  assert.equal(getAttachmentPartCount(500_000_000), 48);
  assert.equal(expectedAttachmentPartBytes(500_000_000, 1), ASTRA_ATTACHMENT_LIMITS.chunkBytes);
  assert.equal(expectedAttachmentPartBytes(500_000_000, 48), 500_000_000 - 47 * ASTRA_ATTACHMENT_LIMITS.chunkBytes);
  assert.equal(expectedAttachmentPartBytes(500_000_000, 49), 0);
});

test("multipart completion requires every unique part and an ETag", () => {
  assert.equal(validateUploadedParts([{ partNumber: 1, etag: "a" }, { partNumber: 2, etag: "b" }], 2), true);
  assert.equal(validateUploadedParts([{ partNumber: 1, etag: "a" }, { partNumber: 1, etag: "b" }], 2), false);
  assert.equal(validateUploadedParts([{ partNumber: 1, etag: "a" }], 2), false);
  assert.equal(validateUploadedParts([{ partNumber: 1, etag: "" }], 1), false);
});

test("object keys are namespaced by validated account and conversation IDs", () => {
  assert.equal(buildAttachmentObjectKey(user, conversation, attachment), user + "/" + conversation + "/" + attachment);
  assert.throws(() => buildAttachmentObjectKey("../user", conversation, attachment), /identifiers/);
});
