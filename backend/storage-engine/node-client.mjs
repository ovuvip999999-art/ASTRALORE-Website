const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
async function hmac(secret, value) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
}
async function sha256(body) {
  return hex(await crypto.subtle.digest("SHA-256", body));
}
export async function createStorageNodeClient({ baseUrl, secret, ownerId, fetchImpl = fetch }) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base) || typeof secret !== "string" || new TextEncoder().encode(secret).length < 32 || !ownerId) throw new TypeError("Invalid ASTRA Storage Node client configuration.");
  async function request(method, pathname, body = new Uint8Array(), headers = {}) {
    const timestamp = String(Date.now());
    const nonce = crypto.randomUUID();
    const digest = await sha256(body);
    const canonical = [method.toUpperCase(), pathname, ownerId, timestamp, nonce, digest].join("\n");
    const signature = await hmac(secret, canonical);
    const response = await fetchImpl(base + pathname, {
      method, headers: {
        "x-astra-owner": ownerId, "x-astra-timestamp": timestamp,
        "x-astra-nonce": nonce, "x-astra-signature": signature, ...headers
      }, body: method === "GET" || method === "DELETE" ? undefined : body
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw Object.assign(new Error(payload.error || "ASTRA Storage Node request failed (" + response.status + ")."), { status: response.status });
    }
    return response;
  }
  return Object.freeze({
    async health() {
      return (await request("GET", "/health")).json();
    },
    async usage(accountLimitBytes) {
      const query = new URLSearchParams({ accountLimitBytes: String(accountLimitBytes) });
      return (await request("GET", "/v1/usage?" + query)).json();
    },
    async files() {
      return (await request("GET", "/v1/files")).json();
    },
    async createUpload({ uploadId, fileName, sizeBytes, mimeType, accountLimitBytes }) {
      const body = encoder.encode(JSON.stringify({ fileName, sizeBytes, mimeType, accountLimitBytes }));
      return (await request("POST", "/v1/uploads/" + uploadId, body, { "content-type": "application/json" })).json();
    },
    async writeChunk({ uploadId, index, bytes }) {
      return (await request("PUT", "/v1/uploads/" + uploadId + "/chunks/" + index, bytes, { "content-type": "application/octet-stream" })).json();
    },
    async resumeUpload(uploadId) {
      return (await request("GET", "/v1/uploads/" + uploadId + "/resume")).json();
    },
    async completeUpload(uploadId) {
      return (await request("POST", "/v1/uploads/" + uploadId + "/complete", new Uint8Array(), { "content-type": "application/json" })).json();
    },
    async download(uploadId) {
      return request("GET", "/v1/uploads/" + uploadId);
    },
    async deleteFile(uploadId) {
      return (await request("DELETE", "/v1/uploads/" + uploadId)).json();
    }
  });
}
