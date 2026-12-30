import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const outDir = path.join(root, "behavior-passport-report");
await mkdir(outDir, { recursive: true });
const results = [];
const startedAt = new Date().toISOString();
const timeoutMs = 12 * 60 * 1000;

function record(name, status, detail, durationMs = 0) {
  results.push({ name, status, detail: String(detail || "").slice(-12000), durationMs });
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
const pkg = await json("package.json");
const lock = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"].find(has);
const packageManager = lock === "pnpm-lock.yaml" ? "pnpm" : lock === "yarn.lock" ? "yarn" : "npm";
let runnable = 0;

if (pkg) {
  const scripts = pkg.scripts || {};
  const installArgs = packageManager === "npm" ? (has("package-lock.json") ? ["ci"] : ["install", "--no-audit", "--no-fund"]) :
    packageManager === "pnpm" ? ["install", "--frozen-lockfile"] : ["install", "--immutable"];
  if (lock) {
    const installed = run("corepack", ["pnpm", "--version"]);
    if (packageManager === "pnpm" && !installed) record("Dependency setup", "failed", "Could not activate pnpm through Corepack.");
    else {
      const command = packageManager === "npm" ? "npm" : "corepack";
      const args = packageManager === "npm" ? installArgs : packageManager === "pnpm" ? ["pnpm", ...installArgs] : ["yarn", ...installArgs];
      if (run("npm install dependencies", command, args)) runnable++;
    }
  } else {
    record("Dependency setup", "skipped", "No supported package lockfile found; dependencies were not installed automatically.");
  }
  const scriptsToRun = [
    ["Tests", "test"],
    ["Build", "build"],
    ["Type checking", "typecheck"],
    ["Lint", "lint"],
    ["Browser / end-to-end tests", "test:e2e"]
  ];
  for (const [label, key] of scriptsToRun) {
    if (typeof scripts[key] !== "string" || !scripts[key].trim()) continue;
    runnable++;
    const cmd = packageManager === "npm" ? "npm" : "corepack";
    const args = packageManager === "npm" ? ["run", key] : ["", packageManager, "run", key].filter(Boolean);
    run(label, cmd, args);
  }
} else {
  record("JavaScript project discovery", "skipped", "No package.json was found.");
}

if (has("go.mod")) {
  runnable++;
  run("Go tests", "go", ["test", "./..."]);
}
if (has("Cargo.toml")) {
  runnable++;
  run("Rust tests", "cargo", ["test", "--locked"]);
}
if (has("pyproject.toml") || has("pytest.ini") || has("setup.cfg")) {
  runnable++;
  run("Python tests", "python", ["-m", "pytest", "-q"]);
}
if (has("*.sln")) {
  record(".NET tests", "skipped", "Solution discovery is present, but automatic .NET restore/test is not enabled in this first runner version.");
}
if (runnable === 0) {
  record("Test discovery", "skipped", "No supported runnable test/build scripts or recognised Go, Rust, or Python test project were found. This is not a pass.");
}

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
    note: "Test commands execute project code in an ephemeral hosted runner. No repository secrets are passed to the job. Treat untrusted repositories as executable code."
  },
  discovered: { packageManager: pkg ? packageManager : null, lockfile: lock || null, scripts: pkg?.scripts || {} },
  counts: {
    passed: results.filter(x => x.status === "passed").length,
    failed: results.filter(x => x.status === "failed").length,
    timedOut: results.filter(x => x.status === "timed_out").length,
    skipped: results.filter(x => x.status === "skipped").length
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
  "",
  ...results.flatMap(x => [`### ${x.status.toUpperCase()} · ${x.name}`, "", x.detail ? ```text\n${x.detail.slice(-5000)}\n``` : "No output.", ""]),
  "## Safety and coverage",
  "",
  "Project test/build commands run in an ephemeral GitHub-hosted runner with read-only repository permissions and no repository secrets.",
  "This report covers only discovered and executed checks. Skipped checks are not passes; passing tests do not prove the absence of defects.",
  "Project-defined test commands execute project code. Do not use this runner for repositories you do not trust."
].join("\n");
await writeFile(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
await writeFile(path.join(outDir, "report.md"), markdown);
await writeFile(path.join(outDir, "test-logs.txt"), results.map(x => `===== ${x.status.toUpperCase()} · ${x.name} =====\n${x.detail}`).join("\n\n"));
console.log(markdown);
if (report.counts.failed || report.counts.timedOut) process.exitCode = 1;
