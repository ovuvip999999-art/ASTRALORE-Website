import { createAstraStorageNode } from "./node-server.mjs";

const dataDir = process.env.ASTRA_STORAGE_DATA_DIR;
const secret = process.env.ASTRA_STORAGE_NODE_SECRET;
const host = process.env.ASTRA_STORAGE_NODE_HOST || "127.0.0.1";
const port = Number(process.env.ASTRA_STORAGE_NODE_PORT || 8788);
const cleanupAgeMs = Number(process.env.ASTRA_STORAGE_CLEANUP_AGE_MS || 86_400_000);
const maxReservedBytes = Number(process.env.ASTRA_STORAGE_MAX_RESERVED_BYTES || 800_000_000);

if (!dataDir || !secret) throw new Error("Set ASTRA_STORAGE_DATA_DIR and ASTRA_STORAGE_NODE_SECRET before starting the ASTRA Storage Node.");
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid ASTRA_STORAGE_NODE_PORT.");
if (!Number.isSafeInteger(cleanupAgeMs) || cleanupAgeMs < 60_000) throw new Error("Invalid ASTRA_STORAGE_CLEANUP_AGE_MS.");
if (!Number.isSafeInteger(maxReservedBytes) || maxReservedBytes < 500_000_000) throw new Error("ASTRA_STORAGE_MAX_RESERVED_BYTES must be at least 500,000,000 bytes.");

const node = await createAstraStorageNode({ dataDir, secret, host, port, maxReservedBytes });
const address = await node.listen();
const newline = String.fromCharCode(10);
process.stdout.write("ASTRA Storage Node listening on " + JSON.stringify(address) + newline);

const cleanup = setInterval(async () => {
  try {
    const result = await node.sweepStaleUploads({ olderThanMs: cleanupAgeMs, limit: 100 });
    if (result.scanned) process.stdout.write("ASTRA Storage cleanup: " + JSON.stringify(result) + newline);
  } catch (error) {
    process.stderr.write("ASTRA Storage cleanup failed: " + error.message + newline);
  }
}, 15 * 60 * 1000);
cleanup.unref();

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  clearInterval(cleanup);
  process.stdout.write("ASTRA Storage Node stopping (" + signal + ")." + newline);
  await node.close();
  process.exitCode = 0;
}
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
