import { randomBytes, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { createAstraStorageNode } from "./node-server.mjs";
import { createStorageNodeClient } from "./node-client.mjs";

const dataDir = process.env.ASTRA_STORAGE_DATA_DIR ||
  path.join(homedir(), "AppData", "Local", "ASTRA", "storage", "data");
const secret = randomBytes(32).toString("base64");
const ownerId = randomUUID();
const uploadId = randomUUID();
const fileName = "astra-storage-smoke-test.txt";
const original = new TextEncoder().encode(
  "ASTRA local storage round-trip test. " + new Date().toISOString()
);

let node;
let completed = false;
try {
  node = await createAstraStorageNode({
    dataDir,
    secret,
    host: "127.0.0.1",
    port: 0,
    maxFileBytes: 500_000_000,
    maxReservedBytes: 800_000_000
  });
  const address = await node.listen();
  const client = await createStorageNodeClient({
    baseUrl: "http://127.0.0.1:" + address.port,
    secret,
    ownerId
  });

  const created = await client.createUpload({
    uploadId,
    fileName,
    sizeBytes: original.byteLength,
    mimeType: "text/plain"
  });
  await client.writeChunk({ uploadId, index: 0, bytes: original });
  const result = await client.completeUpload(uploadId);
  if (result.status !== "complete") throw new Error("Upload did not complete.");
  completed = true;

  const response = await client.download(uploadId);
  const downloaded = new Uint8Array(await response.arrayBuffer());
  if (downloaded.length !== original.length ||
      downloaded.some((byte, index) => byte !== original[index])) {
    throw new Error("Downloaded bytes do not match the original file.");
  }

  const deleted = await client.deleteFile(uploadId);
  if (!deleted.deleted) throw new Error("Smoke-test file cleanup failed.");

  console.log("ASTRA STORAGE ROUND-TRIP: PASS");
  console.log("Data directory: " + dataDir);
  console.log("Upload status: " + result.status);
  console.log("Downloaded bytes: " + downloaded.length);
  console.log("Byte-for-byte match: yes");
  console.log("Temporary test file: deleted");
} catch (error) {
  console.error("ASTRA STORAGE ROUND-TRIP: FAIL");
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (node) await node.close();
}
