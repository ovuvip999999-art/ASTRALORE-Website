const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_CHUNK_BYTES = 5 * 1024 * 1024;

function parseObjectKey(key) {
  const parts = typeof key === "string" ? key.split("/") : [];
  if (parts.length !== 3 || !UUID.test(parts[0]) || !UUID.test(parts[1]) || !/^\d{4}$/.test(parts[2])) {
    throw new TypeError("Invalid ASTRA storage object key.");
  }
  return { ownerId: parts[0], uploadId: parts[1] };
}

function parsePrefix(prefix) {
  const normalized = typeof prefix === "string" ? prefix.replace(/\/$/, "") : "";
  const parts = normalized.split("/");
  if (parts.length !== 2 || !UUID.test(parts[0]) || !UUID.test(parts[1])) {
    throw new TypeError("Invalid ASTRA storage prefix.");
  }
  return parts;
}

function score(uploadId, nodeId) {
  let hash = 2166136261;
  const input = uploadId + ":" + nodeId;
  for (let index = 0; index < input.length; index++) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function validateNodes(nodes) {
  if (!Array.isArray(nodes) || nodes.length < 2) {
    throw new TypeError("At least two ASTRA storage nodes are required for two-copy replication.");
  }
  const seen = new Set();
  return nodes.map(node => {
    if (!node || typeof node.id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(node.id) ||
        !node.objects || !["put", "get", "exists", "deletePrefix"].every(method => typeof node.objects[method] === "function")) {
      throw new TypeError("Every ASTRA storage node needs an ID and a complete object adapter.");
    }
    if (seen.has(node.id)) throw new TypeError("ASTRA storage node IDs must be unique.");
    seen.add(node.id);
    return { id: node.id, objects: node.objects };
  }).sort((a, b) => a.id.localeCompare(b.id));
}

function sameBytes(left, right) {
  if (!(left instanceof Uint8Array) || !(right instanceof Uint8Array) || left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index++) if (left[index] !== right[index]) return false;
  return true;
}

/**
 * Two-copy object adapter. A successful put requires write + read-back
 * verification on both selected nodes. This adapter does not reserve durable
 * capacity or persist replica metadata; callers must provide those controls
 * before enabling it for production traffic.
 */
export function createMultiNodeObjectAdapter({ nodes, legacy }) {
  const configured = validateNodes(nodes);
  if (legacy && !["get", "exists", "deletePrefix"].every(method => typeof legacy[method] === "function")) {
    throw new TypeError("The legacy storage adapter is incomplete.");
  }

  function replicas(uploadId) {
    return [...configured]
      .sort((a, b) => score(uploadId, b.id) - score(uploadId, a.id))
      .slice(0, 2);
  }

  return Object.freeze({
    async put(key, bytes) {
      const { uploadId, ownerId } = parseObjectKey(key);
      if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > MAX_CHUNK_BYTES) {
        throw new TypeError("Invalid ASTRA storage chunk.");
      }
      const targets = replicas(uploadId);
      const writes = await Promise.allSettled(targets.map(node => node.objects.put(key, bytes)));
      let verified = writes.every(result => result.status === "fulfilled" && result.value !== false);
      if (verified) {
        const checks = await Promise.allSettled(targets.map(async node => {
          if (!await node.objects.exists(key)) return false;
          return sameBytes(await node.objects.get(key), bytes);
        }));
        verified = checks.every(result => result.status === "fulfilled" && result.value === true);
      }
      if (!verified) {
        // Best-effort rollback prevents an incomplete replica pair being
        // mistaken for a completed write. Metadata is not committed by caller.
        await Promise.allSettled(targets.map(node => node.objects.deletePrefix(ownerId + "/" + uploadId + "/")));
        throw new Error("ASTRA could not write and verify both storage replicas; the chunk was rejected.");
      }
      return true;
    },

    async get(key) {
      const { uploadId } = parseObjectKey(key);
      const preferred = replicas(uploadId);
      const ordered = [...preferred, ...configured.filter(node => !preferred.includes(node))];
      const errors = [];
      for (const node of ordered) {
        try {
          const value = await node.objects.get(key);
          if (value instanceof Uint8Array) return value;
        } catch (error) {
          errors.push(error);
        }
      }
      if (legacy) {
        try {
          const value = await legacy.get(key);
          if (value) return value;
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, "ASTRA could not read a storage replica.");
      return null;
    },

    async exists(key) {
      const { uploadId } = parseObjectKey(key);
      const targets = replicas(uploadId);
      const results = await Promise.all(targets.map(node => node.objects.exists(key)));
      if (results.every(Boolean)) return true;
      if (legacy && await legacy.exists(key)) return true;
      return false;
    },

    async deletePrefix(prefix) {
      parsePrefix(prefix);
      const results = await Promise.allSettled([
        ...configured.map(node => node.objects.deletePrefix(prefix)),
        ...(legacy ? [legacy.deletePrefix(prefix)] : [])
      ]);
      if (results.some(result => result.status !== "fulfilled" || result.value === false)) {
        throw new Error("ASTRA could not confirm deletion from every storage node.");
      }
      return true;
    }
  });
}
