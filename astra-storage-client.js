(function () {
  "use strict";
  const CHUNK_BYTES = 5 * 1024 * 1024;
  const MAX_FILE_BYTES = 500_000_000;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  async function request(apiUrl, token, path, options = {}) {
    const response = await fetch(new URL(path, apiUrl), {
      ...options,
      headers: { ...(options.headers || {}), Authorization: "Bearer " + token }
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "ASTRA storage request failed (" + response.status + ").");
    }
    return response;
  }
  async function upload(file, { apiUrl, accessToken, onProgress = () => {}, uploadId = crypto.randomUUID() }) {
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > MAX_FILE_BYTES) throw new Error("Choose a file between 1 byte and 500 MB.");
    if (!UUID.test(uploadId)) throw new Error("Invalid upload session.");
    const base = "/storage/uploads/" + uploadId;
    try {
      await request(apiUrl, accessToken, base, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: String(file.name || "attachment").slice(0, 240), sizeBytes: file.size, mimeType: file.type || "application/octet-stream" })
      });
      const resume = await request(apiUrl, accessToken, base + "/resume").then(r => r.json());
      const total = Math.ceil(file.size / CHUNK_BYTES);
      if (!Array.isArray(resume.missingChunks) || resume.missingChunks.some(i => !Number.isInteger(i) || i < 0 || i >= total)) throw new Error("ASTRA returned an invalid upload resume manifest.");
      let completed = total - resume.missingChunks.length;
      onProgress({ completed, total, percent: Math.floor(completed / total * 100) });
      for (const index of resume.missingChunks) {
        const start = index * CHUNK_BYTES;
        await request(apiUrl, accessToken, base + "/chunks/" + index, {
          method: "PUT", headers: { "Content-Type": "application/octet-stream" },
          body: file.slice(start, Math.min(file.size, start + CHUNK_BYTES))
        });
        completed++;
        onProgress({ completed, total, percent: Math.floor(completed / total * 100) });
      }
      const result = await request(apiUrl, accessToken, base + "/complete", { method: "POST" }).then(r => r.json());
      return { uploadId, fileName: String(file.name || "attachment"), sizeBytes: file.size, mimeType: file.type || "application/octet-stream", manifestSha256: result.manifestSha256 || null, stored: true };
    } catch (error) {
      try { error.uploadId = uploadId; } catch {}
      throw error;
    }
  }
  async function finalize(uploadId, { apiUrl, accessToken }) {\n    if (!UUID.test(String(uploadId || ""))) throw new Error("Invalid ASTRA upload reference.");\n    return request(apiUrl, accessToken, "/storage/uploads/" + uploadId + "/complete", { method: "POST" }).then(response => response.json());\n  }\n  async function getUsage({ apiUrl, accessToken }) {
    return request(apiUrl, accessToken, "/storage/usage").then(response => response.json());
  }
  async function listFiles({ apiUrl, accessToken }) {
    return request(apiUrl, accessToken, "/storage/files").then(response => response.json());
  }
  async function download(uploadId, { apiUrl, accessToken }) {
    if (!UUID.test(String(uploadId || ""))) throw new Error("Invalid ASTRA storage file reference.");
    const response = await request(apiUrl, accessToken, "/storage/uploads/" + uploadId);
    return response.blob();
  }
  async function remove(uploadId, { apiUrl, accessToken }) {
    if (!UUID.test(String(uploadId || ""))) throw new Error("Invalid ASTRA storage file reference.");
    return request(apiUrl, accessToken, "/storage/uploads/" + uploadId, { method: "DELETE" }).then(r => r.json());
  }
  window.ASTRAStorage = Object.freeze({ upload, finalize, getUsage, listFiles, download, remove, chunkBytes: CHUNK_BYTES, maxFileBytes: MAX_FILE_BYTES });
})();