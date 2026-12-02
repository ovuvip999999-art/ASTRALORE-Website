const MAX_FILES = 30;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024;
const encoder = new TextEncoder();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function write16(view, offset, value) { view.setUint16(offset, value, true); }
function write32(view, offset, value) { view.setUint32(offset, value >>> 0, true); }

function validate(files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_FILES) throw new Error("Project must contain 1–30 files.");
  const seen = new Set();
  let total = 0;
  const normalized = files.map(file => {
    if (!file || typeof file.path !== "string" || typeof file.content !== "string") throw new Error("Every exported file needs a path and text content.");
    const path = file.path.replace(/\\/g, "/").normalize("NFC");
    const parts = path.split("/");
    const windowsReserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\\..*)?$/i;
    if (!path || path.length > 160 || path.startsWith("/") || /^[a-z]:/i.test(path) ||
        /[<>:"|?*\\u0000-\\u001f]/.test(path) ||
        parts.some(part => !part || part === "." || part === ".." || part.startsWith(".") ||
          part.endsWith(".") || part.endsWith(" ") || windowsReserved.test(part)) ||
        parts.some(part => ["node_modules", ".git", ".env", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"].includes(part.toLowerCase()))) {
      throw new Error("Unsafe or non-portable project path: " + file.path);
    }
    const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
    if (![".html", ".css", ".js", ".mjs", ".json", ".md", ".txt", ".svg"].includes(ext)) throw new Error("Unsupported project file: " + path);
    const key = path.toLowerCase();
    if (seen.has(key)) throw new Error("Duplicate project path: " + path);
    seen.add(key);
    const name = encoder.encode(path);
    const data = encoder.encode(file.content);
    if (data.byteLength > MAX_FILE_BYTES) throw new Error(path + " exceeds 64 KiB.");
    total += data.byteLength;
    if (total > MAX_TOTAL_BYTES) throw new Error("Project exceeds 512 KiB.");
    return { name, data, crc: crc32(data) };
  });
  if (!seen.has("index.html")) throw new Error("The project needs an index.html entry point.");
  return normalized;
}

/** Create a standards-compliant, uncompressed ZIP archive without third-party code. */
export function createWebsiteZip(files, date = new Date()) {
  const entries = validate(files);
  const dosTime = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((Math.floor(date.getSeconds() / 2)) & 31);
  const dosDate = (((Math.max(1980, date.getFullYear()) - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const local = new Uint8Array(30 + entry.name.length + entry.data.length);
    const lv = new DataView(local.buffer);
    write32(lv, 0, 0x04034b50); write16(lv, 4, 20); write16(lv, 6, 0x0800);
    write16(lv, 8, 0); write16(lv, 10, dosTime); write16(lv, 12, dosDate);
    write32(lv, 14, entry.crc); write32(lv, 18, entry.data.length); write32(lv, 22, entry.data.length);
    write16(lv, 26, entry.name.length); write16(lv, 28, 0);
    local.set(entry.name, 30); local.set(entry.data, 30 + entry.name.length);
    localParts.push(local);

    const central = new Uint8Array(46 + entry.name.length);
    const cv = new DataView(central.buffer);
    write32(cv, 0, 0x02014b50); write16(cv, 4, 20); write16(cv, 6, 20);
    write16(cv, 8, 0x0800); write16(cv, 10, 0);
    write16(cv, 12, dosTime); write16(cv, 14, dosDate);
    write32(cv, 16, entry.crc); write32(cv, 20, entry.data.length); write32(cv, 24, entry.data.length);
    write16(cv, 28, entry.name.length); write16(cv, 30, 0); write16(cv, 32, 0);
    write16(cv, 34, 0); write16(cv, 36, 0); write32(cv, 38, 0); write32(cv, 42, offset);
    central.set(entry.name, 46); centralParts.push(central);
    offset += local.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  write32(ev, 0, 0x06054b50); write16(ev, 4, 0); write16(ev, 6, 0);
  write16(ev, 8, entries.length); write16(ev, 10, entries.length);
  write32(ev, 12, centralSize); write32(ev, 16, offset); write16(ev, 20, 0);

  const output = new Uint8Array(offset + centralSize + end.length);
  let cursor = 0;
  for (const part of localParts) { output.set(part, cursor); cursor += part.length; }
  for (const part of centralParts) { output.set(part, cursor); cursor += part.length; }
  output.set(end, cursor);
  return output;
}
