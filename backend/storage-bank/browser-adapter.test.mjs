import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { Blob, File } from "node:buffer";

class MemoryFileHandle {
  constructor(name, parent, options = {}) { this.kind = "file"; this.name = name; this.parent = parent; this.bytes = new Uint8Array(); this.failWrite = !!options.failWrite; }
  async getFile() { return new Blob([this.bytes]); }
  async createWritable() {
    if (this.failWrite) throw new Error("simulated device full");
    const chunks = [];
    return {
      write: async chunk => { chunks.push(new Uint8Array(await chunk.arrayBuffer())); },
      close: async () => {
        const size = chunks.reduce((n, chunk) => n + chunk.length, 0);
        this.bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { this.bytes.set(chunk, offset); offset += chunk.length; }
      },
      abort: async () => {}
    };
  }
}
class MemoryDirectoryHandle {
  constructor(name, options = {}) { this.kind = "directory"; this.name = name; this.children = new Map(); this.options = options; this.isBackup = !!options.isBackup || name === "ASTRA Storage Bank Backup"; }
  async queryPermission() { return "granted"; }
  async requestPermission() { return "granted"; }
  async getDirectoryHandle(name, { create = false } = {}) {
    let entry = this.children.get(name);
    if (!entry && create) { entry = new MemoryDirectoryHandle(name, { ...this.options, isBackup: this.isBackup }); this.children.set(name, entry); }
    if (!entry || entry.kind !== "directory") { const error = new Error("Not found"); error.name = "NotFoundError"; throw error; }
    return entry;
  }
  async getFileHandle(name, { create = false } = {}) {
    let entry = this.children.get(name);
    if (!entry && create) {
      entry = new MemoryFileHandle(name, this, { failWrite: this.options.failBackupWrites && this.isBackup });
      this.children.set(name, entry);
    }
    if (!entry || entry.kind !== "file") { const error = new Error("Not found"); error.name = "NotFoundError"; throw error; }
    return entry;
  }
  async removeEntry(name) { this.children.delete(name); }
  async *entries() { for (const item of this.children) yield item; }
}
function makeHarness(options = {}) {
  const nodes = new Map();
  for (const id of ["astraStorageBankConnect", "astraStorageBankDisconnect", "astraStorageBankStatus", "astraStorageBankFiles", "astraStorageBankQuota", "astraStorageBankRefresh"]) {
    nodes.set(id, { id, textContent: "", hidden: id === "astraStorageBankDisconnect", children: [], listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }, replaceChildren() { this.children = []; }, appendChild(node) { this.children.push(node); } });
  }
  const document = {
    getElementById: id => nodes.get(id) || null,
    createElement: tag => ({ tag, children: [], listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }, append(...items) { this.children.push(...items); } }),
    addEventListener() {},
    dispatched: [],
    dispatchEvent(event) { this.dispatched.push(event); return true; }
  };
  class TestCustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
  }
  const selected = new MemoryDirectoryHandle("Selected Folder", options);
  const window = { crypto: webcrypto, showDirectoryPicker: async () => selected };
  const context = { window, document, Blob, File, CustomEvent: TestCustomEvent, Uint8Array, Array, String, Number, Math, Error, TypeError, JSON, Promise, setTimeout, btoa, atob, console };
  return { context, nodes, selected };
}
async function loadAdapter(options = {}) {
  const source = await readFile(new URL("../../astra-storage-bank.js", import.meta.url), "utf8");
  const harness = makeHarness(options);
  vm.runInNewContext(source, harness.context, { filename: "astra-storage-bank.js" });
  await harness.context.window.ASTRAStorageBank.connect();
  return { ...harness, api: harness.context.window.ASTRAStorageBank };
}

test("web adapter creates primary and backup folders and verifies both saved copies", async () => {
  const { api, selected, nodes } = await loadAdapter();
  const primary = selected.children.get("ASTRA Storage Bank");
  const backup = selected.children.get("ASTRA Storage Bank Backup");
  assert.ok(primary);
  assert.ok(backup);
  const payload = new Blob(["ASTRA browser storage test"]);
  const result = await api.saveFile(payload, "tests/round-trip.txt");
  assert.equal(result.backupStatus, "verified");
  const primaryFile = await (await primary.getDirectoryHandle("tests")).getFileHandle("round-trip.txt");
  const backupFile = await (await backup.getDirectoryHandle("tests")).getFileHandle("round-trip.txt");
  assert.deepEqual([...new Uint8Array(await (await primaryFile.getFile()).arrayBuffer())], [...new Uint8Array(await (await backupFile.getFile()).arrayBuffer())]);
  assert.match(nodes.get("astraStorageBankStatus").textContent, /PRIMARY AND SAME-DEVICE BACKUP VERIFIED/);
  const recovered = await api.readFile("tests/round-trip.txt", true);
  assert.equal(await recovered.text(), "ASTRA browser storage test");
});

test("web adapter keeps the primary copy and reports backup pending when backup write fails", async () => {
  const { api, selected } = await loadAdapter({ failBackupWrites: true });
  const result = await api.saveFile(new Blob(["primary survives"]), "failure.txt");
  assert.equal(result.backupStatus, "pending");
  assert.match(result.backupError, /simulated device full/);
  const primary = selected.children.get("ASTRA Storage Bank");
  const saved = await (await primary.getFileHandle("failure.txt")).getFile();
  assert.equal(await saved.text(), "primary survives");
});

test("web adapter refuses implicit overwrite and rejects files above the 70 MB limit", async () => {
  const { api } = await loadAdapter();
  await api.saveFile(new Blob(["first"]), "same.txt");
  await assert.rejects(() => api.saveFile(new Blob(["second"]), "same.txt"), /already exists/);
  class OversizedBlob extends Blob { get size() { return 70_000_001; } slice() { throw new Error("should not read oversized file"); } }
  const oversized = new OversizedBlob([]);
  await assert.rejects(() => api.saveFile(oversized, "too-large.bin"), /70 MB/);
});

test("web adapter enforces the logical quota before writing", async () => {
  const { api, selected } = await loadAdapter();
  const primary = selected.children.get("ASTRA Storage Bank");
  const fakeExisting = { kind: "file", name: "large.bin", async getFile() { return { size: 1_999_999_999, type: "application/octet-stream" }; } };
  primary.children.set("large.bin", fakeExisting);
  await assert.rejects(() => api.saveFile(new Blob(["xx"]), "over-quota.bin"), /2 GB/);
});

test("web adapter sends a stored file to the ASTRA chat attachment flow", async () => {
  const { api, nodes, context } = await loadAdapter();
  await api.saveFile(new Blob(["reuse this note"]), "notes/biology.txt");
  const row = nodes.get("astraStorageBankFiles").children[0];
  const useButton = row.children.find(child => child.textContent === "USE IN CHAT");
  assert.ok(useButton, "Storage Bank file row should expose USE IN CHAT");
  await useButton.listeners.click();
  const event = context.document.dispatched.find(item => item.type === "astra:storage-bank-use-file");
  assert.ok(event, "Storage Bank should dispatch the chat handoff event");
  assert.equal(event.detail.file.name, "biology.txt");
  assert.equal(await event.detail.file.text(), "reuse this note");
  assert.equal(event.detail.path, "notes/biology.txt");
});
