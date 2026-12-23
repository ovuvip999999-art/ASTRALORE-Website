export function createNodeProjectBranchName(userId, nonce, attemptId) {
  if (typeof userId !== "string" || !/^[A-Za-z0-9-]{8,128}$/.test(userId) ||
      typeof nonce !== "string" || !/^[A-Za-z0-9_-]{12,256}$/.test(nonce) ||
      typeof attemptId !== "string" || !/^[0-9a-f-]{36}$/i.test(attemptId)) {
    throw new TypeError("Node project branch identity is invalid.");
  }
  const userPart = userId.slice(0, 8);
  const noncePart = nonce.slice(0, 12);
  const attemptPart = attemptId.replace(/-/g, "").slice(0, 8);
  return "astra-project/" + userPart + "-node-" + noncePart + "-" + attemptPart;
}
const MAX_FILES = 40;
const MAX_FILE_BYTES = 40000;
const MAX_TOTAL_BYTES = 250000;
const ALLOWED_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".json", ".html", ".css", ".md", ".txt", ".yml", ".yaml"]);
const FORBIDDEN_PARTS = new Set([".git", "node_modules", ".env", ".next", "dist", "coverage", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"]);
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*[\\:*?"<>|])(?:[A-Za-z0-9_.@+-]+\/)*[A-Za-z0-9_.@+-]+$/;
const SAFE_SCRIPTS = Object.freeze({
  build: /^(?:node --check (?:src\/)?[A-Za-z0-9_.-]+\.m?js|tsc(?:\s+-p\s+tsconfig\.json|\s+--noEmit)?|vite build|next build|webpack --mode production|esbuild\s+[A-Za-z0-9_./-]+\s+--bundle(?:\s+--platform=(?:node|browser))?)$/,
  test: /^(?:node --test|vitest run|jest --runInBand)$/
});
function plainRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null));
}
function normalizePath(value) {
  if (typeof value !== "string" || value.length > 180 || !SAFE_PATH.test(value)) return null;
  const parts = value.split("/");
  if (parts.some(part => part.startsWith(".") || FORBIDDEN_PARTS.has(part.toLowerCase()))) return null;
  return ALLOWED_EXTENSIONS.has(value.slice(value.lastIndexOf(".")).toLowerCase()) ? value : null;
}
function validatePackageJson(content) {
  let pkg;
  try { pkg = JSON.parse(content); } catch { return { ok: false, error: "package.json must contain valid JSON." }; }
  if (!plainRecord(pkg) || typeof pkg.name !== "string" ||
      !/^[a-z0-9][a-z0-9._-]{0,90}$/.test(pkg.name) ||
      typeof pkg.version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version)) {
    return { ok: false, error: "package.json must include a valid package name and pinned semantic version." };
  }
  if (pkg.scripts !== undefined && !plainRecord(pkg.scripts)) return { ok: false, error: "package.json scripts must be a plain object." };
  const scripts = pkg.scripts || {};
  for (const key of Object.keys(scripts)) {
    if (!["build", "test"].includes(key) || typeof scripts[key] !== "string" || !SAFE_SCRIPTS[key].test(scripts[key])) {
      return { ok: false, error: "Only allowlisted build and test scripts are permitted in generated Node projects." };
    }
  }
  for (const key of ["dependencies", "devDependencies"]) {
    if (pkg[key] !== undefined && !plainRecord(pkg[key])) return { ok: false, error: "package.json dependencies must be plain objects." };
    for (const [name, version] of Object.entries(pkg[key] || {})) {
      if (!/^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.-]+$/i.test(name) ||
          typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version.trim())) {
        return { ok: false, error: "Dependencies must use explicit registry package versions, not mutable or remote references." };
      }
    }
  }
  return { ok: true, packageJson: pkg };
}
export function validateNodeProjectFiles(input) {
  if (!plainRecord(input) || !Array.isArray(input.files) || input.files.length < 2 || input.files.length > MAX_FILES) {
    return { ok: false, error: "A Node project must contain between 2 and 40 files." };
  }
  const seen = new Set(); let totalBytes = 0; const files = [];
  for (const item of input.files) {
    if (!plainRecord(item) || typeof item.content !== "string" || item.content.length > MAX_FILE_BYTES || item.content.includes("\0")) {
      return { ok: false, error: "A project file is invalid or exceeds the 40 KB per-file limit." };
    }
    const path = normalizePath(item.path);
    if (!path) return { ok: false, error: "A project path is unsafe or uses an unsupported file type." };
    const key = path.toLowerCase();
    if (seen.has(key)) return { ok: false, error: "Project contains duplicate file paths." };
    seen.add(key); totalBytes += new TextEncoder().encode(item.content).byteLength;
    if (totalBytes > MAX_TOTAL_BYTES) return { ok: false, error: "Project exceeds the 250 KB total source limit." };
    files.push(Object.freeze({ path, content: item.content }));
  }
  const packageFile = files.find(file => file.path === "package.json");
  if (!packageFile) return { ok: false, error: "Node projects must include package.json." };
  const checkedPackage = validatePackageJson(packageFile.content);
  if (!checkedPackage.ok) return checkedPackage;
  const entryFiles = files.filter(file => /^(?:src\/)?(?:index|server|app)\.(?:js|mjs|cjs|ts)$/.test(file.path));
  if (!entryFiles.length) return { ok: false, error: "Node projects must include a recognizable application entry file." };
  return { ok: true, project: Object.freeze({
    name: checkedPackage.packageJson.name, files: Object.freeze(files), totalBytes,
    hasBuildScript: Boolean(checkedPackage.packageJson.scripts?.build),
    hasTestScript: Boolean(checkedPackage.packageJson.scripts?.test)
  }) };
}
