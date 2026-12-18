import { createSupabaseStorageAdapters } from "./supabase-adapters.mjs";

const MAX_CHUNKS = 96;
function validPrefix(prefix) {
  const parts = typeof prefix === "string" ? prefix.split("/") : [];
  if (parts.at(-1) === "") parts.pop();
  return parts.length === 2 &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(parts[0]) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(parts[1]);
}

/**
 * R2 stores new chunks. Supabase remains the metadata/auth system and is used
 * as a read/delete fallback for files uploaded before the R2 cutover.
 */
export function createR2StorageAdapters({ env, authorization, ownerId, fetchImpl = fetch }) {
  const bucket = env?.ASTRA_STORAGE_R2;
  if (!bucket || typeof bucket.put !== "function" || typeof bucket.get !== "function" ||
      typeof bucket.head !== "function" || typeof bucket.delete !== "function") {
    throw new Error("ASTRA R2 storage binding is not configured.");
  }
  const legacy = createSupabaseStorageAdapters({ env, authorization, ownerId, fetchImpl });
  const objects = {
    async put(key, bytes) {
      if (typeof key !== "string" || !(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > 5 * 1024 * 1024) {
        throw new TypeError("Invalid ASTRA storage chunk.");
      }
      const existing = await bucket.head(key);
      if (existing) {
        const old = await bucket.get(key);
        const oldBytes = old ? new Uint8Array(await old.arrayBuffer()) : null;
        if (oldBytes && oldBytes.length === bytes.length && oldBytes.every((value, index) => value === bytes[index])) return true;
        throw new Error("ASTRA R2 chunk already exists with different content.");
      }
      await bucket.put(key, bytes, { httpMetadata: { contentType: "application/octet-stream" } });
      return true;
    },
    async get(key) {
      const object = await bucket.get(key);
      if (object) return new Uint8Array(await object.arrayBuffer());
      return legacy.objects.get(key);
    },
    async exists(key) {
      if (await bucket.head(key)) return true;
      return legacy.objects.exists(key);
    },
    async deletePrefix(prefix) {
      if (!validPrefix(prefix)) throw new TypeError("Invalid ASTRA storage prefix.");
      const base = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
      const keys = Array.from({ length: MAX_CHUNKS }, (_, index) => base + "/" + String(index).padStart(4, "0"));
      await bucket.delete(keys);
      await legacy.objects.deletePrefix(prefix);
      return true;
    }
  };
  return { metadata: legacy.metadata, objects };
}
