import test from "node:test";
import assert from "node:assert/strict";
import { createWebsiteZip } from "./website-zip.mjs";

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function readEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = [];
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const flags = view.getUint16(offset + 6, true);
    const method = view.getUint16(offset + 8, true);
    const expectedCrc = view.getUint32(offset + 14, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const uncompressedSize = view.getUint32(offset + 22, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(bytes.slice(offset + 30, offset + 30 + nameLength));
    const start = offset + 30 + nameLength + extraLength;
    const data = bytes.slice(start, start + compressedSize);
    assert.equal(flags & 0x0800, 0x0800);
    assert.equal(method, 0);
    assert.equal(compressedSize, uncompressedSize);
    assert.equal(crc32(data), expectedCrc);
    entries.push({ name, content: new TextDecoder().decode(data) });
    offset = start + compressedSize;
  }
  assert.equal(view.getUint32(offset, true), 0x02014b50);
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50);
  assert.equal(view.getUint16(bytes.length - 12, true), entries.length);
  return { entries };
}

test("creates a valid UTF-8 ZIP with nested paths and original text", () => {
  const zip = createWebsiteZip([
    { path: "index.html", content: "<h1>ASTRA 🌌</h1>" },
    { path: "assets/site.css", content: "body { color: white; }" },
    { path: "scripts/app.js", content: "console.log('ready')" }
  ], new Date("2026-12-03T12:00:00Z"));
  const parsed = readEntries(zip);
  assert.deepEqual(parsed.entries, [
    { name: "index.html", content: "<h1>ASTRA 🌌</h1>" },
    { name: "assets/site.css", content: "body { color: white; }" },
    { name: "scripts/app.js", content: "console.log('ready')" }
  ]);
});

test("rejects traversal, hidden, unsupported, duplicate, and missing-entry paths", () => {
  for (const path of [
    "../secret.js", "..\\secret.js", "folder\\..\\secret.js", ".env", "src/.hidden.js",
    "node_modules/a.js", "run.py", "C:/temp/a.js", "bad:name.js", "question?.js",
    "bad\\u0000name.js", "folder/trailing./file.js", "folder/trailing /file.js",
    "CON.txt", "aux/data.js", "nul"
  ]) {
    assert.throws(() => createWebsiteZip([{ path: "index.html", content: "" }, { path, content: "x" }]));
  }
  assert.throws(() => createWebsiteZip([{ path: "index.html", content: "" }, { path: "INDEX.html", content: "" }]));
  assert.throws(() => createWebsiteZip([
    { path: "index.html", content: "" },
    { path: "café.js", content: "one" },
    { path: "cafe\\u0301.js", content: "two" }
  ]), /Duplicate project path/);
  assert.throws(() => createWebsiteZip([{ path: "about.html", content: "" }]), /index.html/);
});

test("enforces project file and byte limits", () => {
  assert.throws(() => createWebsiteZip(Array.from({ length: 31 }, (_, i) => ({
    path: i === 0 ? "index.html" : `f${i}.txt`, content: ""
  }))));
  assert.throws(() => createWebsiteZip([{ path: "index.html", content: "x".repeat(65537) }]));
  assert.throws(() => createWebsiteZip(Array.from({ length: 9 }, (_, i) => ({
    path: i === 0 ? "index.html" : `f${i}.txt`, content: "x".repeat(60000)
  }))));
});
