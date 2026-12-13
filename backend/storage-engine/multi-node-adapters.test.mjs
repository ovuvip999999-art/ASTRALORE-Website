import test from "node:test";
import assert from "node:assert/strict";
import { createMultiNodeObjectAdapter } from "./multi-node-adapters.mjs";

const owner = "11111111-1111-4111-8111-111111111111";
const upload = "22222222-2222-4222-8222-222222222222";
const key = owner + "/" + upload + "/0000";

function memoryObjects({ failPut = false } = {}) {
  const values = new Map();
  return {
    values,
    async put(k, bytes) {
      if (failPut) throw new Error("node unavailable");
      if (values.has(k)) {
        const old = values.get(k);
        if (old.length !== bytes.length || old.some((value, index) => value !== bytes[index])) {
          throw new Error("Object conflict");
        }
        return true;
      }
      values.set(k, new Uint8Array(bytes));
      return true;
    },
    async get(k) { return values.has(k) ? new Uint8Array(values.get(k)) : null; },
    async exists(k) { return values.has(k); },
    async deletePrefix(prefix) {
      const base = prefix.endsWith("/") ? prefix : prefix + "/";
      for (const storedKey of values.keys()) if (storedKey.startsWith(base)) values.delete(storedKey);
      return true;
    }
  };
}

test("writes every file chunk to exactly two distinct deterministic nodes", async () => {
  const a = memoryObjects(), b = memoryObjects(), c = memoryObjects();
  const adapter = createMultiNodeObjectAdapter({
    nodes: [{ id: "node-a", objects: a }, { id: "node-b", objects: b }, { id: "node-c", objects: c }]
  });
  await adapter.put(key, new Uint8Array([1, 2, 3]));
  assert.equal([a, b, c].filter(node => node.values.has(key)).length, 2);
  assert.deepEqual(await adapter.get(key), new Uint8Array([1, 2, 3]));
  assert.equal(await adapter.exists(key), true);
});

test("fails the write if either replica cannot be written", async () => {
  const a = memoryObjects(), b = memoryObjects({ failPut: true });
  const adapter = createMultiNodeObjectAdapter({
    nodes: [{ id: "node-a", objects: a }, { id: "node-b", objects: b }]
  });
  await assert.rejects(adapter.put(key, new Uint8Array([1])), /both storage replicas/i);
  assert.equal(await adapter.exists(key), false);
});

test("reads the surviving replica when the preferred copy is unavailable", async () => {
  const a = memoryObjects(), b = memoryObjects();
  const adapter = createMultiNodeObjectAdapter({
    nodes: [{ id: "node-a", objects: a }, { id: "node-b", objects: b }]
  });
  await adapter.put(key, new Uint8Array([4, 5, 6]));
  const stored = [a, b].find(node => node.values.has(key));
  stored.values.delete(key);
  assert.deepEqual(await adapter.get(key), new Uint8Array([4, 5, 6]));
  assert.equal(await adapter.exists(key), false);
});

test("reads legacy files and preserves legacy fallback", async () => {
  const a = memoryObjects(), b = memoryObjects(), legacy = memoryObjects();
  legacy.values.set(key, new Uint8Array([7, 8]));
  const adapter = createMultiNodeObjectAdapter({
    nodes: [{ id: "node-a", objects: a }, { id: "node-b", objects: b }],
    legacy
  });
  assert.deepEqual(await adapter.get(key), new Uint8Array([7, 8]));
  assert.equal(await adapter.exists(key), true);
});

test("deletes the file prefix from all nodes and legacy storage", async () => {
  const a = memoryObjects(), b = memoryObjects(), c = memoryObjects(), legacy = memoryObjects();
  for (const node of [a, b, c, legacy]) node.values.set(key, new Uint8Array([9]));
  const adapter = createMultiNodeObjectAdapter({
    nodes: [{ id: "node-a", objects: a }, { id: "node-b", objects: b }, { id: "node-c", objects: c }],
    legacy
  });
  assert.equal(await adapter.deletePrefix(owner + "/" + upload + "/"), true);
  assert.equal([a, b, c, legacy].some(node => node.values.has(key)), false);
});

test("rejects unsafe keys, duplicate nodes, and insufficient replicas", async () => {
  assert.throws(() => createMultiNodeObjectAdapter({ nodes: [] }), /two ASTRA storage nodes/i);
  const node = memoryObjects();
  assert.throws(() => createMultiNodeObjectAdapter({
    nodes: [{ id: "same", objects: node }, { id: "same", objects: memoryObjects() }]
  }), /unique/i);
  const adapter = createMultiNodeObjectAdapter({
    nodes: [{ id: "node-a", objects: memoryObjects() }, { id: "node-b", objects: memoryObjects() }]
  });
  await assert.rejects(adapter.get("../../private"), /object key/i);
  await assert.rejects(adapter.put(key, new Uint8Array(5 * 1024 * 1024 + 1)), /chunk/i);
});

test("rejects a provider that acknowledges writes but cannot read back identical bytes", async () => {
  const good = memoryObjects();
  const dishonest = {
    async put() { return true; },
    async get() { return new Uint8Array([99]); },
    async exists() { return true; },
    async deletePrefix() { return true; }
  };
  const adapter = createMultiNodeObjectAdapter({
    nodes: [{ id: "node-a", objects: good }, { id: "node-b", objects: dishonest }]
  });
  await assert.rejects(adapter.put(key, new Uint8Array([1, 2, 3])), /write and verify both storage replicas/i);
  assert.equal(good.values.has(key), false, "best-effort rollback removes the partial copy");
});

test("rejects a provider that acknowledges a write but reports the object missing", async () => {
  const good = memoryObjects();
  const missing = {
    async put() { return true; },
    async get() { return null; },
    async exists() { return false; },
    async deletePrefix() { return true; }
  };
  const adapter = createMultiNodeObjectAdapter({
    nodes: [{ id: "node-a", objects: good }, { id: "node-b", objects: missing }]
  });
  await assert.rejects(adapter.put(key, new Uint8Array([3])), /write and verify both storage replicas/i);
  assert.equal(good.values.has(key), false);
});

