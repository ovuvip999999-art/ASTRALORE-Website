const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parseObjectKey(key) {
  const parts = typeof key === "string" ? key.split("/") : [];
  if (parts.length !== 3 || !UUID.test(parts[0]) || !UUID.test(parts[1]) || !/^\\d{4}$/.test(parts[2])) throw new TypeError("Invalid ASTRA storage object key.");
  return { ownerId: parts[0], uploadId: parts[1] };
}
function parsePrefix(prefix) {
  const parts = typeof prefix === "string" ? prefix.replace(/\\/$/, "").split("/") : [];
  if (parts.length !== 2 || !UUID.test(parts[0]) || !UUID.test(parts[1])) throw new TypeError("Invalid ASTRA storage prefix.");
  return parts;
}
function score(uploadId, nodeId) {
  let hash = 2166136261;
  const input = uploadId + ":" + nodeId;
  for (let index = 0; index < input.length; index++) { hash ^= input.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return hash >>> 0;
}
function validateNodes(nodes) {
  if (!Array.isArray(nodes) || nodes.length < 1) throw new TypeError("At least one ASTRA storage node is required.");
  const seen = new Set();
  return nodes.map(node => {
    if (!node || typeof node.id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(node.id) || !node.objects || !["put","get","exists","deletePrefix"].every(method => typeof node.objects[method] === "function")) throw new TypeError("Every ASTRA storage node needs an ID and a complete object adapter.");
    if (seen.has(node.id)) throw new TypeError("ASTRA storage node IDs must be unique.");
    seen.add(node.id); return { id: node.id, objects: node.objects };
  }).sort((a,b) => a.id.localeCompare(b.id));
}

/**
 * Deterministic multi-node object placement with legacy fallback.
 * Do not activate against the current Supabase metadata RPCs until those RPCs
 * can securely verify and release objects stored outside storage.objects.
 */
export function createMultiNodeObjectAdapter({ nodes, legacy }) {
  const configured = validateNodes(nodes);
  if (legacy && !["get","exists","deletePrefix"].every(method => typeof legacy[method] === "function")) throw new TypeError("The legacy storage adapter is incomplete.");
  function primary(uploadId) {
    let selected = configured[0], selectedScore = score(uploadId, selected.id);
    for (const node of configured.slice(1)) { const candidate = score(uploadId, node.id); if (candidate > selectedScore) { selected = node; selectedScore = candidate; } }
    return selected;
  }
  return Object.freeze({
    async put(key, bytes) {
      const { uploadId } = parseObjectKey(key);
      if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > 5 * 1024 * 1024) throw new TypeError("Invalid ASTRA storage chunk.");
      return primary(uploadId).objects.put(key, bytes);
    },
    async get(key) {
      const { uploadId } = parseObjectKey(key), preferred = primary(uploadId);
      for (const node of [preferred, ...configured.filter(item => item !== preferred)]) { const value = await node.objects.get(key); if (value) return value; }
      return legacy ? legacy.get(key) : null;
    },
    async exists(key) {
      const { uploadId } = parseObjectKey(key), preferred = primary(uploadId);
      for (const node of [preferred, ...configured.filter(item => item !== preferred)]) if (await node.objects.exists(key)) return true;
      return legacy ? legacy.exists(key) : false;
    },
    async deletePrefix(prefix) {
      parsePrefix(prefix);
      const results = await Promise.all(configured.map(node => node.objects.deletePrefix(prefix)));
      if (legacy) await legacy.deletePrefix(prefix);
      return results.every(result => result !== false);
    }
  });
}