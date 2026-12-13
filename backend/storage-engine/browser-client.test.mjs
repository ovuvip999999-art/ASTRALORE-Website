import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { File } from "node:buffer";
import { webcrypto } from "node:crypto";
import vm from "node:vm";

const source = await readFile(new URL("../../astra-storage-client.js", import.meta.url), "utf8");
const uploadId = "22222222-2222-4222-8222-222222222222";

function loadClient(fetchImpl) {
  const window = {};
  vm.runInNewContext(source, {
    window,
    fetch: fetchImpl,
    crypto: webcrypto,
    URL,
    Response,
    Blob,
    Uint8Array,
    TextDecoder
  });
  return window.ASTRAStorage;
}

test("browser client resumes missing chunks and reports upload progress", async () => {
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ path: url.pathname, method: init.method || "GET", size: init.body?.size || init.body?.byteLength || 0 });
    if (url.pathname.endsWith("/resume")) return Response.json({ missingChunks: [0, 1] });
    if (url.pathname.endsWith("/complete")) return Response.json({ manifestSha256: "a".repeat(64) });
    if ((init.method || "GET") === "DELETE") return Response.json({ deleted: true });
    return new Response(null, { status: 200 });
  };
  const storage = loadClient(fetchImpl);
  const file = new File([new Uint8Array(5 * 1024 * 1024 + 3)], "large.bin", { type: "application/octet-stream" });
  const progress = [];
  const result = await storage.upload(file, {
    apiUrl: "https://worker.test",
    accessToken: "test-token",
    uploadId,
    onProgress: value => progress.push(value.percent)
  });

  assert.equal(result.uploadId, uploadId);
  assert.equal(result.stored, true);
  assert.deepEqual(progress, [0, 50, 100]);
  assert.deepEqual(calls.filter(call => call.method === "PUT").map(call => call.size), [5 * 1024 * 1024, 3]);
});

test("browser client preserves the upload ID when a chunk request fails", async () => {
  const fetchImpl = async input => {
    const url = new URL(input);
    if (url.pathname.endsWith("/resume")) return Response.json({ missingChunks: [0] });
    if (url.pathname.endsWith("/chunks/0")) return Response.json({ error: "offline" }, { status: 503 });
    return new Response(null, { status: 201 });
  };
  const storage = loadClient(fetchImpl);
  const file = new File([new Uint8Array([1, 2, 3])], "retry.bin", { type: "application/octet-stream" });
  await assert.rejects(
    storage.upload(file, { apiUrl: "https://worker.test", accessToken: "test-token", uploadId }),
    error => error.uploadId === uploadId && /offline/.test(error.message)
  );
});

test("browser client exposes authenticated deletion for abandoned uploads", async () => {
  let request;
  const storage = loadClient(async (input, init) => {
    request = { path: new URL(input).pathname, method: init.method };
    return Response.json({ uploadId, deleted: true });
  });
  const result = await storage.remove(uploadId, { apiUrl: "https://worker.test", accessToken: "test-token" });
  assert.equal(result.deleted, true);
  assert.deepEqual(request, { path: "/storage/uploads/" + uploadId, method: "DELETE" });
});

test("browser client fetches authenticated account storage usage", async () => {
  let observed;
  const usage = {
    account: { fileCount: 2, pendingUploadCount: 1, usedBytes: 1200, reservedBytes: 300, totalAccountedBytes: 1500 },
    quota: { limitBytes: 1_000_000_000, usedBytes: 1500, remainingBytes: 999_998_500, utilization: 0.0000015, alert: "healthy" },
    global: { state: "healthy", uploadAvailable: true }
  };
  const storage = loadClient(async (input, init = {}) => {
    const url = new URL(input);
    observed = { path: url.pathname, method: init.method || "GET", authorization: init.headers?.Authorization };
    return Response.json(usage);
  });
  const result = await storage.getUsage({ apiUrl: "https://worker.test", accessToken: "account-token" });
  assert.equal(observed.path, "/storage/usage");
  assert.equal(observed.method, "GET");
  assert.equal(observed.authorization, "Bearer account-token");
  assert.equal(result.account.totalAccountedBytes, 1500);
  assert.equal(result.quota.limitBytes, 1_000_000_000);
  assert.equal(result.global.state, "healthy");
});

test("browser client retrieves private stored-file metadata", async () => {
  let observed;
  const storage = loadClient(async (input, init = {}) => {
    observed = { path: new URL(input).pathname, method: init.method || "GET", authorization: init.headers?.Authorization };
    return Response.json({ files: [{ uploadId, fileName: "private.txt", sizeBytes: 12, status: "complete" }] });
  });
  const result = await storage.listFiles({ apiUrl: "https://worker.test", accessToken: "account-token" });
  assert.equal(observed.path, "/storage/files");
  assert.equal(observed.method, "GET");
  assert.equal(observed.authorization, "Bearer account-token");
  assert.equal(result.files[0].fileName, "private.txt");
});
\ntest("browser client can safely retry finalization for a fully uploaded session", async () => {\n  let observed;\n  const storage = loadClient(async (input, init = {}) => {\n    observed = { path: new URL(input).pathname, method: init.method || "GET", authorization: init.headers?.Authorization };\n    return Response.json({ uploadId, status: "complete", manifestSha256: "b".repeat(64) });\n  });\n  const result = await storage.finalize(uploadId, { apiUrl: "https://worker.test", accessToken: "account-token" });\n  assert.equal(observed.path, "/storage/uploads/" + uploadId + "/complete");\n  assert.equal(observed.method, "POST");\n  assert.equal(observed.authorization, "Bearer account-token");\n  assert.equal(result.status, "complete");\n});\n