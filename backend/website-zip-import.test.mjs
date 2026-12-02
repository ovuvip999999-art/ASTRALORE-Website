import test from "node:test";
import assert from "node:assert/strict";
import { createWebsiteZip } from "./website-zip.mjs";
import { readWebsiteZip } from "./website-zip-import.mjs";

const fixture = () => createWebsiteZip([
  { path: "index.html", content: "<h1>ASTRALORE 🌌</h1>" },
  { path: "assets/site.css", content: "body { color: white; }" },
  { path: "scripts/app.js", content: "console.log('ready')" }
]);

test("round-trips a Website Studio ZIP and preserves UTF-8 paths and contents", () => {
  const files = readWebsiteZip(fixture());
  assert.deepEqual(files, [
    { path: "index.html", content: "<h1>ASTRALORE 🌌</h1>" },
    { path: "assets/site.css", content: "body { color: white; }" },
    { path: "scripts/app.js", content: "console.log('ready')" }
  ]);
});

test("rejects truncated, oversized, and non-ZIP input", () => {
  assert.throws(() => readWebsiteZip(new Uint8Array()));
  assert.throws(() => readWebsiteZip(new Uint8Array(22)));
  assert.throws(() => readWebsiteZip(new Uint8Array(520 * 1024 + 1)));
  assert.throws(() => readWebsiteZip(fixture().subarray(0, 40)));
});

test("rejects a corrupted payload checksum", () => {
  const bytes = fixture();
  bytes[40] ^= 0xff;
  assert.throws(() => readWebsiteZip(bytes), /checksum/);
});

test("rejects compressed entries and encrypted or unsupported flags", () => {
  const compressed = fixture();
  const view = new DataView(compressed.buffer);
  view.setUint16(8, 8, true);
  view.setUint16(10 + 0, 8, true);
  assert.throws(() => readWebsiteZip(compressed), /stored ZIP entries/);
  const encrypted = fixture();
  new DataView(encrypted.buffer).setUint16(6, 0x0801, true);
  assert.throws(() => readWebsiteZip(encrypted), /stored ZIP entries/);
});

test("rejects archives without the exact entry point and duplicate paths", () => {
  const missing = createWebsiteZip([{ path: "about.html", content: "hello" }]);
  assert.throws(() => readWebsiteZip(missing), /index.html/);
  const duplicate = fixture();
  const view = new DataView(duplicate.buffer);
  const centralOffset = view.getUint32(duplicate.length - 6, true);
  assert.equal(view.getUint32(centralOffset, true), 0x02014b50);
  const firstNameLength = view.getUint16(centralOffset + 28, true);
  const secondOffset = centralOffset + 46 + firstNameLength;
  const secondNameLength = view.getUint16(secondOffset + 28, true);
  const secondNameStart = secondOffset + 46;
  const firstName = duplicate.slice(30, 30 + firstNameLength);
  duplicate.set(firstName, secondNameStart);
  view.setUint32(secondOffset + 16, view.getUint32(14, true), true);
  view.setUint32(secondOffset + 20, view.getUint32(18, true), true);
  view.setUint32(secondOffset + 24, view.getUint32(22, true), true);
  assert.equal(secondNameLength, firstNameLength);
  assert.throws(() => readWebsiteZip(duplicate), /Duplicate ZIP project path/);
});

test("rejects unsafe path names and malformed local metadata", () => {
  const bytes = fixture();
  const view = new DataView(bytes.buffer);
  view.setUint16(6, 0, true);
  assert.throws(() => readWebsiteZip(bytes), /stored ZIP entries/);
  const broken = fixture();
  new DataView(broken.buffer).setUint32(14, 0, true);
  assert.throws(() => readWebsiteZip(broken), /metadata do not match/);
});

test("rejects invalid UTF-8 file contents", () => {
  const bytes = fixture();
  bytes[30 + "index.html".length] = 0xff;
  assert.throws(() => readWebsiteZip(bytes), /not valid UTF-8 text/);
});
