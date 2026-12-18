const BUCKET = "astra-storage-core";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function cfg(env) {
  const base = String(env?.SUPABASE_URL || "").replace(/\/+$/, "");
  if (!base || !env?.SUPABASE_ANON_KEY) throw new Error("ASTRA Supabase Storage is not configured.");
  return { base, key: env.SUPABASE_ANON_KEY };
}
function headers(env, authorization, extra = {}) {
  const c = cfg(env);
  if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")) throw new Error("User access token required.");
  return { apikey: c.key, Authorization: authorization, ...extra };
}
async function rpc(env, authorization, name, args, fetchImpl) {
  const c = cfg(env);
  const response = await fetchImpl(c.base + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: headers(env, authorization, { "Content-Type": "application/json", Accept: "application/json" }),
    body: JSON.stringify(args || {})
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw Object.assign(new Error("ASTRA storage metadata request failed (" + response.status + ")."), { status: response.status, detail: detail.slice(0, 240) });
  }
  return response.json();
}
function objectUrl(env, key) {
  const c = cfg(env);
  return c.base + "/storage/v1/object/" + BUCKET + "/" + key.split("/").map(encodeURIComponent).join("/");
}
function validKey(key) {
  const parts = typeof key === "string" ? key.split("/") : [];
  return parts.length === 3 && UUID.test(parts[0]) && UUID.test(parts[1]) && /^\d{4}$/.test(parts[2]);
}
function decode(row) {
  if (!row) return null;
  return {
    ownerId: row.owner_id, uploadId: row.upload_id, fileName: row.file_name,
    mimeType: row.mime_type, sizeBytes: Number(row.size_bytes),
    chunkBytes: Number(row.chunk_bytes), chunkCount: Number(row.chunk_count),
    chunkHashes: row.chunk_hashes || {}, status: row.status,
    manifestSha256: row.manifest_sha256 || null, createdAt: row.created_at,
    completedAt: row.completed_at || null
  };
}
export function createSupabaseStorageAdapters({ env, authorization, ownerId, fetchImpl = fetch }) {
  if (!UUID.test(String(ownerId || ""))) throw new TypeError("A valid ASTRA account ID is required.");
  const assertOwner = value => { if (value !== ownerId) throw new Error("Storage account mismatch."); };
  const metadata = {
    async reserve(record, ceiling, accountLimitBytes) {
      assertOwner(record.ownerId);
      const result = await rpc(env, authorization, "astra_storage_reserve_upload", {
        p_upload_id: record.uploadId, p_file_name: record.fileName, p_mime_type: record.mimeType,
        p_size_bytes: record.sizeBytes, p_chunk_bytes: record.chunkBytes,
        p_max_reserved_bytes: ceiling, p_account_limit_bytes: accountLimitBytes
      }, fetchImpl);
      if (result?.allowed) return decode(result.record);
      if (result?.error === "ACCOUNT_STORAGE_QUOTA") return "account-quota";
      return null;
    },
    async get(requestedOwner, uploadId) {
      assertOwner(requestedOwner);
      if (!UUID.test(uploadId)) return null;
      return decode(await rpc(env, authorization, "astra_storage_get_upload", { p_upload_id: uploadId }, fetchImpl));
    },
    async recordChunk(requestedOwner, uploadId, index, digest) {
      assertOwner(requestedOwner);
      if (!UUID.test(uploadId) || !Number.isInteger(index) || !/^[a-f0-9]{64}$/.test(digest)) return false;
      return rpc(env, authorization, "astra_storage_record_chunk", {
        p_upload_id: uploadId, p_chunk_index: index, p_sha256: digest
      }, fetchImpl);
    },
    async update(requestedOwner, uploadId, patch) {
      assertOwner(requestedOwner);
      if (patch.status !== "complete" || !/^[a-f0-9]{64}$/.test(patch.manifestSha256 || "")) throw new Error("Unsupported storage metadata update.");
      const ok = await rpc(env, authorization, "astra_storage_complete_upload", {
        p_upload_id: uploadId, p_manifest_sha256: patch.manifestSha256
      }, fetchImpl);
      if (ok !== true) throw new Error("ASTRA could not verify all stored chunks.");
      return this.get(requestedOwner, uploadId);
    },
    async release(requestedOwner, uploadId) {
      assertOwner(requestedOwner);
      if (!UUID.test(uploadId)) return false;
      return rpc(env, authorization, "astra_storage_release_upload", { p_upload_id: uploadId }, fetchImpl);
    },
    async getUsage(requestedOwner) {
      assertOwner(requestedOwner);
      return rpc(env, authorization, "astra_storage_get_usage", {}, fetchImpl);
    },
    async getCapacity() {
      return rpc(env, authorization, "astra_storage_get_capacity", {}, fetchImpl);
    },
    async listFiles(requestedOwner) {
      assertOwner(requestedOwner);
      const result = await rpc(env, authorization, "astra_storage_list_files", {}, fetchImpl);
      if (!Array.isArray(result)) throw new Error("ASTRA file listing response is invalid.");
      return result;
    }
  };
  const objects = {
    async put(key, bytes) {
      if (!validKey(key) || !(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > 5 * 1024 * 1024) throw new TypeError("Invalid ASTRA storage chunk.");
      const response = await fetchImpl(objectUrl(env, key), {
        method: "POST",
        headers: headers(env, authorization, { "Content-Type": "application/octet-stream", "x-upsert": "false" }),
        body: bytes
      });
      if (response.ok) return true;
      if (response.status === 409 || response.status === 400) {
        const old = await this.get(key);
        if (old && old.length === bytes.length && old.every((value, index) => value === bytes[index])) return true;
      }
      throw Object.assign(new Error("ASTRA storage chunk write failed (" + response.status + ")."), { status: response.status });
    },
    async get(key) {
      if (!validKey(key)) return null;
      const response = await fetchImpl(objectUrl(env, key), { headers: headers(env, authorization) });
      if (response.status === 404) return null;
      if (!response.ok) throw Object.assign(new Error("ASTRA storage chunk read failed (" + response.status + ")."), { status: response.status });
      return new Uint8Array(await response.arrayBuffer());
    },
    async exists(key) {
      if (!validKey(key)) return false;
      const response = await fetchImpl(objectUrl(env, key), { method: "HEAD", headers: headers(env, authorization) });
      if (response.status === 404) return false;
      if (!response.ok) throw Object.assign(new Error("ASTRA storage chunk check failed (" + response.status + ")."), { status: response.status });
      return true;
    },
    async deletePrefix(prefix) {
      const parts = typeof prefix === "string" ? prefix.split("/") : [];
      if (parts.at(-1) === "") parts.pop();
      if (parts.length !== 2 || !UUID.test(parts[0]) || !UUID.test(parts[1])) throw new TypeError("Invalid ASTRA storage prefix.");
      const paths = Array.from({ length: 96 }, (_, index) => parts[0] + "/" + parts[1] + "/" + String(index).padStart(4, "0"));
      const c = cfg(env);
      const response = await fetchImpl(c.base + "/storage/v1/object/" + BUCKET, {
        method: "DELETE",
        headers: headers(env, authorization, { "Content-Type": "application/json" }),
        body: JSON.stringify({ prefixes: paths })
      });
      if (!response.ok && response.status !== 404) throw Object.assign(new Error("ASTRA storage cleanup failed (" + response.status + ")."), { status: response.status });
      return true;
    }
  };
  return { metadata, objects };
}
