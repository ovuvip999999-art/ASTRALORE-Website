const normalize = value => String(value || "").replace(/\\/g, "/").replace(/^\.?\//, "").replace(/[?#].*$/, "");

function resolveProjectPath(rawPath, files) {
  const path = normalize(rawPath);
  if (!path || /^(?:https?:|webpack:|node:|file:)/i.test(path)) return null;
  const known = files.map(file => normalize(file.path));
  const exact = known.find(candidate => candidate === path);
  if (exact) return exact;
  const suffix = known.filter(candidate => path.endsWith("/" + candidate));
  return suffix.length === 1 ? suffix[0] : null;
}

/**
 * Map common browser stack-frame formats back to project files.
 * This parses text only; it never evaluates or fetches a stack-frame URL.
 */
export function analyzeRuntimeError(detail, inputFiles = []) {
  const files = Array.isArray(inputFiles) ? inputFiles.filter(file =>
    file && typeof file.path === "string" && typeof file.content === "string"
  ) : [];
  const raw = typeof detail === "string" ? detail : String(detail?.message || "Unknown runtime error");
  const message = raw.split(/\r?\n/, 1)[0].slice(0, 1000) || "Unknown runtime error";
  const stack = raw.split(/\r?\n/).slice(1);
  const patterns = [
    /\((?:https?:\/\/[^/]+)?\/?([^():]+):(\d+):(\d+)\)\s*$/,
    /^\s*at\s+(?:https?:\/\/[^/]+)?\/?([^():]+):(\d+):(\d+)\s*$/,
    /^\s*([^():]+):(\d+):(\d+)\s*$/
  ];
  let location = null;
  for (const frame of stack) {
    if (/https?:\\/\\//i.test(frame) && !/https?:\\/\\/(?:localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0)(?::\\d+)?\\//i.test(frame)) continue;
    for (const pattern of patterns) {
      const match = frame.match(pattern);
      if (!match) continue;
      const path = resolveProjectPath(match[1], files);
      if (path) {
        location = { path, line: Number(match[2]), column: Number(match[3]), frame: frame.trim() };
        break;
      }
    }
    if (location) break;
  }
  return Object.freeze({
    schemaVersion: 1,
    code: "RUNTIME_ERROR",
    severity: "error",
    message,
    mapped: !!location,
    confidence: location ? "medium" : "low",
    path: location?.path || null,
    line: location?.line || null,
    column: location?.column || null,
    stack: Object.freeze(stack.slice(0, 20)),
    explanation: location
      ? "A browser stack frame maps to a file in this project. Open that location to inspect the failing code."
      : "The stack trace did not contain a unique project-local source location. The runtime error is recorded, but its source remains unconfirmed."
  });
}
