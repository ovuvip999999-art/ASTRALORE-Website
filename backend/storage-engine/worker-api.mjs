import { createStorageNodeClient } from "./node-client.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_CHUNK_BYTES = 5 * 1024 * 1024;
const FREE_FILE_LIMIT = 70_000_000;
const PREMIUM_FILE_LIMIT = 500_000_000;
const FREE_ACCOUNT_QUOTA = 1_000_000_000;
const PREMIUM_ACCOUNT_QUOTA = 10_000_000_000;

function reply(value, status, origin, extra = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin",
      ...extra
    }
  });
}
async function readBounded(request, limit) {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw Object.assign(new Error("Chunk exceeds the 5 MiB storage-node limit."), { status: 413 });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output;
}
async function accountStorageLimits({ env, authorization, userId, fetchImpl }) {
  const base = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  if (!base || !env.SUPABASE_ANON_KEY) throw Object.assign(new Error("ASTRA account plan verification is not configured."), { status: 503 });
  const query = new URLSearchParams({ select: "plan", user_id: "eq." + userId, limit: "1" });
  const response = await fetchImpl(base + "/rest/v1/astra_user_plans?" + query, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: authorization, Accept: "application/json" }
  });
  if (!response.ok) throw Object.assign(new Error("ASTRA could not verify this account's storage plan."), { status: 503 });
  const rows = await response.json();
  if (!Array.isArray(rows)) throw Object.assign(new Error("ASTRA account plan response is invalid."), { status: 503 });
  const premium = rows[0]?.plan === "premium";
  return {
    fileLimitBytes: premium ? PREMIUM_FILE_LIMIT : FREE_FILE_LIMIT,
    accountLimitBytes: premium ? PREMIUM_ACCOUNT_QUOTA : FREE_ACCOUNT_QUOTA,
    plan: premium ? "premium" : "free"
  };
}

export async function handleStorageNodeRequest({ request, env, user, origin, authorization, fetchImpl = fetch }) {
  let nodeUrl;
  try { nodeUrl = new URL(String(env.ASTRA_STORAGE_NODE_URL || "")); } catch {}
  if (!nodeUrl || nodeUrl.protocol !== "https:" || !env.ASTRA_STORAGE_NODE_SECRET ||
      new TextEncoder().encode(String(env.ASTRA_STORAGE_NODE_SECRET)).length < 32) {
    return reply({ error: "ASTRA's independent storage node is not connected yet." }, 503, origin);
  }
  if (!user || !UUID.test(user.id || "") || typeof authorization !== "string" || !authorization.startsWith("Bearer ")) {
    return reply({ error: "Sign in to your ASTRA account." }, 401, origin);
  }
  const url = new URL(request.url);
  if (url.pathname === "/storage/usage") {
    if (request.method !== "GET") return reply({ error: "Method not allowed." }, 405, origin);
    try {
      const limits = await accountStorageLimits({ env, authorization, userId: user.id, fetchImpl });
      const client = await createStorageNodeClient({
        baseUrl: env.ASTRA_STORAGE_NODE_URL,
        secret: env.ASTRA_STORAGE_NODE_SECRET,
        ownerId: user.id,
        fetchImpl
      });
      return reply({ ...(await client.usage(limits.accountLimitBytes)), plan: limits.plan }, 200, origin);
    } catch (error) {
      const status = error?.status || 502;
      return reply({ error: status === 502 ? "ASTRA storage usage is temporarily unavailable." : error.message }, status, origin);
    }
  }
  if (url.pathname === "/storage/files") {
    if (request.method !== "GET") return reply({ error: "Method not allowed." }, 405, origin);
    try {
      const limits = await accountStorageLimits({ env, authorization, userId: user.id, fetchImpl });
      const client = await createStorageNodeClient({
        baseUrl: env.ASTRA_STORAGE_NODE_URL,
        secret: env.ASTRA_STORAGE_NODE_SECRET,
        ownerId: user.id,
        fetchImpl
      });
      return reply({ ...(await client.files()), plan: limits.plan }, 200, origin);
    } catch (error) {
      const status = error?.status || 502;
      return reply({ error: status === 502 ? "ASTRA file list is temporarily unavailable." : error.message }, status, origin);
    }
  }
  const match = url.pathname.match(/^\/storage\/uploads\/([0-9a-f-]{36})(?:\/(chunks\/(\d+)|resume|complete))?$/i);
  if (!match || !UUID.test(match[1])) return reply({ error: "Invalid storage route." }, 404, origin);
  const uploadId = match[1];
  const action = match[2] || "";
  let client;
  try {
    client = await createStorageNodeClient({
      baseUrl: env.ASTRA_STORAGE_NODE_URL,
      secret: env.ASTRA_STORAGE_NODE_SECRET,
      ownerId: user.id,
      fetchImpl
    });
  } catch {
    return reply({ error: "ASTRA's storage-node connection is not configured correctly." }, 503, origin);
  }
  try {
    if (request.method === "POST" && !action) {
      const raw = await readBounded(request, 16 * 1024);
      let input;
      try { input = JSON.parse(new TextDecoder().decode(raw)); }
      catch { return reply({ error: "Invalid storage upload request." }, 400, origin); }
      if (!input || typeof input.fileName !== "string" || !Number.isSafeInteger(input.sizeBytes) ||
          typeof input.mimeType !== "string") return reply({ error: "Invalid storage upload metadata." }, 400, origin);
      const limits = await accountStorageLimits({ env, authorization, userId: user.id, fetchImpl });
      if (input.sizeBytes < 1 || input.sizeBytes > limits.fileLimitBytes) {
        return reply({ error: "This file exceeds your plan's " + Math.floor(limits.fileLimitBytes / 1_000_000) + " MB per-file limit." }, 413, origin);
      }
      return reply(await client.createUpload({
        uploadId, fileName: input.fileName, sizeBytes: input.sizeBytes,
        mimeType: input.mimeType, accountLimitBytes: limits.accountLimitBytes
      }), 201, origin);
    }
    if (request.method === "PUT" && action.startsWith("chunks/")) {
      const bytes = await readBounded(request, MAX_CHUNK_BYTES);
      if (!bytes.byteLength) return reply({ error: "The upload chunk is empty." }, 400, origin);
      return reply(await client.writeChunk({ uploadId, index: Number(match[3]), bytes }), 200, origin);
    }
    if (request.method === "GET" && action === "resume") return reply(await client.resumeUpload(uploadId), 200, origin);
    if (request.method === "POST" && action === "complete") {
      const extra = await readBounded(request, 1024);
      if (extra.byteLength) return reply({ error: "Completion request must be empty." }, 400, origin);
      return reply(await client.completeUpload(uploadId), 200, origin);
    }
    if (request.method === "GET" && !action) {
      const response = await client.download(uploadId);
      return new Response(response.body, {
        status: 200,
        headers: {
          "Content-Type": response.headers.get("content-type") || "application/octet-stream",
          "Content-Length": response.headers.get("content-length") || "",
          "Content-Disposition": response.headers.get("content-disposition") || "attachment",
          "Cache-Control": "private, no-store",
          "Access-Control-Allow-Origin": origin,
          "Vary": "Origin"
        }
      });
    }
    if (request.method === "DELETE" && !action) return reply(await client.deleteFile(uploadId), 200, origin);
    return reply({ error: "Method not allowed." }, 405, origin);
  } catch (error) {
    const status = error?.status || (/not found/i.test(error?.message || "") ? 404 : 502);
    return reply({ error: status === 502 ? "ASTRA storage node is temporarily unavailable." : error.message }, status, origin);
  }
}
