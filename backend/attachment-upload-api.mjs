import {
  ASTRA_ATTACHMENT_LIMITS,
  buildAttachmentObjectKey,
  expectedAttachmentPartBytes,
  getAttachmentLimit,
  validateAttachmentUpload,
  validateUploadedParts
} from "./attachment-upload.mjs";

const LEGACY_LIMIT_BYTES = 10 * 1024 * 1024;
const BUCKET = "astra-attachment-chunks";
const STORAGE_MARKER = "supabase-chunks-v1";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function response(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Vary": "Origin"
    }
  });
}

async function readSmallJson(request, maxBytes = 64 * 1024) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > maxBytes) throw new Error("Request body is too large.");
  const raw = await request.text();
  if (raw.length > maxBytes) throw new Error("Request body is too large.");
  return JSON.parse(raw);
}

function storageUrl(env, path = "") {
  const base = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  if (!base || !env.SUPABASE_ANON_KEY) throw new Error("Supabase Storage is not configured.");
  return base + "/storage/v1/object/" + BUCKET + (path ? "/" + path.split("/").map(encodeURIComponent).join("/") : "");
}

async function storageRequest(env, authorization, method, path, body, contentType) {
  const headers = { apikey: env.SUPABASE_ANON_KEY, Authorization: authorization };
  if (contentType) headers["Content-Type"] = contentType;
  if (method === "POST") headers["x-upsert"] = "true";
  const result = await fetch(storageUrl(env, path), { method, headers, body: body ?? undefined });
  if (!result.ok) throw new Error("Supabase Storage request failed (" + result.status + ").");
  return result;
}

async function removePrefix(env, authorization, prefix) {
  const paths = Array.from(
    { length: ASTRA_ATTACHMENT_LIMITS.maxParts },
    (_, index) => prefix + "/part-" + String(index + 1).padStart(3, "0")
  );
  const result = await fetch(storageUrl(env), {
    method: "DELETE",
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: authorization,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ prefixes: paths })
  });
  if (!result.ok && result.status !== 404) throw new Error("Supabase Storage cleanup failed (" + result.status + ").");
}

async function callRpc(env, authorization, name, args) {
  const baseUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  if (!baseUrl || !env.SUPABASE_ANON_KEY) throw new Error("Attachment quota storage is not configured.");
  const result = await fetch(baseUrl + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      Authorization: authorization,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(args)
  });
  if (!result.ok) throw new Error("Attachment authorization or quota check failed (" + result.status + ").");
  return result.json();
}

async function getPlan(env, authorization, userId) {
  const baseUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const query = new URLSearchParams({ select: "plan", user_id: "eq." + userId, limit: "1" });
  const result = await fetch(baseUrl + "/rest/v1/astra_user_plans?" + query, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: authorization }
  });
  if (!result.ok) throw new Error("Your ASTRA plan could not be verified.");
  const rows = await result.json();
  return rows?.[0]?.plan === "premium" ? "premium" : "free";
}

function firstRow(value) {
  return Array.isArray(value) ? value[0] : value;
}

function partPath(prefix, partNumber) {
  return prefix + "/part-" + String(partNumber).padStart(3, "0");
}

async function getUpload(env, authorization, userId, attachmentId) {
  const result = firstRow(await callRpc(env, authorization, "astra_get_attachment_upload", {
    p_user_id: userId,
    p_attachment_id: attachmentId
  }));
  if (!result || (result.user_id && result.user_id !== userId)) return null;
  const expectedKey = result.conversation_id
    ? buildAttachmentObjectKey(userId, result.conversation_id, attachmentId)
    : "";
  if (!expectedKey || result.object_key !== expectedKey) return null;
  return result;
}

