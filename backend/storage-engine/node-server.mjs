import { createHash, createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { statfs } from "node:fs/promises";
import { Readable } from "node:stream";
import { createStorageEngine } from "./core.mjs";
import { createNativeStorageAdapters } from "./native-adapters.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BODY = 5 * 1024 * 1024;
const MAX_CLOCK_SKEW_MS = 60_000;

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
function signature(secret, method, pathname, owner, timestamp, nonce, body) {
  const canonical = [method.toUpperCase(), pathname, owner, timestamp, nonce, sha256(body)].join("\n");
  return createHmac("sha256", secret).update(canonical).digest("hex");
}
function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""), "hex");
  const right = Buffer.from(String(b || ""), "hex");
  return left.length === 32 && right.length === 32 && timingSafeEqual(left, right);
}
async function readBody(req, limit = MAX_BODY) {
  const length = Number(req.headers["content-length"] || 0);
  if (length > limit) throw Object.assign(new Error("Request body too large."), { status: 413 });
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw Object.assign(new Error("Request body too large."), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}
function send(res, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": body.length, "cache-control": "no-store" });
  res.end(body);
}

export async function createAstraStorageNode({
  dataDir,
  secret,
  host = "127.0.0.1",
  port = 8788,
  maxFileBytes = 500_000_000,
  maxReservedBytes = 800_000_000,
  clock = () => Date.now()
} = {}) {
  if (typeof secret !== "string" || Buffer.byteLength(secret) < 32) throw new TypeError("ASTRA_STORAGE_NODE_SECRET must contain at least 32 bytes.");
  const adapters = await createNativeStorageAdapters({ dataDir, maxReservedBytes });
  const engine = createStorageEngine({ ...adapters, maxFileBytes, maxReservedBytes });
  const nonces = new Map();
  const server = createServer(async (req, res) => {
    // Minimal unauthenticated liveness probe is available only when explicitly
    // bound to a loopback address. It intentionally exposes no disk or account data.
    if (req.method === "GET" && req.url === "/healthz") {
      if (host !== "127.0.0.1" && host !== "::1") return send(res, 404, { error: "Not found." });
      return send(res, 200, {
        service: "astra-storage-node",
        status: "ok",
        uptimeSeconds: Math.floor(process.uptime())
      });
    }
    try {
      const body = await readBody(req);
      const owner = String(req.headers["x-astra-owner"] || "");
      const timestamp = String(req.headers["x-astra-timestamp"] || "");
      const nonce = String(req.headers["x-astra-nonce"] || "");
      const supplied = String(req.headers["x-astra-signature"] || "");
      if (!UUID.test(owner) || !/^\d{13}$/.test(timestamp) || !/^[a-f0-9-]{36}$/i.test(nonce)) return send(res, 401, { error: "Unauthorized." });
      const ts = Number(timestamp);
      if (!Number.isSafeInteger(ts) || Math.abs(clock() - ts) > MAX_CLOCK_SKEW_MS) return send(res, 401, { error: "Request expired." });
      const expected = signature(secret, req.method, req.url, owner, timestamp, nonce, body);
      if (!safeEqual(supplied, expected)) return send(res, 401, { error: "Unauthorized." });
      const now = clock();
      for (const [key, expiry] of nonces) if (expiry < now) nonces.delete(key);
      const nonceKey = owner + ":" + nonce;
      if (nonces.has(nonceKey)) return send(res, 409, { error: "Request already used." });
      if (nonces.size >= 50_000) return send(res, 503, { error: "Storage node is busy; retry shortly." });
      nonces.set(nonceKey, now + MAX_CLOCK_SKEW_MS * 2);

      if (req.method === "GET" && req.url === "/health") {
        const disk = await statfs(dataDir);
        const blockSize = Number(disk.bsize);
        return send(res, 200, {
          service: "astra-storage-node",
          status: "ok",
          uptimeSeconds: Math.floor(process.uptime()),
          capacity: { maxReservedBytes },
          disk: {
            totalBytes: Number(disk.blocks) * blockSize,
            freeBytes: Number(disk.bfree) * blockSize,
            availableBytes: Number(disk.bavail) * blockSize
          }
        });
      }
      const route = new URL(req.url, "http://storage-node.invalid");
      if (req.method === "GET" && route.pathname === "/v1/usage") {
        const accountLimitBytes = Number(route.searchParams.get("accountLimitBytes"));
        return send(res, 200, await engine.getUsage(owner, accountLimitBytes));
      }
      if (req.method === "GET" && route.pathname === "/v1/files") {
        return send(res, 200, { files: await engine.listFiles(owner) });
      }
      const parts = route.pathname.split("/").filter(Boolean);
      if (parts[0] !== "v1" || parts[1] !== "uploads" || !UUID.test(parts[2] || "")) return send(res, 404, { error: "Not found." });
      const uploadId = parts[2];
      if (parts.length === 3 && req.method === "POST") {
        const input = JSON.parse(body.toString("utf8"));
        const result = await engine.createUpload({ ownerId: owner, uploadId, fileName: input.fileName, sizeBytes: input.sizeBytes, mimeType: input.mimeType, accountLimitBytes: input.accountLimitBytes });
        return send(res, 201, result);
      }
      if (parts.length === 5 && parts[3] === "chunks" && req.method === "PUT") {
        const index = Number(parts[4]);
        const result = await engine.writeChunk({ ownerId: owner, uploadId, index, bytes: new Uint8Array(body) });
        return send(res, 200, result);
      }
      if (parts.length === 4 && parts[3] === "resume" && req.method === "GET") return send(res, 200, await engine.resumeUpload({ ownerId: owner, uploadId }));
      if (parts.length === 4 && parts[3] === "complete" && req.method === "POST") return send(res, 200, await engine.completeUpload({ ownerId: owner, uploadId }));
      if (parts.length === 3 && req.method === "GET") {
        const record = await adapters.metadata.get(owner, uploadId);
        if (!record || record.status !== "complete") return send(res, 404, { error: "File not found." });
        res.writeHead(200, { "content-type": record.mimeType, "content-length": record.sizeBytes, "content-disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(record.fileName), "cache-control": "private, no-store" });
        for await (const chunk of engine.readChunks({ ownerId: owner, uploadId })) if (!res.write(chunk)) await new Promise(resolve => res.once("drain", resolve));
        return res.end();
      }
      if (parts.length === 3 && req.method === "DELETE") {
        const record = await adapters.metadata.get(owner, uploadId);
        if (!record) return send(res, 404, { error: "File not found." });
        if (record.status === "complete") await engine.deleteFile({ ownerId: owner, uploadId });
        else await engine.abortUpload({ ownerId: owner, uploadId });
        return send(res, 200, { uploadId, deleted: true });
      }
      return send(res, 404, { error: "Not found." });
    } catch (error) {
      if (res.headersSent) { res.destroy(error); return; }
      const status = error.status || (/not found/i.test(error.message) ? 404 : /capacity is full/i.test(error.message) ? 507 : /quota is full/i.test(error.message) || /limit|size/i.test(error.message) ? 413 : 400);
      return send(res, status, { error: status >= 500 ? "Storage node error." : error.message });
    }
  });
  return {
    server, engine, adapters,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => { server.off("error", reject); resolve(); });
      });
      return server.address();
    },
    async close() {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      await adapters.close();
    },
    async sweepStaleUploads(options) { return engine.sweepStaleUploads(options); }
  };
}

export function signStorageNodeRequest({ secret, method, pathname, ownerId, body = Buffer.alloc(0), timestamp = Date.now(), nonce = randomUUID() }) {
  const stamp = String(timestamp);
  return {
    "x-astra-owner": ownerId,
    "x-astra-timestamp": stamp,
    "x-astra-nonce": nonce,
    "x-astra-signature": signature(secret, method, pathname, ownerId, stamp, nonce, body)
  };
}
