const MAX_FILES = 40;
const MAX_FILE_CHARS = 40000;
const MAX_TOTAL_CHARS = 250000;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*[\\:*?"<>|])(?:[A-Za-z0-9_.@+-]+\/)*[A-Za-z0-9_.@+-]+$/;
const ALLOWED_EXTENSIONS = new Set([".html", ".css", ".js", ".mjs", ".json", ".svg", ".txt", ".md"]);

function plainRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null));
}
function extension(path) {
  const index = path.lastIndexOf(".");
  return index < 0 ? "" : path.slice(index).toLowerCase();
}
function normalizePath(path) {
  if (typeof path !== "string" || path.length > 180 || !SAFE_PATH.test(path) ||
      path.split("/").some(part => part.startsWith(".") && part !== ".well-known")) {
    throw new TypeError("Project contains an unsafe file path.");
  }
  if (!ALLOWED_EXTENSIONS.has(extension(path))) throw new TypeError("Project contains an unsupported file type: " + path);
  return path;
}
function localReferenceExists(reference, files) {
  if (!reference || /^(?:[a-z]+:|\/\/|#|data:)/i.test(reference)) return true;
  const clean = reference.split(/[?#]/, 1)[0];
  if (!clean) return true;
  return files.has(clean.replace(/^\.\//, ""));
}

/**
 * Restricted static-project staging. This module never evaluates or executes
 * generated JavaScript, shell commands, package scripts, or build plugins.
 */
export function createRestrictedStaticProjectRunner() {
  return Object.freeze({
    stage(manifest) {
      if (!plainRecord(manifest) || !Array.isArray(manifest.files) ||
          manifest.files.length < 1 || manifest.files.length > MAX_FILES) {
        throw new TypeError("Static project manifest is invalid.");
      }
      const seen = new Set();
      let total = 0;
      const files = manifest.files.map(file => {
        if (!plainRecord(file) || typeof file.content !== "string" ||
            file.content.length > MAX_FILE_CHARS || file.content.includes("\0")) {
          throw new TypeError("Project file content is invalid or too large.");
        }
        const path = normalizePath(file.path);
        if (seen.has(path)) throw new TypeError("Project contains a duplicate path.");
        seen.add(path);
        total += file.content.length;
        return Object.freeze({ path, content: file.content });
      });
      if (total > MAX_TOTAL_CHARS) throw new TypeError("Static project exceeds the total size limit.");
      const fileMap = new Map(files.map(file => [file.path, file.content]));
      const warnings = [];
      for (const file of files) {
        if (extension(file.path) !== ".html") continue;
        const html = file.content;
        if ((html.match(/<script\b/gi) || []).length !== (html.match(/<\/script\s*>/gi) || []).length ||
            /<script\b(?![^>]*\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))[^>]*>/i.test(html) ||
            /<script\b[^>]*\bsrc\s*=\s*(?:"(?:https?:)?\/\/[^"]*"|'(?:https?:)?\/\/[^']*'|(?:https?:)?\/\/[^\s>]+)/i.test(html) ||
            /\son[a-z]+\s*=/i.test(html) ||
            /(?:href|src)\s*=\s*(?:"\s*javascript:|'\s*javascript:|javascript:[^\s>]+)/i.test(html)) {
          throw new TypeError("Static HTML contains inline executable code, remote scripts, or event handlers.");
        }
        const refs = [...html.matchAll(/\b(?:src|href)\s*=\s*["']([^"'\s]+)["']/gi)].map(match => match[1]);
        for (const ref of refs) {
          if (/^(?:https?:|mailto:|tel:|#|data:|\/\/)/i.test(ref)) {
            if (/^https?:/i.test(ref) && /\.(?:js|mjs)(?:[?#]|$)/i.test(ref)) {
              throw new TypeError("Remote executable scripts are not allowed in static projects.");
            }
            continue;
          }
          const base = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/") + 1) : "";
          const resolved = ref.startsWith("/") ? ref.slice(1) : base + ref;
          if (!localReferenceExists(resolved, new Set(fileMap.keys()))) {
            warnings.push({ file: file.path, reference: ref, message: "Local reference was not found." });
          }
        }
      }
      const entry = fileMap.has("index.html") ? "index.html" :
        files.find(file => extension(file.path) === ".html")?.path || null;
      return Object.freeze({
        ok: true,
        mode: "static-source-only",
        execution: "not-executed",
        entry,
        files,
        warnings,
        summary: { fileCount: files.length, totalCharacters: total }
      });
    }
  });
}
