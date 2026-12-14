import { createStorageEngine } from "./core.mjs";
import { createSupabaseStorageAdapters } from "./supabase-adapters.mjs";
import { createTigrisObjectAdapter } from "./tigris-adapters.mjs";
import { createMultiNodeObjectAdapter } from "./multi-node-adapters.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHUNK_BYTES = 5 * 1024 * 1024;
const FREE_FILE_LIMIT = 70_000_000;
const PREMIUM_FILE_LIMIT = 500_000_000;
const FREE_ACCOUNT_QUOTA = 1_000_000_000;
const PREMIUM_ACCOUNT_QUOTA = 10_000_000_000;
const SHARED_CAPACITY = 800_000_000;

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
        throw Object.assign(new Error("Storage request is too large."), { status: 413 });
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output;
}
async function accountStorageLimits({ env, authorization, userId, fetchImpl }) {
  const base = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  if (!base || !env.SUPABASE_ANON_KEY) throw Object.assign(new Error("ASTRA Supabase Storage is not configured."), { status: 503 });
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
function createEngine({ env, authorization, userId, fetchImpl }) {
  const supabase = createSupabaseStorageAdapters({ env, authorization, ownerId: userId, fetchImpl });
  let adapters = supabase;
  if (env.ASTRA_STORAGE_PROVIDER === "tigris-dual") {
    const tigris = createTigrisObjectAdapter({ env, fetchImpl });
    const objects = createMultiNodeObjectAdapter({
      nodes: [
        { id: "supabase-primary", objects: supabase.objects },
        { id: "tigris-secondary", objects: tigris }
      ]
    });
    adapters = { metadata: supabase.metadata, objects };
  }
  return {
    engine: createStorageEngine({
      ...adapters,
      chunkBytes: CHUNK_BYTES,
      maxFileBytes: PREMIUM_FILE_LIMIT,
      maxReservedBytes: SHARED_CAPACITY
    }),
    metadata: adapters.metadata
  };
}
function errorResponse(error, origin) {
  const status = error?.status || (error?.code === "ACCOUNT_STORAGE_QUOTA" ? 413 :
    error?.code === "SHARED_STORAGE_CAPACITY" ? 507 :
    /not found|not active|completed file/i.test(error?.message || "") ? 404 :
    /quota|file size|configured limit|chunk size|invalid/i.test(error?.message || "") ? 413 : 502);
  return reply({
    error: status === 502 ? "ASTRA Cloud storage is temporarily unavailable." : String(error?.message || "Storage request failed.")
  }, status, origin);
}

export async function handleSupabaseStorageRequest({ request, env, user, origin, authorization, fetchImpl = fetch }) {
  if (!user || !UUID.test(user.id || "") || typeof authorization !== "string" || !authorization.startsWith("Bearer ")) {
    return reply({ error: "Sign in to your ASTRA account." }, 401, origin);
  }
  let limits;
  let storage;
  try {
    limits = await accountStorageLimits({ env, authorization, userId: user.id, fetchImpl });
    storage = createEngine({ env, authorization, userId: user.id, fetchImpl });
  } catch (error) {
    return errorResponse(error, origin);
  }
  const { engine, metadata } = storage;
  const url = new URL(request.url);

  try {
    if (url.pathname === "/storage/usage") {
      if (request.method !== "GET") return reply({ error: "Method not allowed." }, 405, origin);
      return reply({ ...(await engine.getUsage(user.id, limits.accountLimitBytes)), plan: limits.plan }, 200, origin);
    }
    if (url.pathname === "/storage/files") {
      if (request.method !== "GET") return reply({ error: "Method not allowed." }, 405, origin);
      return reply({ files: await engine.listFiles(user.id), plan: limits.plan }, 200, origin);
    }

    const match = url.pathname.match(/^\/storage\/uploads\/([0-9a-f-]{36})(?:\/(chunks\/(\d+)|resume|complete))?$/i);
    if (!match || !UUID.test(match[1])) return reply({ error: "Invalid storage route." }, 404, origin);
    const uploadId = match[1];
    const action = match[2] || "";

    if (request.method === "POST" && !action) {
      const raw = await readBounded(request, 16 * 1024);
      let input;
      try { input = JSON.parse(new TextDecoder().decode(raw)); }
      catch { return reply({ error: "Invalid storage upload request." }, 400, origin); }
      if (!input || typeof input.fileName !== "string" || !Number.isSafeInteger(input.sizeBytes) || typeof input.mimeType !== "string") {
        return reply({ error: "Invalid storage upload metadata." }, 400, origin);
      }
      if (input.sizeBytes < 1 || input.sizeBytes > limits.fileLimitBytes) {
        return reply({ error: "This file exceeds your plan's " + Math.floor(limits.fileLimitBytes / 1_000_000) + " MB per-file limit." }, 413, origin);
      }
      return reply(await engine.createUpload({
        ownerId: user.id, uploadId, fileName: input.fileName, sizeBytes: input.sizeBytes,
        mimeType: input.mimeType, accountLimitBytes: limits.accountLimitBytes
      }), 201, origin);
    }
    if (request.method === "PUT" && action.startsWith("chunks/")) {
      const bytes = await readBounded(request, CHUNK_BYTES);
      if (!bytes.byteLength) return reply({ error: "The upload chunk is empty." }, 400, origin);
      return reply(await engine.writeChunk({ ownerId: user.id, uploadId, index: Number(match[3]), bytes }), 200, origin);
    }
    if (request.method === "GET" && action === "resume") {
      return reply(await engine.resumeUpload({ ownerId: user.id, uploadId }), 200, origin);
    }
    if (request.method === "POST" && action === "complete") {
      const extra = await readBounded(request, 1024);
      if (extra.byteLength) return reply({ error: "Completion request must be empty." }, 400, origin);
      return reply(await engine.completeUpload({ ownerId: user.id, uploadId }), 200, origin);
    }
    if (request.method === "GET" && !action) {
      const record = await metadata.get(user.id, uploadId);
      if (!record || record.status !== "complete") return reply({ error: "Completed file not found." }, 404, origin);
      const iterator = engine.readChunks({ ownerId: user.id, uploadId })[Symbol.asyncIterator]();
      const body = new ReadableStream({
        async pull(controller) {
          try {
            const next = await iterator.next();
            if (next.done) controller.close();
            else controller.enqueue(next.value);
          } catch (error) { controller.error(error); }
        },
        async cancel() { await iterator.return?.(); }
      });
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": record.mimeType || "application/octet-stream",
          "Content-Length": String(record.sizeBytes),
          "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(record.fileName),
          "Cache-Control": "private, no-store",
          "Access-Control-Allow-Origin": origin,
          "Vary": "Origin"
        }
      });
    }
    if (request.method === "DELETE" && !action) {
      return reply({ deleted: await engine.deleteFile({ ownerId: user.id, uploadId }) }, 200, origin);
    }
    return reply({ error: "Method not allowed." }, 405, origin);
  } catch (error) {
    return errorResponse(error, origin);
  }
}
