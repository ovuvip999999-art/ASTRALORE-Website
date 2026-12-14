const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_CHUNK_BYTES = 5 * 1024 * 1024;
const MAX_CHUNKS = 96;
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function config(env) {
  const bucket = String(env?.ASTRA_TIGRIS_BUCKET || "");
  const accessKeyId = String(env?.ASTRA_TIGRIS_ACCESS_KEY_ID || "");
  const secretAccessKey = String(env?.ASTRA_TIGRIS_SECRET_ACCESS_KEY || "");
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !accessKeyId || !secretAccessKey) {
    throw Object.assign(new Error("ASTRA Tigris storage credentials are not configured."), { status: 503 });
  }
  return { bucket, accessKeyId, secretAccessKey };
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
}
async function sha256(bytes) {
  return hex(await crypto.subtle.digest("SHA-256", bytes));
}
async function hmac(key, value) {
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, new TextEncoder().encode(value)));
}
function encodePath(value) {
  return value.split("/").map(part => encodeURIComponent(part).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase())).join("/");
}
function validKey(key) {
  const parts = typeof key === "string" ? key.split("/") : [];
  return parts.length === 3 && UUID.test(parts[0]) && UUID.test(parts[1]) && /^\d{4}$/.test(parts[2]);
}
function validPrefix(prefix) {
  const parts = typeof prefix === "string" ? prefix.replace(/\/$/, "").split("/") : [];
  return parts.length === 2 && UUID.test(parts[0]) && UUID.test(parts[1]);
}

async function signedRequest({ cfg, method, key, bytes, fetchImpl }) {
  const host = cfg.bucket + ".t3.storage.dev";
  const path = "/" + encodePath(key);
  const url = "https://" + host + path;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const payloadHash = bytes ? await sha256(bytes) : EMPTY_SHA256;
  const canonicalHeaders = "host:" + host + "\n" +
    "x-amz-content-sha256:" + payloadHash + "\n" +
    "x-amz-date:" + amzDate + "\n";
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [method, path, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = date + "/auto/s3/aws4_request";
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256(new TextEncoder().encode(canonicalRequest))].join("\n");
  const encoder = new TextEncoder();
  const kDate = await hmac(encoder.encode("AWS4" + cfg.secretAccessKey), date);
  const kRegion = await hmac(kDate, "auto");
  const kService = await hmac(kRegion, "s3");
  const kSigning = await hmac(kService, "aws4_request");
  const signature = hex(await hmac(kSigning, stringToSign));
  const authorization = "AWS4-HMAC-SHA256 Credential=" + cfg.accessKeyId + "/" + scope +
    ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;
  const headers = {
    "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash,
    Authorization: authorization
  };
  if (bytes) headers["Content-Type"] = "application/octet-stream";
  return fetchImpl(url, { method, headers, ...(bytes ? { body: bytes } : {}) });
}

export function createTigrisObjectAdapter({ env, fetchImpl = fetch }) {
  const cfg = config(env);
  return Object.freeze({
    async put(key, bytes) {
      if (!validKey(key) || !(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > MAX_CHUNK_BYTES) {
        throw new TypeError("Invalid ASTRA Tigris storage chunk.");
      }
      const existing = await this.get(key);
      if (existing) {
        if (existing.byteLength === bytes.byteLength && existing.every((value, index) => value === bytes[index])) return true;
        throw new Error("ASTRA Tigris chunk already exists with different content.");
      }
      const response = await signedRequest({ cfg, method: "PUT", key, bytes, fetchImpl });
      if (!response.ok) throw Object.assign(new Error("ASTRA Tigris chunk write failed (" + response.status + ")."), { status: response.status });
      return true;
    },
    async get(key) {
      if (!validKey(key)) return null;
      const response = await signedRequest({ cfg, method: "GET", key, fetchImpl });
      if (response.status === 404) return null;
      if (!response.ok) throw Object.assign(new Error("ASTRA Tigris chunk read failed (" + response.status + ")."), { status: response.status });
      return new Uint8Array(await response.arrayBuffer());
    },
    async exists(key) {
      if (!validKey(key)) return false;
      const response = await signedRequest({ cfg, method: "HEAD", key, fetchImpl });
      if (response.status === 404) return false;
      if (!response.ok) throw Object.assign(new Error("ASTRA Tigris chunk check failed (" + response.status + ")."), { status: response.status });
      return true;
    },
    async deletePrefix(prefix) {
      if (!validPrefix(prefix)) throw new TypeError("Invalid ASTRA Tigris storage prefix.");
      const base = prefix.replace(/\/$/, "");
      for (let offset = 0; offset < MAX_CHUNKS; offset += 8) {
        const batch = Array.from({ length: Math.min(8, MAX_CHUNKS - offset) }, (_, index) =>
          signedRequest({ cfg, method: "DELETE", key: base + "/" + String(offset + index).padStart(4, "0"), fetchImpl }));
        const results = await Promise.all(batch);
        const failed = results.find(response => !response.ok && response.status !== 404);
        if (failed) throw Object.assign(new Error("ASTRA Tigris cleanup failed (" + failed.status + ")."), { status: failed.status });
      }
      return true;
    }
  });
}
