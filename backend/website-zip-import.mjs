const MAX_FILES = 30;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024;
const MAX_ARCHIVE_BYTES = 520 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function fail(message) { throw new Error(message); }
function bounds(view, offset, size, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > view.byteLength) {
    fail("Invalid ZIP " + label + " bounds.");
  }
}
function safePath(raw) {
  const path = raw.replace(/\\/g, "/").normalize("NFC");
  const parts = path.split("/");
  const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
  if (!path || path.length > 160 || path.startsWith("/") || /^[a-z]:/i.test(path) ||
      /[<>:"|?*\x00-\x1f]/.test(path) ||
      parts.some(part => !part || part === "." || part === ".." || part.startsWith(".") ||
        part.endsWith(".") || part.endsWith(" ") || reserved.test(part)) ||
      parts.some(part => ["node_modules", ".git", ".env", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"].includes(part.toLowerCase()))) {
    fail("Unsafe or non-portable ZIP path: " + raw);
  }
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (![".html", ".css", ".js", ".mjs", ".json", ".md", ".txt", ".svg"].includes(ext)) {
    fail("Unsupported ZIP project file: " + path);
  }
  return path;
}

/**
 * Read the bounded, STORE-only ZIP format emitted by createWebsiteZip.
 * Rejects compressed, encrypted, multi-disk, ZIP64, ambiguous and unsafe archives.
 */
export function readWebsiteZip(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 22 || bytes.byteLength > MAX_ARCHIVE_BYTES) fail("ZIP archive size is outside the allowed limit.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = Math.max(0, bytes.byteLength - 22 - 0xffff);
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= minEocd; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      const commentLength = view.getUint16(offset + 20, true);
      if (offset + 22 + commentLength === bytes.byteLength) { eocd = offset; break; }
    }
  }
  if (eocd < 0) fail("ZIP end-of-directory record is missing or invalid.");
  const disk = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const diskEntries = view.getUint16(eocd + 8, true);
  const totalEntries = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) fail("Multi-disk ZIP archives are not supported.");
  if (totalEntries < 1 || totalEntries > MAX_FILES) fail("ZIP must contain 1–30 project files.");
  if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) fail("ZIP64 archives are not supported.");
  bounds(view, centralOffset, centralSize, "central directory");
  if (centralOffset + centralSize !== eocd) fail("Unexpected data between the central directory and ZIP footer.");

  const entries = [];
  const seen = new Set();
  let hasExactEntryPoint = false;
  let totalBytes = 0;
  let cursor = centralOffset;
  for (let index = 0; index < totalEntries; index++) {
    bounds(view, cursor, 46, "central entry");
    if (view.getUint32(cursor, true) !== 0x02014b50) fail("Invalid ZIP central directory entry.");
    const madeBy = view.getUint16(cursor + 4, true);
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const startDisk = view.getUint16(cursor + 34, true);
    const externalAttributes = view.getUint32(cursor + 38, true);
    const localOffset = view.getUint32(cursor + 42, true);
    bounds(view, cursor + 46, nameLength + extraLength + commentLength, "central entry fields");
    if (flags !== 0x0800 || method !== 0) fail("Only unencrypted UTF-8 stored ZIP entries are supported.");
    if (startDisk !== 0 || compressedSize !== uncompressedSize) fail("Invalid or unsupported ZIP entry metadata.");
    if (compressedSize > MAX_FILE_BYTES) fail("ZIP entry exceeds 64 KiB.");
    if (madeBy >>> 8 === 3 && ((externalAttributes >>> 16) & 0xf000) === 0xa000) fail("Symbolic links are not allowed in project ZIPs.");
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    let rawName;
    try { rawName = decoder.decode(nameBytes); } catch { fail("ZIP contains a filename that is not valid UTF-8."); }
    const path = safePath(rawName);
    const key = path.toLowerCase();
    if (seen.has(key)) fail("Duplicate ZIP project path: " + path);
    seen.add(key);
    if (path === "index.html") hasExactEntryPoint = true;
    if (path !== rawName.normalize("NFC")) fail("ZIP filenames must already use normalized Unicode.");
    if (path.endsWith("/")) fail("Directory entries are not supported.");
    totalBytes += uncompressedSize;
    if (totalBytes > MAX_TOTAL_BYTES) fail("ZIP project exceeds 512 KiB.");

    bounds(view, localOffset, 30, "local file header");
    if (view.getUint32(localOffset, true) !== 0x04034b50) fail("Invalid ZIP local file header.");
    const localFlags = view.getUint16(localOffset + 6, true);
    const localMethod = view.getUint16(localOffset + 8, true);
    const localCrc = view.getUint32(localOffset + 14, true);
    const localCompressed = view.getUint32(localOffset + 18, true);
    const localUncompressed = view.getUint32(localOffset + 22, true);
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    bounds(view, localOffset + 30, localNameLength + localExtraLength + compressedSize, "local entry data");
    const localName = decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength));
    if (localName !== rawName || localFlags !== flags || localMethod !== method ||
        localCrc !== expectedCrc || localCompressed !== compressedSize || localUncompressed !== uncompressedSize) {
      fail("ZIP local and central entry metadata do not match.");
    }
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.slice(dataStart, dataStart + compressedSize);
    if (crc32(data) !== expectedCrc) fail("ZIP entry checksum failed: " + path);
    let content;
    try { content = decoder.decode(data); } catch { fail("Project file is not valid UTF-8 text: " + path); }
    entries.push({ path, content });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== centralOffset + centralSize) fail("ZIP central directory entry count or size is inconsistent.");
  if (!hasExactEntryPoint) fail("The project ZIP needs an exact index.html entry point.");
  return entries;
}
