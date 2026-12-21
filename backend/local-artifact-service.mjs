const MAX_FILES = 40;
const MAX_FILE_CHARS = 40000;
const MAX_TOTAL_CHARS = 250000;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*[\\:*?"<>|])(?:[A-Za-z0-9_.@+-]+\/)*[A-Za-z0-9_.@+-]+$/;
const TYPES = Object.freeze({
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript",
  ".ts": "text/typescript", ".tsx": "text/typescript", ".jsx": "text/javascript",
  ".json": "application/json", ".svg": "image/svg+xml", ".txt": "text/plain",
  ".md": "text/markdown", ".py": "text/x-python", ".sql": "application/sql",
  ".csv": "text/csv", ".xml": "application/xml", ".yml": "text/yaml",
  ".yaml": "text/yaml", ".toml": "application/toml"
});

function extension(path) {
  const index = path.lastIndexOf(".");
  return index < 0 ? "" : path.slice(index).toLowerCase();
}
function validateHtml(content) {
  if ((content.match(/<script\b/gi) || []).length !== (content.match(/<\/script\s*>/gi) || []).length ||
      /<script\b(?![^>]*\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))[^>]*>/i.test(content) ||
      /\son[a-z]+\s*=/i.test(content) ||
      /(?:href|src)\s*=\s*(?:"\s*javascript:|'\s*javascript:|javascript:[^\s>]+)/i.test(content)) {
    throw new TypeError("HTML contains inline executable code, event handlers, or javascript: URLs.");
  }
}
function validateCsv(content) {
  const rows = content.replace(/\r/g, "").split("\n").filter(Boolean);
  if (rows.length < 2) return;
  const columns = row => {
    let count = 1, quoted = false;
    for (let i = 0; i < row.length; i++) {
      if (row[i] === '"' && row[i + 1] === '"' && quoted) i++;
      else if (row[i] === '"') quoted = !quoted;
      else if (row[i] === "," && !quoted) count++;
    }
    if (quoted) throw new TypeError("CSV contains an unterminated quoted field.");
    return count;
  };
  const expected = columns(rows[0]);
  if (rows.some(row => columns(row) !== expected)) throw new TypeError("CSV rows do not have a consistent number of columns.");
}

/**
 * Validates self-contained text/source artifacts without running generated code.
 * Optional formatters/linters may be injected by a trusted isolated runner.
 */
export function createLocalArtifactService({ formatters = {}, validators = {} } = {}) {
  return Object.freeze({
    async create({ request, files } = {}) {
      if (typeof request !== "string" || !request.trim() || request.length > 4000) {
        throw new TypeError("Artifact request is invalid.");
      }
      if (!Array.isArray(files) || files.length < 1 || files.length > MAX_FILES) {
        throw new TypeError("Artifact must contain between 1 and 40 files.");
      }
      const seen = new Set();
      let total = 0;
      const warnings = [];
      const output = [];
      for (const input of files) {
        if (!input || typeof input !== "object" || Array.isArray(input) ||
            typeof input.path !== "string" || !SAFE_PATH.test(input.path) ||
            input.path.length > 180 || input.path.split("/").some(part => part.startsWith(".") && part !== ".well-known") ||
            typeof input.content !== "string" || input.content.length > MAX_FILE_CHARS || input.content.includes("\0") ||
            seen.has(input.path)) throw new TypeError("Artifact contains an unsafe, duplicate, unsupported, or oversized file.");
        const ext = extension(input.path);
        if (!Object.hasOwn(TYPES, ext)) throw new TypeError("Unsupported text artifact type: " + (ext || "no extension"));
        seen.add(input.path);
        let content = input.content;
        if (ext === ".json") { try { JSON.parse(content); } catch { throw new TypeError("JSON file is not valid JSON: " + input.path); } }
        if (ext === ".html") validateHtml(content);
        if (ext === ".csv") validateCsv(content);
        if (ext === ".svg" && /<script\b|\son[a-z]+\s*=|(?:href|src)\s*=\s*["'](?:https?:|\/\/|javascript:)/i.test(content)) {
          throw new TypeError("SVG contains active or remote content: " + input.path);
        }
        const formatter = formatters[ext];
        if (typeof formatter === "function") {
          const formatted = await formatter(content, { path: input.path });
          if (typeof formatted !== "string" || formatted.length > MAX_FILE_CHARS) throw new TypeError("Formatter returned invalid output for " + input.path);
          content = formatted;
        }
        const validator = validators[ext];
        if (typeof validator === "function") {
          const result = await validator(content, { path: input.path });
          if (result === false || result?.ok === false) throw new TypeError(result?.error || "Validation failed for " + input.path);
          if (Array.isArray(result?.warnings)) warnings.push(...result.warnings.map(message => ({ file: input.path, message: String(message).slice(0, 240) })));
        }
        total += content.length;
        output.push(Object.freeze({ path: input.path, content, mimeType: TYPES[ext] }));
      }
      if (total > MAX_TOTAL_CHARS) throw new RangeError("Artifact exceeds the 250 KB total text limit.");
      return Object.freeze({
        ok: true, mode: "local-artifact-source-only", execution: "not-executed",
        artifact: Object.freeze({
          name: "astra-local-artifact",
          files: output,
          summary: Object.freeze({ fileCount: output.length, totalCharacters: total }),
          warnings
        })
      });
    }
  });
}

export const LOCAL_ARTIFACT_MIME_TYPES = TYPES;
