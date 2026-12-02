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
  const compressedCentral = view.getUint32(compressed.length - 6, true);
  view.setUint16(compressedCentral + 10, 8, true);
  assert.throws(() => readWebsiteZip(compressed), /stored ZIP entries/);
  const encrypted = fixture();
  const encryptedView = new DataView(encrypted.buffer);
  encryptedView.setUint16(6, 0x0801, true);
  const encryptedCentral = encryptedView.getUint32(encrypted.length - 6, true);
  encryptedView.setUint16(encryptedCentral + 8, 0x0801, true);
  assert.throws(() => readWebsiteZip(encrypted), /stored ZIP entries/);
});

test("rejects archives without the exact entry point and duplicate paths", () => {
  const missing = createWebsiteZip([{ path: "index.html", content: "x" }]);
  const missingView = new DataView(missing.buffer);
  const missingCentral = missingView.getUint32(missing.length - 6, true);
  missing.set(new TextEncoder().encode("INDEX.HTML"), 30);
  missing.set(new TextEncoder().encode("INDEX.HTML"), missingCentral + 46);
  assert.throws(() => readWebsiteZip(missing), /index.html/);

  const duplicate = createWebsiteZip([
    { path: "index.html", content: "x" },
    { path: "about.html", content: "y" }
  ]);
  const view = new DataView(duplicate.buffer);
  const central = view.getUint32(duplicate.length - 6, true);
  const firstLength = view.getUint16(central + 28, true);
  const second = central + 46 + firstLength;
  const secondLocal = view.getUint32(second + 42, true);
  duplicate.set(new TextEncoder().encode("INDEX.HTML"), secondLocal + 30);
  duplicate.set(new TextEncoder().encode("INDEX.HTML"), second + 46);
  assert.throws(() => readWebsiteZip(duplicate), /Duplicate ZIP project path/);
});

test("rejects unsafe path names and malformed local metadata", () => {
  const bytes = fixture();
  const view = new DataView(bytes.buffer);
  view.setUint16(6, 0, true);
  const central = view.getUint32(bytes.length - 6, true);
  view.setUint16(central + 8, 0, true);
  assert.throws(() => readWebsiteZip(bytes), /stored ZIP entries/);
  const broken = fixture();
  new DataView(broken.buffer).setUint32(14, 0, true);
  assert.throws(() => readWebsiteZip(broken), /metadata do not match/);
});

test("rejects invalid UTF-8 file contents after checksum validation", () => {
  const bytes = fixture();
  const view = new DataView(bytes.buffer);
  const dataOffset = 30 + "index.html".length;
  bytes[dataOffset] = 0xff;
  const crc = (input) => {
    let value = 0xffffffff;
    for (const byte of input) {
      value ^= byte;
      for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (0xedb88320 & -(value & 1));
    }
    return (value ^ 0xffffffff) >>> 0;
  };
  const checksum = crc(bytes.subarray(dataOffset, dataOffset + view.getUint32(18, true)));
  view.setUint32(14, checksum, true);
  const central = view.getUint32(bytes.length - 6, true);
  view.setUint32(central + 16, checksum, true);
  assert.throws(() => readWebsiteZip(bytes), /not valid UTF-8 text/);
});
