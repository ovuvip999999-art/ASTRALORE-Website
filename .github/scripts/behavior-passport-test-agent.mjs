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
  if (status === "review") return "The dependency audit found lower-severity advisories. Review the package names, affected versions and available fixes in the report.";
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
const allFiles = await findFiles();
let runnable = 0;
let testsDetected = false;

if (pkg) {
  const scripts = pkg.scripts || {};
  const installArgs = packageManager === "npm"
    ? (has("package-lock.json") ? ["ci", "--no-audit", "--no-fund"] : ["install", "--no-package-lock", "--no-audit", "--no-fund"])
    : packageManager === "pnpm" ? ["pnpm", "install", "--frozen-lockfile"] : (Number(String(pkg.packageManager || "").match(/^yarn@(\d+)/)?.[1] || 1) >= 2 ? ["yarn", "install", "--immutable"] : ["yarn", "install", "--frozen-lockfile"]);
  const installCommand = packageManager === "npm" ? "npm" : "corepack";
  const dependenciesReady = run("Dependency installation", installCommand, installArgs);
  if (!dependenciesReady) record("Dependency readiness", "skipped", "Project scripts were not run because dependency installation failed.");

  const scriptEntries = Object.entries(scripts)
    .filter(([key, value]) => typeof value === "string" && value.trim() &&
      /^(?:test(?::[a-z0-9._:-]+)?|build(?::[a-z0-9._:-]+)?|lint(?::[a-z0-9._:-]+)?|typecheck|type-check|check|validate|security(?::[a-z0-9._:-]+)?|audit|a11y|accessibility|format:check)$/i.test(key) &&
      !/(?:watch|dev|serve|storybook|fix|write)/i.test(key))
    .sort(([a], [b]) => {
      const rank = key => /^test(?::(?:e2e|browser))?$/i.test(key) ? 0 : /^test/i.test(key) ? 1 :
        /e2e|browser/i.test(key) ? 2 : /^build/i.test(key) ? 3 : /^type-?check$/i.test(key) ? 4 :
        /^lint/i.test(key) ? 5 : 6;
      return rank(a) - rank(b) || a.localeCompare(b);
    });
  const hasTestScript = scriptEntries.some(([key]) => /^test(?:[:_-]|$)/i.test(key));
  testsDetected = hasTestScript;
  const hasPlaywrightConfig = allFiles.some(f => /playwright\.config\./i.test(f));
  const browserScripts = scriptEntries.filter(([key]) => /e2e|browser/i.test(key) || (hasPlaywrightConfig && /^test/i.test(key)));
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}), ...(pkg.optionalDependencies || {}) };
  let browserReady = true;
  if (dependenciesReady && browserScripts.length && (deps.playwright || deps["@playwright/test"] || allFiles.some(f => /playwright\.config\./i.test(f)))) {
    browserReady = run("Install Playwright Chromium", "npx", ["playwright", "install", "--with-deps", "chromium"], { timeoutMs: 10 * 60 * 1000 });
  }
  if (dependenciesReady && browserScripts.length && deps.cypress) {
    browserReady = run("Verify Cypress browser runtime", "npx", ["cypress", "verify"]) && browserReady;
  }
  for (const [key] of scriptEntries) {
    runnable++;
    const label = /e2e|browser/i.test(key) ? "Browser / end-to-end checks (" + key + ")" :
      /^test/i.test(key) ? "Project tests (" + key + ")" :
      /^build/i.test(key) ? "Build (" + key + ")" :
      /^lint/i.test(key) ? "Lint (" + key + ")" :
      /^security|audit/i.test(key) ? "Security check (" + key + ")" : "Quality check (" + key + ")";
    if (!dependenciesReady) { record(label, "skipped", "Skipped because dependency installation failed."); continue; }
    if (/e2e|browser/i.test(key) && !browserReady) { record(label, "skipped", "Skipped because the configured browser runtime could not be installed or verified."); continue; }
    const command = packageManager === "npm" ? "npm" : "corepack";
    const args = packageManager === "npm" ? ["run", key] : [packageManager, "run", key];
    run(label, command, args);
  }
  if (!hasTestScript && dependenciesReady) {
    const nodeTests = allFiles.filter(f => /(?:^|\/)(?:test|tests|__tests__|spec)(?:\/|\.)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f));
    if (nodeTests.length) {
      testsDetected = true;
      runnable++;
      run("Discovered Node.js test files", "node", ["--test", "--test-reporter=spec", ...nodeTests.slice(0, 500)]);
    }
  }
  if (packageManager === "npm" && has("package-lock.json")) {
    const startAudit = Date.now();
    const audit = spawnSync("npm", ["audit", "--json"], {
      cwd: root, encoding: "utf8", timeout: 5 * 60 * 1000,
      env: { ...process.env, CI: "true", FORCE_COLOR: "0" }, maxBuffer: 8 * 1024 * 1024, shell: false
    });
    const auditOutput = [audit.stdout, audit.stderr].filter(Boolean).join("\n");
    let auditData = {};
    try { auditData = JSON.parse(audit.stdout || "{}"); } catch {}
    const vulnerabilities = auditData.metadata?.vulnerabilities || {};
    const highCritical = (vulnerabilities.high || 0) + (vulnerabilities.critical || 0);
    const moderateLow = (vulnerabilities.moderate || 0) + (vulnerabilities.low || 0);
    const auditStatus = audit.error ? (audit.error.code === "ETIMEDOUT" ? "timed_out" : "failed") :
      highCritical ? "failed" : moderateLow ? "review" : audit.status === 0 ? "passed" : "failed";
    record("npm dependency vulnerability audit", auditStatus,
      JSON.stringify({ vulnerabilities, advisories: Array.isArray(auditData.vulnerabilities) ? auditData.vulnerabilities.length : undefined, output: auditOutput.slice(-12000) }),
      Date.now() - startAudit);
  }
} else {
  record("JavaScript project discovery", "skipped", "No package.json was found.");
  const nodeTests = allFiles.filter(f => /(?:^|\/)(?:test|tests|__tests__|spec)(?:\/|\.)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(f));
  if (nodeTests.length) {
    runnable++;
    run("Discovered Node.js test files", "node", ["--test", "--test-reporter=spec", ...nodeTests.slice(0, 500)]);
  }
}

