const SOURCE_EXTENSIONS = /\.(?:[cm]?js|jsx|tsx|ts)$/i;
const STYLE_EXTENSIONS = /\.css$/i;
const HTML_EXTENSIONS = /\.html?$/i;

function normalizePath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/{2,}/g, "/");
}

function locationAt(source, offset) {
  const before = source.slice(0, Math.max(0, offset));
  const lines = before.split("\n");
  return { line: lines.length, column: lines[lines.length - 1].length + 1, offset };
}

function diagnostic({ path, source, offset = 0, code, severity = "error", message, rule, delimiter }) {
  return Object.freeze({
    id: path + ":" + code + ":" + offset,
    path,
    ...locationAt(source, offset),
    code,
    rule,
    severity,
    message,
    ...(delimiter ? { delimiter } : {})
  });
}

/**
 * Lightweight, dependency-free editor diagnostics for generated project files.
 * This deliberately reports only high-confidence defects; it does not execute
 * project code or claim to replace a language server/compiler.
 */
function scanDelimiters(source, path, language) {
  const issues = [];
  const stack = [];
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  let template = false;

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];

    if (lineComment) {
      if (ch === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === "*" && next === "/") { blockComment = false; i++; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (language === "javascript" && quote !== "`" && ch === "\n") {
        issues.push(diagnostic({
          path, source, offset: i, code: "UNTERMINATED_STRING", delimiter: quote,
          rule: language + "/terminated-string",
          message: "This string literal reaches a line break before its closing quote."
        }));
        quote = null;
        escaped = false;
        continue;
      }
      if (ch === quote) { quote = null; template = false; }
      continue;
    }
    if (language === "javascript" && ch === "/" && next === "/") { lineComment = true; i++; continue; }
    if (language === "javascript" && ch === "/" && next === "*") { blockComment = true; i++; continue; }
    if (language === "css" && ch === "/" && next === "*") { blockComment = true; i++; continue; }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === "`") { quote = ch; template = true; continue; }

    if (ch === "(" || ch === "[" || ch === "{") {
      stack.push({ ch, offset: i });
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      const expected = ch === ")" ? "(" : ch === "]" ? "[" : "{";
      const opening = stack[stack.length - 1];
      if (!opening || opening.ch !== expected) {
        issues.push(diagnostic({
          path, source, offset: i, code: "MISMATCHED_DELIMITER",
          rule: language + "/balanced-delimiters",
          message: "Unexpected closing '" + ch + "'. Check the surrounding " + language + " syntax."
        }));
      } else {
        stack.pop();
      }
    }
  }

  if (quote) {
    issues.push(diagnostic({
      path, source, offset: source.length, code: "UNTERMINATED_STRING", delimiter: quote,
      rule: language + "/terminated-string",
      message: "A string or template literal is not terminated."
    }));
  }
  if (blockComment) {
    issues.push(diagnostic({
      path, source, offset: source.length, code: "UNTERMINATED_COMMENT",
      rule: language + "/terminated-comment",
      message: "A block comment is not terminated."
    }));
  }
  for (const opening of stack) {
    issues.push(diagnostic({
      path, source, offset: opening.offset, code: "UNCLOSED_DELIMITER", delimiter: opening.ch,
      rule: language + "/balanced-delimiters",
      message: "Opening '" + opening.ch + "' has no matching closing delimiter."
    }));
  }
  return issues;
}

