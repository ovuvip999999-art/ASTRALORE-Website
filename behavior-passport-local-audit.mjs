const MAX_FILES = 10000;
const MAX_BYTES = 32 * 1024 * 1024;
const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-(?:live|test)-[A-Za-z0-9_-]{16,}\b/
];
const isExternal = value => /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|data:)/i.test(value);
function normalizePath(value) {
  const parts = [];
  for (const part of String(value || "").replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (parts.length) parts.pop(); else return null; }
    else parts.push(part);
  }
  return parts.join("/");
}
function finding(severity, code, file, message) {
  return { severity, code, file: file || null, message };
}

/**
 * Read-only local preflight. It parses metadata and scans text; it never
 * evaluates project code, installs dependencies, invokes a shell, or uploads
 * source. These checks are not a substitute for the project's real test suite.
 */
export function analyzeBehaviorPassportLocalSource(input) {
  if (!input || !Array.isArray(input.files) || input.files.length < 1 || input.files.length > MAX_FILES) {
    throw new TypeError("Local audit requires between 1 and 10,000 source files.");
  }
  const files = input.files;
  const byPath = new Map();
  const findings = [];
  let totalBytes = 0;
  let jsonFiles = 0;
  let htmlFiles = 0;
  let testFiles = 0;
  let packageManifests = 0;
  let declaredScripts = 0;
  const packageNames = [];

  for (const item of files) {
    if (!item || typeof item.path !== "string" || typeof item.content !== "string" || item.content.includes("\0")) {
      findings.push(finding("fail", "INVALID_FILE", item?.path, "A source file has invalid path or text content."));
      continue;
    }
    const path = normalizePath(item.path);
    if (!path || path !== item.path.replace(/\\/g, "/")) {
      findings.push(finding("fail", "UNSAFE_PATH", item.path, "The source path is unsafe or cannot be normalized."));
      continue;
    }
    const key = path.toLowerCase();
    if (byPath.has(key)) findings.push(finding("fail", "DUPLICATE_PATH", path, "Two imported files resolve to the same path (case-insensitive)."));
    else byPath.set(key, item.content);
    totalBytes += Number.isSafeInteger(item.byteSize) && item.byteSize >= 0 ? item.byteSize : new TextEncoder().encode(item.content).byteLength;
    if (totalBytes > MAX_BYTES) {
      findings.push(finding("review", "AUDIT_BUDGET", path, "Local preflight stopped at the 32 MB text-inspection budget."));
      break;
    }
    if (/\.(?:spec|test)\.[cm]?[jt]sx?$/i.test(path) || /(^|\/)(?:tests?|__tests__)(\/|$)/i.test(path)) testFiles++;
    if (/\.json$/i.test(path)) {
      jsonFiles++;
      try {
        const parsed = JSON.parse(item.content);
        if (/(^|\/)package\.json$/i.test(path)) {
          packageManifests++;
          if (parsed && typeof parsed.name === "string") packageNames.push(parsed.name);
          const scripts = parsed?.scripts && typeof parsed.scripts === "object" && !Array.isArray(parsed.scripts) ? Object.keys(parsed.scripts) : [];
          declaredScripts += scripts.length;
        }
      } catch {
        findings.push(finding("fail", "INVALID_JSON", path, "JSON file could not be parsed."));
      }
    }
    if (/\.html?$/i.test(path)) htmlFiles++;
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.test(item.content)) {
        findings.push(finding("review", "SECRET_LIKE_VALUE", path, "A value resembles a credential or private key. The matched value is not displayed."));
        break;
      }
    }
  }

  const knownPaths = new Set([...byPath.keys()]);
  for (const [path, content] of byPath) {
    if (!/\.html?$/i.test(path)) continue;
    const refs = [...content.matchAll(/<(?:script|a)\b[^>]*\b(?:src|href)\s*=\s*["\x27]([^"\x27\s]+)["\x27]/gi), ...content.matchAll(/<link\b(?=[^>]*\brel\s*=\s*["\x27](?:stylesheet|modulepreload|preload)["\x27])[^>]*\bhref\s*=\s*["\x27]([^"\x27\s]+)["\x27]/gi)].map(match => match[1]).filter(ref => /\.(?:html?|js|mjs|css|json)(?:[?#]|$)/i.test(ref));
    for (const ref of refs) {
      if (isExternal(ref)) continue;
      const clean = ref.split(/[?#]/, 1)[0];
      if (!clean) continue;
      const resolved = normalizePath(clean.startsWith("/") ? clean.slice(1) : (path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "") + clean);
      if (resolved && !knownPaths.has(resolved.toLowerCase())) {
        findings.push(finding("fail", "MISSING_LOCAL_REFERENCE", path, "A local HTML reference does not match an imported file: " + ref.slice(0, 160)));
      }
    }
  }

  if (!testFiles && !declaredScripts) {
    findings.push(finding("review", "NO_TESTS_DISCOVERED", null, "No conventional test files or package scripts were discovered. No tests were executed."));
  } else if (!testFiles) {
    findings.push(finding("review", "NO_TEST_FILES", null, "Package scripts were found, but no conventional test files were identified by filename."));
  }
  if (!findings.length) findings.push(finding("pass", "STATIC_PREFLIGHT_OK", null, "No issues were detected by the available read-only static checks."));
  const counts = { pass: findings.filter(x => x.severity === "pass").length, review: findings.filter(x => x.severity === "review").length, fail: findings.filter(x => x.severity === "fail").length };
  return {
    format: "behavior-passport-local-preflight/v1",
    projectName: String(input.projectName || "Local project").slice(0, 120),
    generatedAt: new Date().toISOString(),
    sourceBoundary: "Local read-only inspection. Source was not uploaded, installed, or executed.",
    execution: "not-executed",
    fileCount: files.length,
    inspectedBytes: Math.min(totalBytes, MAX_BYTES),
    jsonFiles, htmlFiles, testFiles, packageManifests, declaredScripts,
    packageNames: [...new Set(packageNames)].slice(0, 100),
    counts,
    status: counts.fail ? "issues-found" : counts.review ? "review" : "passed",
    findings
  };
}

export function formatBehaviorPassportLocalPreflightMarkdown(report) {
  const lines = [
    "# Behavior Passport · Local preflight",
    "",
    "- Project: " + report.projectName,
    "- Status: " + report.status,
    "- Files: " + report.fileCount,
    "- Bytes inspected: " + report.inspectedBytes,
    "- Checks: " + report.counts.pass + " passed · " + report.counts.review + " review · " + report.counts.fail + " failed",
    "- Execution: not executed",
    "- Privacy: source stayed in the browser; no upload or dependency installation occurred.",
    "",
    "## Findings",
    ""
  ];
  for (const item of report.findings) lines.push("- [" + item.severity.toUpperCase() + "] " + item.code + (item.file ? " · " + item.file : "") + " — " + item.message);
  lines.push("", "This is a static preflight, not a substitute for running the project's own test/build commands.", "");
  return lines.join("\n");
}