if (has("go.mod")) { testsDetected = true; runnable++; run("Go tests", "go", ["test", "./..."]); }
if (has("Cargo.toml")) { testsDetected = true; runnable++; run("Rust tests", "cargo", ["test"]); }
if (has("pyproject.toml") || has("pytest.ini") || has("setup.cfg") || has("requirements.txt")) {
  testsDetected = true;
  const requirements = allFiles.find(f => f === "requirements.txt" || f.endsWith("/requirements.txt"));
  const installed = run("Python test dependencies", "python", requirements ? ["-m", "pip", "install", "-r", requirements] : ["-m", "pip", "install", "pytest"]);
  runnable++;
  if (installed) run("Python tests", "python", ["-m", "pytest", "-q"]);
  else record("Python tests", "skipped", "Skipped because Python test dependencies could not be installed.");
}
if (has("pom.xml") && has("mvnw")) { testsDetected = true; runnable++; run("Maven tests", "./mvnw", ["test"]); }
if (has("build.gradle") || has("build.gradle.kts")) {
  if (has("gradlew")) { testsDetected = true; runnable++; run("Gradle tests", "./gradlew", ["test"]); }
  else record("Gradle tests", "skipped", "Gradle build detected but no Gradle wrapper is present; no global Gradle version was assumed.");
}
const dotnetProject = allFiles.find(f => /\.sln$|\.csproj$/i.test(f));
if (dotnetProject) { testsDetected = true; runnable++; run(".NET tests", "dotnet", ["test", dotnetProject, "--nologo"]); }
if (!testsDetected) record("Test discovery", "skipped", "No runnable test suite was detected. Build/lint checks may still run, but this project has no recognised automated test command. This is not a pass.");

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
    review: results.filter(x => x.status === "review").length,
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
  `- Needs review: ${report.counts.review}`,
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
if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, markdown);
await writeFile(path.join(outDir, "test-logs.txt"), results.map(x => `===== ${x.status.toUpperCase()} · ${x.name} =====\n${x.diagnosis}\n${x.detail}`).join("\n\n"));
console.log(markdown);
if (report.counts.failed || report.counts.timedOut) process.exitCode = 1;