function scanHtml(files, htmlEntries) {
  const issues = [];
  const declared = new Set();

  for (const [path, source] of htmlEntries) {
    const documentIds = new Set();
    for (const match of source.matchAll(/\bid\s*=\s*(["'])(.*?)\1/gi)) {
      const id = match[2];
      const offset = match.index + match[0].indexOf(match[2]);
      if (documentIds.has(id)) {
        issues.push(diagnostic({
          path, source, offset, code: "DUPLICATE_HTML_ID",
          rule: "html/unique-id",
          message: "The id '" + id + "' is duplicated in this HTML document; IDs must be unique within a document."
        }));
      }
      documentIds.add(id);
      declared.add(id);
    }
  }

  for (const [path, source] of files) {
    if (!SOURCE_EXTENSIONS.test(path)) continue;
    for (const match of source.matchAll(/(?:getElementById\s*\(\s*["']([^"']+)["']\s*\)|querySelector(?:All)?\s*\(\s*["']#([\w-]+)["']\s*\))/g)) {
      const id = match[1] || match[2];
      if (!declared.has(id)) {
        issues.push(diagnostic({
          path, source, offset: match.index, code: "MISSING_DOM_TARGET",
          rule: "dom/target-exists",
          severity: "warning",
          message: "The selector targets #" + id + ", but no matching id was found in the supplied HTML files."
        }));
      }
    }
  }
  return issues;
}

function scanLocalReferences(files, htmlEntries) {
  const issues = [];
  const known = new Set(files.map(([path]) => path));
  for (const [path, source] of htmlEntries) {
    const base = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
    const refs = [
      ...source.matchAll(/<(?:script|link)\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi),
      ...source.matchAll(/<link\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi)
    ];
    for (const match of refs) {
      const raw = match[1].split(/[?#]/, 1)[0];
      if (!raw || /^(?:[a-z]+:|\/\/|#|data:|blob:)/i.test(raw)) continue;
      const parts = ((raw.startsWith("/") ? "" : base) + raw).split("/");
      const normalized = [];
      for (const part of parts) {
        if (!part || part === ".") continue;
        if (part === "..") normalized.pop();
        else normalized.push(part);
      }
      const target = normalized.join("/");
      if (!known.has(target)) {
        issues.push(diagnostic({
          path, source, offset: match.index, code: "MISSING_LOCAL_ASSET",
          rule: "project/local-reference-exists",
          message: "The local file reference '" + raw + "' does not match a supplied project file."
        }));
      }
    }
  }
  return issues;
}


const IMPORT_SPECIFIERS = [
  /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g
];
const SOURCE_CANDIDATES = [".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".json", ".css", ".svg"];
const BROWSER_UNSUPPORTED_BUILTINS = new Set([
  "assert", "buffer", "child_process", "crypto", "fs", "http", "https",
  "module", "os", "path", "process", "stream", "url", "util", "worker_threads"
]);

function normalizeImportPath(value) {
  const parts = [];
  for (const part of value.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function scanImports(files) {
  const issues = [];
  const known = new Set(files.map(([path]) => path));
  const manifests = files.filter(([path]) => path === "package.json");
  let dependencies = null;
  if (manifests.length) {
    try {
      const manifest = JSON.parse(manifests[0][1]);
      dependencies = new Set([
        ...Object.keys(manifest.dependencies || {}),
        ...Object.keys(manifest.devDependencies || {}),
        ...Object.keys(manifest.peerDependencies || {}),
        ...Object.keys(manifest.optionalDependencies || {})
      ]);
    } catch {
      issues.push(diagnostic({
        path: "package.json", source: manifests[0][1], offset: 0,
        code: "INVALID_PACKAGE_MANIFEST", rule: "dependencies/valid-manifest",
        message: "package.json is not valid JSON, so project dependencies cannot be checked."
      }));
    }
  }

  for (const [path, source] of files) {
    if (!SOURCE_EXTENSIONS.test(path)) continue;
    const seen = new Set();
    for (const pattern of IMPORT_SPECIFIERS) {
      pattern.lastIndex = 0;
      for (const match of source.matchAll(pattern)) {
        const specifier = match[1];
        if (!specifier || seen.has(match.index + ":" + specifier)) continue;
        seen.add(match.index + ":" + specifier);
        if (/^(?:https?:|data:|blob:|#)/i.test(specifier)) continue;

        if (specifier.startsWith(".") || specifier.startsWith("/")) {
          const base = specifier.startsWith("/")
            ? specifier.slice(1)
            : path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) + specifier : specifier;
          const normalized = normalizeImportPath(base);
          const candidates = [normalized, ...SOURCE_CANDIDATES.map(ext => normalized + ext)];
          if (!/\.[a-z0-9]+$/i.test(normalized)) {
            candidates.push(...SOURCE_CANDIDATES.map(ext => normalized + "/index" + ext));
          }
          if (!candidates.some(candidate => known.has(candidate))) {
            issues.push(diagnostic({
              path, source, offset: match.index, code: "UNRESOLVED_LOCAL_IMPORT",
              rule: "modules/local-import-resolves",
              message: "Cannot resolve local import '" + specifier + "' from this project."
            }));
          }
          continue;
        }

        const packageName = specifier.startsWith("@")
          ? specifier.split("/").slice(0, 2).join("/")
          : specifier.split("/")[0];
        const bareName = specifier.startsWith("node:")
          ? specifier.slice(5)
          : packageName;
        if (specifier.startsWith("node:") || BROWSER_UNSUPPORTED_BUILTINS.has(bareName)) {
          issues.push(diagnostic({
            path, source, offset: match.index, code: "NODE_BUILTIN_IN_BROWSER",
            rule: "modules/browser-compatible-import",
            message: "The Node.js built-in '" + specifier + "' is not available in the browser preview."
          }));
        } else if (dependencies && !dependencies.has(packageName)) {
          issues.push(diagnostic({
            path, source, offset: match.index, code: "UNDECLARED_DEPENDENCY",
            rule: "dependencies/declared",
            message: "The package '" + packageName + "' is imported but is not declared in package.json."
          }));
        } else if (!dependencies) {
          issues.push(diagnostic({
            path, source, offset: match.index, code: "DEPENDENCY_MANIFEST_MISSING",
            severity: "warning",
            rule: "dependencies/manifest-present",
            message: "Cannot verify package '" + packageName + "' because this project has no package.json dependency manifest."
          }));
        }
      }
    }
  }
  return issues;
}

export function analyzeProjectDiagnostics(inputFiles) {
  const files = (Array.isArray(inputFiles) ? inputFiles : [])
    .filter(file => file && typeof file.path === "string" && typeof file.content === "string")
    .map(file => [normalizePath(file.path), file.content])
    .filter(([path]) => path && !path.startsWith("/") && !path.split("/").includes(".."));
  const htmlEntries = files.filter(([path]) => HTML_EXTENSIONS.test(path));
  const issues = [];

  for (const [path, source] of files) {
    if (SOURCE_EXTENSIONS.test(path)) issues.push(...scanDelimiters(source, path, "javascript"));
    else if (STYLE_EXTENSIONS.test(path)) issues.push(...scanDelimiters(source, path, "css"));
  }
  issues.push(...scanHtml(files, htmlEntries));
  issues.push(...scanLocalReferences(files, htmlEntries));
  issues.push(...scanImports(files));

  const rank = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => rank[a.severity] - rank[b.severity] || a.path.localeCompare(b.path) || a.offset - b.offset);
  const counts = issues.reduce((result, issue) => {
    result[issue.severity] = (result[issue.severity] || 0) + 1;
    return result;
  }, { error: 0, warning: 0, info: 0 });

  return Object.freeze({
    schemaVersion: 1,
    analyzedFiles: files.length,
    issueCount: issues.length,
    counts: Object.freeze(counts),
    diagnostics: Object.freeze(issues),
    engine: "ASTRA lightweight static diagnostics",
    limitations: "High-confidence source checks only. This is not a TypeScript/ESLint language server, does not execute project code, and cannot prove runtime correctness."
  });
}
