const encoder = new TextEncoder();
export const EXECUTION_DIAGNOSTIC_LIMITS = Object.freeze({ maxStreamBytes: 1400, maxTotalBytes: 2600 });
function truncateUtf8(value, maxBytes) {
  let output = "", bytes = 0, truncated = false;
  for (const character of value) {
    const size = encoder.encode(character).byteLength;
    if (bytes + size > maxBytes) { truncated = true; break; }
    output += character; bytes += size;
  }
  return { value: output, truncated };
}
function redact(value) {
  return value
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi, "[REDACTED PRIVATE KEY]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/-]+=*/gi, "$1 [REDACTED]")
    .replace(/((?:api[_-]?key|access[_-]?(?:token|key)|refresh[_-]?token|auth(?:orization)?|client[_-]?secret|service[_-]?role[_-]?key|password|passwd|token|credential|secret|private[_-]?key|database[_-]?url|connection[_-]?string|dsn)\s*[:=]\s*)(?:\"[^\"]*\"|'[^']*'|[^\s,;]+)/gi, "$1[REDACTED]")
    .replace(/\b(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{16,})\b/g, "[REDACTED TOKEN]")
    .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[REDACTED]@")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}
function sanitizeStream(value) {
  if (typeof value !== "string" || !value) return { value: "", truncated: false };
  return truncateUtf8(redact(value), EXECUTION_DIAGNOSTIC_LIMITS.maxStreamBytes);
}
export function normalizeExecutionDiagnostics(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const stdout = sanitizeStream(value.stdout), stderr = sanitizeStream(value.stderr);
  const remainingBytes = Math.max(0, EXECUTION_DIAGNOSTIC_LIMITS.maxTotalBytes - encoder.encode(stdout.value).byteLength);
  const boundedStderr = truncateUtf8(stderr.value, remainingBytes);
  if (!stdout.value && !boundedStderr.value && value.truncated !== true) return null;
  return Object.freeze({ stdout: stdout.value, stderr: boundedStderr.value,
    truncated: value.truncated === true || stdout.truncated || stderr.truncated || boundedStderr.truncated });
}
