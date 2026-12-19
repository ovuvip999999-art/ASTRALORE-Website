const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_APK_BYTES = 100 * 1024 * 1024;

function findEndRecord(view) {
  const start = Math.max(0, view.byteLength - 65557);
  for (let offset = view.byteLength - 22; offset >= start; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) return offset;
  }
  throw new Error("The build artifact is not a supported ZIP archive.");
}

export async function extractApkFromArtifactZip(input, {
  maxArchiveBytes = MAX_ARCHIVE_BYTES,
  maxApkBytes = MAX_APK_BYTES,
  DecompressionStreamImpl = globalThis.DecompressionStream
} = {}) {
  const archive = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (!archive.byteLength || archive.byteLength > maxArchiveBytes) {
    throw new RangeError("The build artifact archive is empty or exceeds the download limit.");
  }
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = findEndRecord(view);
  const entryCount = view.getUint16(end + 10, true);
  const centralSize = view.getUint32(end + 12, true);
  const centralOffset = view.getUint32(end + 16, true);
  if (entryCount > 1000 || centralOffset + centralSize > end) {
    throw new Error("The build artifact ZIP directory is invalid.");
  }

  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index++) {
    if (cursor + 46 > archive.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error("The build artifact ZIP directory is malformed.");
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const recordEnd = cursor + 46 + nameLength + extraLength + commentLength;
    if (recordEnd > archive.byteLength) throw new Error("The build artifact ZIP directory entry is truncated.");
    const filename = new TextDecoder().decode(archive.subarray(cursor + 46, cursor + 46 + nameLength));
    cursor = recordEnd;
    if (!filename.toLowerCase().endsWith(".apk")) continue;
    if (uncompressedSize <= 0 || uncompressedSize > maxApkBytes ||
        compressedSize <= 0 || localOffset + 30 > archive.byteLength) {
      throw new RangeError("The APK entry is empty, oversized, or invalid.");
    }
    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error("The APK local ZIP entry is malformed.");
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataOffset + compressedSize;
    if (dataEnd > archive.byteLength) throw new Error("The APK compressed data is truncated.");
    const compressed = archive.subarray(dataOffset, dataEnd);
    let bytes;
    if (method === 0) {
      bytes = compressed.slice();
    } else if (method === 8 && typeof DecompressionStreamImpl === "function") {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStreamImpl("deflate-raw"));
      bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    } else {
      throw new Error("The APK uses an unsupported ZIP compression method.");
    }
    if (bytes.byteLength !== uncompressedSize || bytes.byteLength > maxApkBytes) {
      throw new Error("The extracted APK size does not match its ZIP metadata.");
    }
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      throw new Error("The extracted APK does not have a valid ZIP signature.");
    }
    const safeName = filename.split("/").pop().replace(/[^A-Za-z0-9._-]/g, "_") || "ASTRA.apk";
    return { bytes, filename: safeName, sizeBytes: bytes.byteLength };
  }
  throw new Error("The successful build artifact did not contain an APK file.");
}