export async function handleAttachmentUploadRequest(request, env, origin, user) {
  const url = new URL(request.url);
  const authorization = request.headers.get("Authorization") || "";
  if (!user?.id || !authorization.startsWith("Bearer ")) {
    return response({ error: "Sign in to upload attachments." }, 401, origin);
  }

  const enabled = env.ASTRA_ATTACHMENT_STORAGE === STORAGE_MARKER;
  if (url.pathname === "/attachments/limits" && request.method === "GET") {
    try {
      if (enabled) {
        const stale = await callRpc(env, authorization, "astra_list_stale_attachment_uploads", { p_user_id: user.id });
        for (const item of (Array.isArray(stale) ? stale : [])) {
          if (typeof item.object_key !== "string" || !item.object_key.startsWith(user.id + "/")) throw new Error("Stale attachment ownership metadata is invalid.");
          await removePrefix(env, authorization, item.object_key);
        }
      }
      await callRpc(env, authorization, "astra_cleanup_stale_attachment_uploads", { p_user_id: user.id });
      const plan = await getPlan(env, authorization, user.id);
      return response({
        enabled,
        backend: enabled ? "supabase-chunks" : null,
        plan,
        maxBytes: enabled ? getAttachmentLimit(plan) : LEGACY_LIMIT_BYTES,
        chunkBytes: ASTRA_ATTACHMENT_LIMITS.chunkBytes
      }, 200, origin);
    } catch (error) {
      return response({ error: String(error?.message || "Plan verification failed.") }, 503, origin);
    }
  }

  const conversationDeleteMatch = url.pathname.match(new RegExp("^/attachments/conversation/([0-9a-f-]{36})$", "i"));
  if (conversationDeleteMatch && request.method === "DELETE") {
    const conversationId = conversationDeleteMatch[1];
    try {
      const records = await callRpc(env, authorization, "astra_list_conversation_attachments", {
        p_user_id: user.id,
        p_conversation_id: conversationId
      });
      const uploads = Array.isArray(records) ? records : [];
      if (!uploads.length) return response({ conversationId, deletedBytes: 0 }, 200, origin);
      if (!enabled) return response({ error: "Large-file storage is unavailable, so this conversation was not deleted." }, 503, origin);
      for (const record of uploads) {
        const expectedPrefix = user.id + "/" + conversationId + "/" + record.id;
        if (record.object_key !== expectedPrefix) throw new Error("Attachment ownership metadata is invalid.");
        await removePrefix(env, authorization, record.object_key);
      }
      const deletedBytes = firstRow(await callRpc(env, authorization, "astra_delete_conversation_attachments", {
        p_user_id: user.id,
        p_conversation_id: conversationId
      }));
      return response({ conversationId, deletedBytes: Number(deletedBytes || 0) }, 200, origin);
    } catch (error) {
      console.error("ASTRA conversation attachment cleanup failed", String(error?.message || error).slice(0, 140));
      return response({ error: "ASTRA could not safely remove this conversation's stored attachments. The conversation was not deleted." }, 503, origin);
    }
  }

  if (!enabled) {
    return response({ error: "Large-file storage is not enabled yet. Existing attachment limits remain active." }, 503, origin);
  }

  if (url.pathname === "/attachments/create" && request.method === "POST") {
    let input;
    try { input = await readSmallJson(request); }
    catch { return response({ error: "Invalid attachment upload request." }, 400, origin); }
    if (!UUID_PATTERN.test(String(input?.conversationId || ""))) {
      return response({ error: "Start a cloud conversation before uploading a file." }, 400, origin);
    }

    try {
      const plan = await getPlan(env, authorization, user.id);
      const checked = validateAttachmentUpload({
        name: input?.name,
        mimeType: input?.mimeType,
        sizeBytes: input?.sizeBytes
      }, plan);
      if (!checked.ok) return response({ error: checked.error }, 413, origin);

      const attachmentId = crypto.randomUUID();
      const expectedKey = buildAttachmentObjectKey(user.id, input.conversationId, attachmentId);
      const reserved = firstRow(await callRpc(env, authorization, "astra_reserve_attachment_upload", {
        p_user_id: user.id,
        p_conversation_id: input.conversationId,
        p_attachment_id: attachmentId,
        p_file_name: checked.name,
        p_mime_type: checked.mimeType,
        p_size_bytes: checked.sizeBytes
      }));
      if (!reserved?.allowed || reserved.object_key !== expectedKey) {
        return response({ error: reserved?.error || "The shared free storage safety limit has been reached." }, 429, origin);
      }

      const marked = await callRpc(env, authorization, "astra_set_attachment_upload_id", {
        p_user_id: user.id,
        p_attachment_id: attachmentId,
        p_upload_id: STORAGE_MARKER
      });
      if (firstRow(marked) !== true) throw new Error("Attachment upload metadata could not be initialized.");

      return response({
        attachmentId,
        objectKey: expectedKey,
        uploadId: STORAGE_MARKER,
        sizeBytes: checked.sizeBytes,
        chunkBytes: ASTRA_ATTACHMENT_LIMITS.chunkBytes,
        partCount: checked.partCount
      }, 201, origin);
    } catch (error) {
      console.error("ASTRA attachment reservation failed", String(error?.message || error).slice(0, 140));
      return response({ error: "ASTRA could not reserve secure storage for this attachment. Please retry." }, 503, origin);
    }
  }

  const statusMatch = url.pathname.match(new RegExp("^/attachments/([0-9a-f-]{36})$", "i"));
  if (statusMatch && request.method === "GET") {
    try {
      const record = await getUpload(env, authorization, user.id, statusMatch[1]);
      if (!record) return response({ error: "This attachment upload was not found." }, 404, origin);
      return response({
        attachmentId: statusMatch[1],
        objectKey: record.object_key,
        uploadId: record.upload_id,
        sizeBytes: Number(record.size_bytes),
        status: record.status,
        name: record.file_name,
        mimeType: record.mime_type
      }, 200, origin);
    } catch {
      return response({ error: "ASTRA could not verify this upload session." }, 503, origin);
    }
  }

  const partMatch = url.pathname.match(/^\/attachments\/([0-9a-f-]{36})\/parts\/([0-9]+)$/i);
  if (partMatch && request.method === "PUT") {
    const [, attachmentId, partText] = partMatch;
    const partNumber = Number(partText);
    try {
      const record = await getUpload(env, authorization, user.id, attachmentId);
      if (!record || record.status !== "uploading" || record.upload_id !== STORAGE_MARKER) {
        return response({ error: "This attachment upload is unavailable or already completed." }, 404, origin);
      }
      const expectedBytes = expectedAttachmentPartBytes(Number(record.size_bytes), partNumber);
      const declaredHeader = request.headers.get("Content-Length");
      const declaredBytes = declaredHeader === null ? expectedBytes : Number(declaredHeader);
      if (!expectedBytes || declaredBytes !== expectedBytes || declaredBytes > ASTRA_ATTACHMENT_LIMITS.chunkBytes) {
        return response({ error: "The uploaded chunk has an invalid size or part number." }, 400, origin);
      }
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength !== expectedBytes) {
        return response({ error: "The uploaded chunk was incomplete. Please retry this part." }, 400, origin);
      }
      await storageRequest(env, authorization, "POST", partPath(record.object_key, partNumber), bytes, "application/octet-stream");
      return response({ partNumber, etag: "supabase-part-" + partNumber + "-" + bytes.byteLength }, 200, origin);
    } catch (error) {
      console.error("ASTRA attachment part upload failed", String(error?.message || error).slice(0, 140));
      return response({ error: "This upload part failed. Please retry it." }, 503, origin);
    }
  }

  const attachmentMatch = url.pathname.match(/^\/attachments\/([0-9a-f-]{36})\/(complete|abort)$/i);
  if (attachmentMatch && attachmentMatch[2] === "complete" && request.method === "POST") {
    const attachmentId = attachmentMatch[1];
    let input;
    try { input = await readSmallJson(request); }
    catch { return response({ error: "Invalid upload completion request." }, 400, origin); }
    try {
      const record = await getUpload(env, authorization, user.id, attachmentId);
      if (!record) return response({ error: "This attachment upload does not belong to your account." }, 404, origin);
      if (record.status === "complete") {
        return response({ attachmentId, objectKey: record.object_key, status: "complete" }, 200, origin);
      }
      if (record.status !== "uploading" || record.upload_id !== STORAGE_MARKER) {
        return response({ error: "This attachment upload cannot be completed." }, 409, origin);
      }
      const expectedCount = Math.ceil(Number(record.size_bytes) / ASTRA_ATTACHMENT_LIMITS.chunkBytes);
      if (!validateUploadedParts(input?.parts, expectedCount)) {
        return response({ error: "Some upload parts are missing or invalid." }, 400, origin);
      }
      for (let partNumber = 1; partNumber <= expectedCount; partNumber++) {
        const part = await fetch(storageUrl(env, partPath(record.object_key, partNumber)), {
          method: "HEAD",
          headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: authorization }
        });
        if (!part.ok) return response({ error: "Upload verification failed for part " + partNumber + "." }, 400, origin);
      }
      const finalized = firstRow(await callRpc(env, authorization, "astra_complete_attachment_upload", {
        p_user_id: user.id,
        p_attachment_id: attachmentId
      }));
      if (finalized !== true) throw new Error("Attachment metadata could not be finalized.");
      return response({
        attachmentId,
        objectKey: record.object_key,
        sizeBytes: Number(record.size_bytes),
        status: "complete"
      }, 200, origin);
    } catch (error) {
      console.error("ASTRA attachment completion failed", String(error?.message || error).slice(0, 140));
      return response({ error: "ASTRA could not finish this upload. Your reserved space is retained so you can retry safely." }, 503, origin);
    }
  }

  if (attachmentMatch && attachmentMatch[2] === "abort" && request.method === "DELETE") {
    const attachmentId = attachmentMatch[1];
    try {
      const record = await getUpload(env, authorization, user.id, attachmentId);
      if (!record) return response({ error: "This attachment upload was not found." }, 404, origin);
      if (record.status === "complete") {
        return response({ error: "A completed attachment cannot be cancelled through the upload endpoint." }, 409, origin);
      }
      await removePrefix(env, authorization, record.object_key);
      await callRpc(env, authorization, "astra_cancel_attachment_upload", {
        p_user_id: user.id,
        p_attachment_id: attachmentId
      });
      return response({ attachmentId, status: "aborted" }, 200, origin);
    } catch (error) {
      console.error("ASTRA attachment abort failed", String(error?.message || error).slice(0, 140));
      return response({ error: "ASTRA could not safely cancel this upload. Reserved space has not been released." }, 503, origin);
    }
  }

  return response({ error: "Attachment upload route not found." }, 404, origin);
}
