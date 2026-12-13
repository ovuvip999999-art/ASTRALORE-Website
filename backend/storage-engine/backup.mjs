import { createHash, randomUUID } from "node:crypto";
import { cp, lstat, mkdir, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const within = (parent, child) => child === parent || child.startsWith(parent + path.sep);

async function exists(target) {
  try { await stat(target); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

async function assertInactive(root) {
  if (await exists(path.join(root, ".astra-storage.lock"))) {
    throw new Error("Stop the ASTRA Storage Node before making a consistent backup or restore.");
  }
}

async function assertSafeTree(root) {
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    throw new Error("Storage data root must be a real directory, not a symbolic link.");
  }
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error("Storage snapshots cannot contain symbolic links.");
      if (entry.isDirectory()) pending.push(target);
      else if (!entry.isFile()) throw new Error("Storage snapshots may contain only regular files and directories.");
    }
  }
}

export async function verifyStorageSnapshot(directory) {
  const root = path.resolve(directory);
  await assertSafeTree(root);
  await assertInactive(root);
  const metadataPath = path.join(root, "metadata.json");
  let state;
  try {
    const info = await lstat(metadataPath);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("Storage metadata must be a regular file.");
    state = JSON.parse(await readFile(metadataPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { files: 0, reservedBytes: 0, verifiedChunks: 0, completeFiles: 0 };
    throw error;
  }
  if (!state || state.version !== 1 || !Number.isSafeInteger(state.reservedBytes) ||
      state.reservedBytes < 0 || !state.files || typeof state.files !== "object" || Array.isArray(state.files)) {
    throw new Error("Storage snapshot metadata is invalid.");
  }
  let reservedBytes = 0;
  let verifiedChunks = 0;
  let completeFiles = 0;
  for (const [uploadId, record] of Object.entries(state.files)) {
    if (!UUID.test(uploadId) || !record || record.uploadId !== uploadId ||
        !UUID.test(record.ownerId || "") || !Number.isSafeInteger(record.sizeBytes) || record.sizeBytes < 1 ||
        !Number.isSafeInteger(record.chunkBytes) || record.chunkBytes < 1 || record.chunkBytes > 5 * 1024 * 1024 ||
        record.chunkCount !== Math.ceil(record.sizeBytes / record.chunkBytes) ||
        !["uploading", "deleting", "complete"].includes(record.status) ||
        !record.chunkHashes || typeof record.chunkHashes !== "object" || Array.isArray(record.chunkHashes)) {
      throw new Error("Storage snapshot contains an invalid upload record: " + uploadId);
    }
    reservedBytes += record.sizeBytes;
    if (!Number.isSafeInteger(reservedBytes)) throw new Error("Storage snapshot reservation total is invalid.");
    const hashes = Object.entries(record.chunkHashes);
    for (const [indexText, expectedHash] of hashes) {
      const index = Number(indexText);
      if (!/^\d+$/.test(indexText) || !Number.isInteger(index) || index < 0 ||
          index >= record.chunkCount || !HASH.test(expectedHash)) {
        throw new Error("Storage snapshot contains invalid chunk metadata: " + uploadId);
      }
      const chunkPath = path.join(root, "objects", record.ownerId, uploadId, String(index).padStart(4, "0"));
      let bytes;
      try {
        const info = await lstat(chunkPath);
        if (!info.isFile() || info.isSymbolicLink()) throw new Error("Chunk object is not a regular file.");
        bytes = await readFile(chunkPath);
      } catch (error) {
        if (error.code === "ENOENT" && record.status !== "complete") continue;
        throw new Error("Storage snapshot is missing a required chunk for " + uploadId + ".", { cause: error });
      }
      const expectedBytes = index === record.chunkCount - 1
        ? record.sizeBytes - index * record.chunkBytes
        : record.chunkBytes;
      if (bytes.byteLength !== expectedBytes || digest(bytes) !== expectedHash) {
        throw new Error("Storage snapshot chunk integrity check failed for " + uploadId + ".");
      }
      verifiedChunks++;
    }
    if (record.status === "complete") {
      const orderedHashes = Array.from({ length: record.chunkCount }, (_, index) => record.chunkHashes[String(index)]);
      if (hashes.length !== record.chunkCount || orderedHashes.some(hash => !HASH.test(hash || "")) ||
          !HASH.test(record.manifestSha256 || "") ||
          digest(Buffer.from(orderedHashes.join(":"))) !== record.manifestSha256) {
        throw new Error("Completed file manifest is incomplete or invalid: " + uploadId);
      }
      completeFiles++;
    }
  }
  if (reservedBytes !== state.reservedBytes) throw new Error("Storage snapshot reservation total does not match metadata.");
  return { files: Object.keys(state.files).length, reservedBytes, verifiedChunks, completeFiles };
}

async function copyVerified(source, destination) {
  const sourceRoot = path.resolve(source);
  const destinationRoot = path.resolve(destination);
  if (within(sourceRoot, destinationRoot) || within(destinationRoot, sourceRoot)) {
    throw new Error("Storage source and destination directories must not contain one another.");
  }
  await assertSafeTree(sourceRoot);
  await assertInactive(sourceRoot);
  if (await exists(destinationRoot)) throw new Error("Destination already exists; refusing to overwrite storage data.");
  await verifyStorageSnapshot(sourceRoot);
  await mkdir(path.dirname(destinationRoot), { recursive: true });
  const temporary = destinationRoot + ".astra-tmp-" + randomUUID();
  try {
    await cp(sourceRoot, temporary, { recursive: true, errorOnExist: true, force: false });
    const report = await verifyStorageSnapshot(temporary);
    await rename(temporary, destinationRoot);
    return report;
  } catch (error) {
    await rm(temporary, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function backupAstraStorage(dataDirectory, backupDirectory) {
  return copyVerified(dataDirectory, backupDirectory);
}

export async function restoreAstraStorage(backupDirectory, dataDirectory) {
  return copyVerified(backupDirectory, dataDirectory);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [operation, source, destination] = process.argv.slice(2);
  if (!["backup", "restore", "verify"].includes(operation) || !source || (operation !== "verify" && !destination)) {
    process.stderr.write("Usage: node backup.mjs verify <directory> | backup <data-directory> <backup-directory> | restore <backup-directory> <new-data-directory>\n");
    process.exitCode = 2;
  } else {
    try {
      const report = operation === "verify"
        ? await verifyStorageSnapshot(source)
        : operation === "backup"
          ? await backupAstraStorage(source, destination)
          : await restoreAstraStorage(source, destination);
      process.stdout.write(JSON.stringify({ operation, ...report }, null, 2) + "\n");
    } catch (error) {
      process.stderr.write("ASTRA storage " + operation + " failed: " + String(error?.message || error) + "\n");
      process.exitCode = 1;
    }
  }
}
