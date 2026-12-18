const MAX_FILES = 30;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_TOTAL_BYTES = 512 * 1024;
const ALLOWED_EXTENSIONS = new Set([".html", ".css", ".js", ".mjs", ".json", ".md", ".txt", ".svg"]);
const FORBIDDEN_NAMES = new Set([".env", ".git", "node_modules", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"]);

function byteLength(value) {
  return new TextEncoder().encode(value).byteLength;
}

function normalizePath(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 160) return null;
  const path = value.replace(/\\/g, "/").trim();
  if (path.startsWith("/") || /^[a-z]:/i.test(path) || path.includes("\0")) return null;
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.startsWith("."))) return null;
  if (parts.some(part => FORBIDDEN_NAMES.has(part.toLowerCase()))) return null;
  const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) return null;
  return path;
}

/**
 * Validate an AI-generated website file manifest before it enters a user
 * workspace. This validates text files only; it never executes code.
 */
export function validateWebsiteProject(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      !Array.isArray(input.files) || input.files.length < 1 || input.files.length > MAX_FILES) {
    return { ok: false, error: "Project must contain between 1 and 30 files." };
  }

  const files = [];
  const seen = new Set();
  let totalBytes = 0;

  for (const item of input.files) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: "Each project file must be an object." };
    }
    const path = normalizePath(item.path);
    if (!path) return { ok: false, error: "A project file path is unsafe or uses an unsupported file type." };
    if (seen.has(path.toLowerCase())) return { ok: false, error: "Project contains duplicate file paths." };
    if (typeof item.content !== "string") return { ok: false, error: "Project files must contain text." };
    const size = byteLength(item.content);
    if (size > MAX_FILE_BYTES) return { ok: false, error: "A project file exceeds the 64 KiB limit." };
    totalBytes += size;
    if (totalBytes > MAX_TOTAL_BYTES) return { ok: false, error: "Project exceeds the 512 KiB total limit." };
    seen.add(path.toLowerCase());
    files.push(Object.freeze({ path, content: item.content }));
  }

  const entry = typeof input.entry === "string" ? normalizePath(input.entry) : "index.html";
  if (!entry || !files.some(file => file.path === entry) || !entry.toLowerCase().endsWith(".html")) {
    return { ok: false, error: "Project entry must reference an included HTML file." };
  }

  return {
    ok: true,
    project: Object.freeze({
      name: typeof input.name === "string" ? input.name.trim().slice(0, 80) || "Untitled website" : "Untitled website",
      entry,
      files: Object.freeze(files),
      totalBytes
    })
  };
}

export const WEBSITE_WORKSPACE_LIMITS = Object.freeze({
  maxFiles: MAX_FILES,
  maxFileBytes: MAX_FILE_BYTES,
  maxTotalBytes: MAX_TOTAL_BYTES,
  allowedExtensions: Object.freeze([...ALLOWED_EXTENSIONS])
});
