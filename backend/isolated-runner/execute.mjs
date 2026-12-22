import { spawnSync } from "node:child_process";
import { cp, readdir } from "node:fs/promises";
import { verifyRunnerRuntimeIdentity } from "./runtime-identity.mjs";
try { await verifyRunnerRuntimeIdentity(); }
catch (error) {
  process.stderr.write("Sandbox runtime identity check failed: " + (error.code || "RUNTIME_IDENTITY_MISMATCH") + "\n");
  process.exit(78);
}
const task = process.argv[2];
if (!["build", "test"].includes(task)) { process.stderr.write("Unsupported task type\n"); process.exit(2); }
for (const name of await readdir("/input")) await cp("/input/" + name, "/workspace/" + name, { recursive: true, errorOnExist: true });
const script = task === "build" ? "build" : "test";
const result = spawnSync("npm", ["run", script], {
  cwd: "/workspace",
  env: { PATH: process.env.PATH, HOME: "/tmp", CI: "1", npm_config_offline: "true", npm_config_ignore_scripts: "true" },
  encoding: "utf8", timeout: 240_000, maxBuffer: 32_000, shell: false, windowsHide: true
});
if (result.stdout) process.stdout.write(result.stdout.slice(-24_000));
if (result.stderr) process.stderr.write(result.stderr.slice(-24_000));
if (result.error) { process.stderr.write("Execution tool failed: " + result.error.code + "\n"); process.exit(1); }
if (Number.isInteger(result.status) && result.status !== 0) process.exit(result.status);
const packaged = spawnSync("zip", ["-qr", "/output/project.zip", ".", "-x", "node_modules/*", ".git/*", ".cache/*", "coverage/*"], {
  cwd: "/workspace", encoding: "utf8", timeout: 30_000, maxBuffer: 16_000, shell: false, windowsHide: true
});
if (packaged.error || packaged.status !== 0) { process.stderr.write("Output packaging failed\n"); process.exit(1); }
