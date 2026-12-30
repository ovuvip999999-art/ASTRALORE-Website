import { spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const outDir = path.join(root, "behavior-passport-report");
await mkdir(outDir, { recursive: true });
const results = [];
const startedAt = new Date().toISOString();
const timeoutMs = 12 * 60 * 1000;
const ignored = new Set([".git", "node_modules", "vendor", "dist", "build", "coverage", ".next", ".venv", "venv"]);

function diagnose(output, status) {
  if (status === "timed_out") return "The command exceeded its 12-minute limit. Check for hanging tests, unavailable services, or long-running builds.";
  if (/Cannot find module|Module not found|ERR_MODULE_NOT_FOUND/i.test(output)) return "A required package or import could not be resolved. Check dependency declarations, lockfile consistency, and import paths.";
  if (/command not found|not recognized as an internal or external command/i.test(output)) return "A required command-line tool is missing from the runner image or project setup.";
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed/i.test(output)) return "A test appears to depend on an external service or network endpoint that was unavailable in the isolated runner.";
  if (/AssertionError|Assertion failed|Expected .* to (?:equal|deepEqual|strictEqual)|expect\(/i.test(output)) return "A test assertion failed. Inspect the expected and actual values in the log.";
  if (/TS\d{4}:|Type error:/i.test(output)) return "A TypeScript type-checking error was reported. Review the referenced file and diagnostic code.";
  if (/ESLint|eslint/i.test(output)) return "A lint rule was reported. Review the first lint diagnostic and the configured rule.";
  if (/permission denied|EACCES/i.test(output)) return "The command encountered a permission restriction in the hosted runner.";
  if (status === "failed") return "The command exited unsuccessfully. Review the captured output; automatic triage could not confidently classify the cause.";
  return "No common failure signature was detected.";
}
function record(name, status, detail, durationMs = 0) {
  const raw = String(detail || "");
  const output = raw.slice(-50000);
  const read = pattern => Number(raw.match(pattern)?.[1] || 0);
  const testSummary = {
    total: read(/(?:ℹ\s+tests|#\s*tests)\s+(\d+)/i),
    passed: read(/(?:ℹ\s+pass|#\s*pass)\s+(\d+)/i),
    failed: read(/(?:ℹ\s+fail|#\s*fail)\s+(\d+)/i),
    skipped: read(/(?:ℹ\s+skipped|#\s*skipped)\s+(\d+)/i)
  };
  results.push({ name, status, detail: output, diagnosis: diagnose(output, status), durationMs,
    ...(testSummary.total ? { testSummary } : {}) });
}
function run(name, command, args, options = {}) {
  const start = Date.now();
  const result = spawnSync(command, args, {
    cwd: options.cwd || root,
    encoding: "utf8",
    timeout: options.timeoutMs || timeoutMs,
    env: { ...process.env, CI: "true", FORCE_COLOR: "0" },
    maxBuffer: 8 * 1024 * 1024,
    shell: false
  });
  const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
  const status = result.error ? (result.error.code === "ETIMEDOUT" ? "timed_out" : "failed") : result.status === 0 ? "passed" : "failed";
  record(name, status, output || (result.error?.message ?? "Command completed without output."), Date.now() - start);
  return status === "passed";
}
function has(file) { return existsSync(path.join(root, file)); }
async function json(file) { try { return JSON.parse(await readFile(path.join(root, file), "utf8")); } catch { return null; } }
async function findFiles(dir = root, found = []) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    if (entry.isDirectory() && !ignored.has(entry.name)) await findFiles(path.join(dir, entry.name), found);
    else if (entry.isFile()) found.push(path.relative(root, path.join(dir, entry.name)).replaceAll(path.sep, "/"));
  }
  return found;
}

const pkg = await json("package.json");
const lock = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"].find(has);
const packageManager = lock === "pnpm-lock.yaml" ? "pnpm" : lock === "yarn.lock" ? "yarn" : "npm";
let runnable = 0;

if (pkg) {
  const scripts = pkg.scripts || {};
  const installArgs = packageManager === "npm"
    ? (has("package-lock.json") ? ["ci", "--no-audit", "--no-fund"] : ["install", "--no-package-lock", "--no-audit", "--no-fund"])
    : packageManager === "pnpm" ? ["pnpm", "install", "--frozen-lockfile"] : ["yarn", "install", "--immutable"];
  const installCommand = packageManager === "npm" ? "npm" : "corepack";
  const dependenciesReady = run("Dependency installation", installCommand, installArgs);
  if (!dependenciesReady) record("Dependency readiness", "skipped", "Project scripts were not run because dependency installation failed.");
  const scriptsToRun = [
    ["Tests", "test"],
    ["Build", "build"],
    ["Type checking", "typecheck"],
    ["Lint", "lint"],
    ["Browser / end-to-end tests", "test:e2e"]
  ];
  let hasTestScript = false;
  for (const [label, key] of scriptsToRun) {
    if (typeof scripts[key] !== "string" || !scripts[key].trim()) continue;
    if (key === "test") hasTestScript = true;
    runnable++;
    if (!dependenciesReady) { record(label, "skipped", "Skipped because dependencies could not be installed."); continue; }
    const command = packageManager === "npm" ? "npm" : "corepack";
    const args = packageManager === "npm" ? ["run", key] : [packageManager, "run", key];
    run(label, command, args);
  }
  if (!hasTestScript && dependenciesReady) {
    const files = await findFiles();
  const nodeTests = files.filter(f => /(?:^|\/)(?:test|tests|__tests__|spec)(?:\/|\.)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f));
    if (nodeTests.length) {
      runnable++;
      run("Discovered Node.js test files", "node", ["--test", "--test-reporter=spec", ...nodeTests.slice(0, 500)]);
    }
  }
} else {
  record("JavaScript project discovery", "skipped", "No package.json was found.");
  const files = await findFiles();
  const nodeTests = files.filter(f => /(?:^|\/)(?:test|tests|__tests__|spec)(?:\/|\.)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f));
  if (nodeTests.length) {
    runnable++;
    run("Discovered Node.js test files", "node", ["--test", "--test-reporter=spec", ...nodeTests.slice(0, 500)]);
  }
}

if (has("go.mod")) { runnable++; run("Go tests", "go", ["test", "./..."]); }
if (has("Cargo.toml")) { runnable++; run("Rust tests", "cargo", ["test"]); }
if (has("pyproject.toml") || has("pytest.ini") || has("setup.cfg")) {
  runnable++;
  run("Python tests", "python", ["-m", "pytest", "-q"]);
}
if (has("pom.xml") && has("mvnw")) { runnable++; run("Maven tests", "./mvnw", ["test"]); }
if (has("build.gradle") || has("build.gradle.kts")) {
  if (has("gradlew")) { runnable++; run("Gradle tests", "./gradlew", ["test"]); }
  else record("Gradle tests", "skipped", "Gradle build detected but no Gradle wrapper is present; no global Gradle version was assumed.");
}
if (runnable === 0) record("Test discovery", "skipped", "No supported runnable test/build scripts or recognised Go, Rust, Python, Maven, or Gradle test project were found. This is not a pass.");

const report = {
  schema: "behavior-passport-test-report/v1",
  project: process.env.GITHUB_REPOSITORY || path.basename(root),
  ref: process.env.GITHUB_REF_NAME || "manual",
  commit: process.env.GITHUB_SHA || null,
  startedAt,
  completedAt: new Date().toISOString(),
  runner: "GitHub-hosted ephemeral ubuntu-latest",
  safety: {
    permissions: "contents:read",
    repositoryCredentialsPersisted: false,
    repositorySecretsExposed: false,
    productionDeployments: false,
    note: "Project-defined test commands execute project code in an ephemeral hosted runner. No repository secrets are passed to the job. Treat untrusted repositories as executable code."
  },
  discovered: { packageManager: pkg ? packageManager : null, lockfile: lock || null, scripts: pkg?.scripts || {} },
  counts: {
    passed: results.filter(x => x.status === "passed").length,
    failed: results.filter(x => x.status === "failed").length,
    timedOut: results.filter(x => x.status === "timed_out").length,
    skipped: results.filter(x => x.status === "skipped").length,
    testCases: {
      total: results.reduce((sum, x) => sum + (x.testSummary?.total || 0), 0),
      passed: results.reduce((sum, x) => sum + (x.testSummary?.passed || 0), 0),
      failed: results.reduce((sum, x) => sum + (x.testSummary?.failed || 0), 0),
      skipped: results.reduce((sum, x) => sum + (x.testSummary?.skipped || 0), 0)
    }
  },
  results
};
const markdown = [
  "# Behavior Passport · Automated Test Report",
  "",
  `- Project: ${report.project}`,
  `- Ref: ${report.ref}`,
  `- Commit: ${report.commit || "not supplied"}`,
  `- Completed: ${report.completedAt}`,
  `- Runner: ${report.runner}`,
  "",
  "## Results",
  "",
  `- Passed: ${report.counts.passed}`,
  `- Failed: ${report.counts.failed}`,
  `- Timed out: ${report.counts.timedOut}`,
  `- Skipped: ${report.counts.skipped}`,
  `- Test cases: ${report.counts.testCases.total} total · ${report.counts.testCases.passed} passed · ${report.counts.testCases.failed} failed · ${report.counts.testCases.skipped} skipped`,
  "",
  ...results.flatMap(x => [`### ${x.status.toUpperCase()} · ${x.name}`, "", `**Automatic triage:** ${x.diagnosis}`, "", x.detail ? " ```text\n" + x.detail.slice(-12000) + "\n```" : "No output.", ""]),
  "## Safety and coverage",
  "",
  "Project test/build commands run in an ephemeral GitHub-hosted runner with read-only repository permissions and no repository secrets.",
  "This report covers only discovered and executed checks. Skipped checks are not passes; passing tests do not prove the absence of defects.",
  "Project-defined test commands execute project code. Do not use this runner for repositories you do not trust."
].join("\n");
await writeFile(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
await writeFile(path.join(outDir, "report.md"), markdown);
await writeFile(path.join(outDir, "test-logs.txt"), results.map(x => `===== ${x.status.toUpperCase()} · ${x.name} =====\n${x.diagnosis}\n${x.detail}`).join("\n\n"));
console.log(markdown);
if (report.counts.failed || report.counts.timedOut) process.exitCode = 1;
