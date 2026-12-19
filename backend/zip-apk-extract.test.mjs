import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { extractApkFromArtifactZip } from "./zip-apk-extract.mjs";

function makeZip(name, content, method = 8) {
  const filename = Buffer.from(name);
  const raw = Buffer.from(content);
  const compressed = method === 8 ? deflateRawSync(raw) : raw;
  const local = Buffer.alloc(30 + filename.length + compressed.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(filename.length, 26);
  filename.copy(local, 30);
  compressed.copy(local, 30 + filename.length);
  const central = Buffer.alloc(46 + filename.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(filename.length, 28);
  central.writeUInt32LE(0, 42);
  filename.copy(central, 46);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, end]);
}
const fakeApk = Buffer.concat([Buffer.from([0x50,0x4b,0x03,0x04]), Buffer.from("APK TEST DATA")]);

test("extracts an APK from a compressed GitHub artifact ZIP", async () => {
  const result = await extractApkFromArtifactZip(makeZip("app/build/outputs/apk/debug/app-debug.apk", fakeApk));
  assert.equal(result.filename, "app-debug.apk");
  assert.deepEqual(Buffer.from(result.bytes), fakeApk);
});

test("extracts a stored APK entry", async () => {
  const result = await extractApkFromArtifactZip(makeZip("FitnessApp.apk", fakeApk, 0));
  assert.equal(result.filename, "FitnessApp.apk");
});

test("rejects archives without an APK, corrupt ZIPs and invalid APK signatures", async () => {
  await assert.rejects(extractApkFromArtifactZip(makeZip("readme.txt", "not an apk")));
  await assert.rejects(extractApkFromArtifactZip(Buffer.from("not a zip")));
  await assert.rejects(extractApkFromArtifactZip(makeZip("bad.apk", "not apk bytes")));
});

test("rejects oversized archives", async () => {
  await assert.rejects(extractApkFromArtifactZip(makeZip("app.apk", fakeApk), { maxArchiveBytes: 1 }));
});
