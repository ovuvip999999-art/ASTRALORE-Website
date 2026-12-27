import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, chmod, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { timingSafeEqual, createHash } from "node:crypto";
import { validateNodeProjectFiles } from "../node-project-service.mjs";
import { createRunnerLaunchSpec, RUNNER_RUNTIME_LIMITS } from "../runner-runtime-contract.mjs";
import { normalizeExecutionDiagnostics } from "../execution-diagnostics.mjs";
import { createBehaviorPassport } from "../behavior-passport.mjs";

const MAX_BODY = 12_000;
const MAX_ARTIFACT = 300_000;
const MAX_LOG = 48_000;
const MAX_OUTPUT = 5 * 1024 * 1024;
const JOB_TIMEOUT_MS = RUNNER_RUNTIME_LIMITS.executionSeconds * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA = /^[a-f0-9]{64}$/;
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*[\\:*?"<>|])(?:[A-Za-z0-9_.@+-]+\/)*[A-Za-z0-9_.@+-]+$/;

function json(res, status, body) {
  const bytes = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": bytes.length, "cache-control": "no-store" });
  res.end(bytes);
}
function secretEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function bearer(request) {
  const value = request.headers.authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}
async function readBody(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error("Request too large"), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); }
}
function httpsUrl(value, allowedHost) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && allowedHost(url.hostname) ? url : null;
  } catch { return null; }
}
export function validateRunnerJob(body, env = {}) {
  const outputPathParts = typeof body?.outputUpload?.path === "string" ? body.outputUpload.path.split("/") : [];
  if (!body || !UUID.test(body.jobId || "") || !UUID.test(body.leaseToken || "") ||
      !["build", "test"].includes(body.taskType) || body.leaseSeconds !== 120 ||
      !Number.isInteger(body.artifact?.byteSize) || body.artifact.byteSize < 1 || body.artifact.byteSize > MAX_ARTIFACT ||
      !SHA.test(body.artifact?.sha256 || "") || body.artifact.target !== "node" || body.artifact.toolchain !== "node22" ||
      body.outputUpload?.bucket !== "astra-execution-outputs" ||
      typeof body.outputUpload?.token !== "string" || body.outputUpload.token.length < 16 || body.outputUpload.token.length > 4096 ||
      outputPathParts.length !== 2 || !UUID.test(outputPathParts[0]) || outputPathParts[1] !== body.jobId + ".zip") {
    throw Object.assign(new Error("Unsupported or invalid runner job"), { code: "INVALID_JOB" });
  }
  const artifactUrl = httpsUrl(body.artifact.url, host => host === "supabase.co" || host.endsWith(".supabase.co"));
  if (!artifactUrl) throw Object.assign(new Error("Artifact URL host is not allowed"), { code: "ARTIFACT_HOST_DENIED" });
  const callbackHosts = String(env.ASTRA_CALLBACK_HOSTS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  const callbackUrl = httpsUrl(body.callbackUrl, host => callbackHosts.includes(host.toLowerCase()));
  if (!callbackUrl || callbackUrl.pathname !== "/internal/execution-jobs/" + body.jobId) {
    throw Object.assign(new Error("Callback URL is not allowlisted"), { code: "CALLBACK_HOST_DENIED" });
  }
  return { ...body, artifactUrl, callbackUrl };
}
export function buildDockerArgs({ workspace, image, taskType, jobId }) {
  if (!["build", "test"].includes(taskType) || !UUID.test(jobId || "") || !/@sha256:[a-f0-9]{64}$/.test(image || "") || !resolve(workspace).startsWith(resolve(tmpdir()) + "/")) {
    throw new TypeError("Runner requires a digest-pinned image and a private temporary workspace.");
  }
  const launch = createRunnerLaunchSpec(taskType);
  return [
    "run", "--pull=never", "--name", "astra-job-" + jobId, "--stop-timeout=1", "--runtime=runsc", "--network=none", "--read-only",
    "--memory=" + launch.memoryMiB + "m", "--memory-swap=" + launch.memoryMiB + "m", "--cpus=" + launch.cpuCount, "--pids-limit=" + launch.processLimit,
    "--user=10001:10001", "--cap-drop=ALL", "--security-opt=no-new-privileges",
    "--ulimit=nofile=256:256", "--ulimit=nproc=" + launch.processLimit + ":" + launch.processLimit, "--ulimit=fsize=" + RUNNER_RUNTIME_LIMITS.maxOutputBytes + ":" + RUNNER_RUNTIME_LIMITS.maxOutputBytes,
    "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=64m,uid=10001,gid=10001",
    "--mount", "type=bind,src=" + resolve(workspace) + ",dst=/input,readonly",
    "--tmpfs", "/workspace:rw,nosuid,nodev,size=256m,uid=10001,gid=10001",
    "--tmpfs", "/output:rw,nosuid,nodev,size=8m,uid=10001,gid=10001",
    "--workdir", launch.cwd, image, "node", "/opt/astra-runner/execute.mjs", launch.taskType
  ];
}
async function fetchArtifact(job, fetchImpl) {
  const response = await fetchImpl(job.artifactUrl, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw Object.assign(new Error("Artifact download failed"), { code: "ARTIFACT_DOWNLOAD_FAILED" });
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_ARTIFACT) throw Object.assign(new Error("Artifact exceeds size limit"), { code: "ARTIFACT_SIZE_MISMATCH" });
  const reader = response.body?.getReader();
  if (!reader) throw Object.assign(new Error("Artifact response has no body"), { code: "ARTIFACT_INVALID" });
  const chunks = []; let total = 0;
  while (true) {
    const part = await reader.read(); if (part.done) break;
    total += part.value.byteLength;
    if (total > MAX_ARTIFACT) { await reader.cancel(); throw Object.assign(new Error("Artifact exceeds size limit"), { code: "ARTIFACT_SIZE_MISMATCH" }); }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  if (bytes.byteLength !== job.artifact.byteSize || bytes.byteLength > MAX_ARTIFACT) {
    throw Object.assign(new Error("Artifact size mismatch"), { code: "ARTIFACT_SIZE_MISMATCH" });
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== job.artifact.sha256) throw Object.assign(new Error("Artifact integrity check failed"), { code: "ARTIFACT_HASH_MISMATCH" });
  let manifest;
  try { manifest = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw Object.assign(new Error("Artifact manifest is invalid"), { code: "ARTIFACT_INVALID" }); }
  if (manifest?.version !== 1 || manifest.target !== "node" || manifest.toolchain !== "node22") {
    throw Object.assign(new Error("Unsupported source manifest"), { code: "MANIFEST_UNSUPPORTED" });
  }
  const checked = validateNodeProjectFiles({ files: manifest.files });
  if (!checked.ok) throw Object.assign(new Error("Source validation failed: " + checked.error), { code: "SOURCE_REJECTED" });
  const pkg = JSON.parse(checked.project.files.find(file => file.path === "package.json").content);
  if (Object.keys(pkg.dependencies || {}).length || Object.keys(pkg.devDependencies || {}).length) {
    throw Object.assign(new Error("External package dependencies are not available in the offline runner lane"), { code: "DEPENDENCIES_UNAVAILABLE" });
  }
  if (job.taskType === "build" && !checked.project.hasBuildScript) {
    throw Object.assign(new Error("Project has no allowlisted build script"), { code: "BUILD_SCRIPT_MISSING" });
  }
  if (job.taskType === "test" && !checked.project.hasTestScript) {
    throw Object.assign(new Error("Project has no allowlisted test script"), { code: "TEST_SCRIPT_MISSING" });
  }
  return checked.project.files;
}
async function stageFiles(files) {
  const workspace = await mkdtemp(join(tmpdir(), "astra-job-"));
  await chmod(workspace, 0o755);
  try {
    for (const file of files) {
      if (!SAFE_PATH.test(file.path) || file.path.split("/").some(part => part.startsWith("."))) throw new Error("Unsafe source path");
      const target = resolve(workspace, file.path);
      if (!target.startsWith(workspace + "/")) throw new Error("Source path escaped workspace");
      await mkdir(dirname(target), { recursive: true, mode: 0o755 });
      await writeFile(target, file.content, { flag: "wx", mode: 0o444 });
    }
    return workspace;
  } catch (error) { await rm(workspace, { recursive: true, force: true }); throw error; }
}
function runDocker(args, { timeoutMs = JOB_TIMEOUT_MS, spawnImpl = spawn } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawnImpl("docker", args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "", settled = false, stdoutTruncated = false, stderrTruncated = false;
    const append = (current, chunk, stream) => {
      const next = current + chunk.toString("utf8");
      if (next.length > MAX_LOG) { if (stream === "stdout") stdoutTruncated = true; else stderrTruncated = true; return next.slice(-MAX_LOG); }
      return next;
    };
    child.stdout?.on("data", chunk => { stdout = append(stdout, chunk, "stdout"); });
    child.stderr?.on("data", chunk => { stderr = append(stderr, chunk, "stderr"); });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        const name = args[args.indexOf("--name") + 1];
        if (name) { try { const killer = spawnImpl("docker", ["kill", name], { stdio: "ignore", windowsHide: true }); killer.unref?.(); } catch {} }
        child.kill("SIGTERM");
        reject(Object.assign(new Error("Sandbox time limit exceeded"), { code: "EXECUTION_TIMEOUT", stdout, stderr, outputTruncated: stdoutTruncated || stderrTruncated }));
      }
    }, timeoutMs);
    child.on("error", error => { if (!settled) { settled = true; clearTimeout(timer); reject(Object.assign(error, { code: "DOCKER_UNAVAILABLE", stdout, stderr, outputTruncated: stdoutTruncated || stderrTruncated })); } });
    child.on("close", code => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      const output = { stdout, stderr, truncated: stdoutTruncated || stderrTruncated };
      if (code === 0) resolvePromise(output);
      else reject(Object.assign(new Error("Sandbox command failed"), { code: "SANDBOX_FAILED", stdout, stderr, outputTruncated: output.truncated }));
    });
  });
}
async function callback(job, action, body, fetchImpl) {
  const response = await fetchImpl(new URL(action, job.callbackUrl.href + "/"), {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { authorization: "Bearer " + job.runnerToken, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error("Runner callback rejected: " + response.status);
}
export async function executeRunnerJob(body, env, {
  fetchImpl = fetch, spawnImpl = spawn, copyOutputImpl = null, now = Date.now, setIntervalImpl = setInterval, clearIntervalImpl = clearInterval
} = {}) {
  const job = validateRunnerJob(body, env);
  const runnerToken = env.ASTRA_RUNNER_TOKEN;
  if (!runnerToken || runnerToken.length < 32) throw new Error("Runner authentication is not configured");
  job.runnerToken = runnerToken;
  const started = now(); let workspace, outputWorkspace, diagnostics = null;
  const heartbeat = setIntervalImpl(async () => {
    try { await callback(job, "heartbeat", { leaseToken: job.leaseToken, leaseSeconds: 120 }, fetchImpl); }
    catch { /* lease recovery will safely reclaim a lost runner */ }
  }, 30_000);
  try {
    const files = await fetchArtifact(job, fetchImpl);
    workspace = await stageFiles(files);
    outputWorkspace = await mkdtemp(join(tmpdir(), "astra-output-"));
    await chmod(outputWorkspace, 0o700);
    const image = env.ASTRA_RUNNER_IMAGE;
    if (!image || !/@sha256:[a-f0-9]{64}$/.test(image)) throw Object.assign(new Error("Runner image must be pinned by digest"), { code: "RUNNER_IMAGE_UNPINNED" });
    const args = buildDockerArgs({ workspace, image, taskType: job.taskType, jobId: job.jobId });
    const containerName = "astra-job-" + job.jobId;
    diagnostics = normalizeExecutionDiagnostics(await runDocker(args, { spawnImpl }));
    let behaviorPassport = null;
    if (job.taskType === "test") {
      const packageFile = files.find(file => file.path === "package.json");
      const packageData = JSON.parse(packageFile.content);
      const sourceManifest = JSON.stringify([...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      const evidenceDigest = createHash("sha256").update(JSON.stringify({
        stdout: diagnostics?.stdout || "", stderr: diagnostics?.stderr || "",
        truncated: diagnostics?.truncated === true
      })).digest("hex");
      behaviorPassport = await createBehaviorPassport({
        subject: {
          name: packageData.name || "unnamed-node-project",
          version: packageData.version || "0.0.0",
          entrypoint: packageData.main || "package.json"
        },
        sourceText: sourceManifest,
        environment: {
          runtime: "node22",
          platform: "linux-container",
          dependencyDigest: job.artifact.sha256
        },
        assumptions: [
          "Observed through the isolated npm test script.",
          "Execution used the digest-pinned gVisor runner with network disabled and offline dependencies."
        ],
        observations: [{
          id: "isolated-test-suite",
          status: "passed",
          inputTypes: { sourceManifest: "sha256", testCommand: "npm-script" },
          outputType: "test-suite:passed",
          effects: [],
          stateChanges: [],
          evidenceDigest
        }]
      });
    }
    if (copyOutputImpl) await copyOutputImpl(containerName, join(outputWorkspace, "project.zip"));
    else {
      const copied = spawnSync("docker", ["cp", containerName + ":/output/project.zip", join(outputWorkspace, "project.zip")], { encoding: "utf8", timeout: 30_000, windowsHide: true });
      if (copied.status !== 0) throw Object.assign(new Error("Could not collect the sandbox output artifact"), { code: "OUTPUT_COLLECTION_FAILED" });
    }
    const outputBytes = await readFile(join(outputWorkspace, "project.zip"));
    if (!outputBytes.byteLength || outputBytes.byteLength > MAX_OUTPUT) throw Object.assign(new Error("Build output exceeds the 5 MB artifact limit"), { code: "OUTPUT_LIMIT_EXCEEDED" });
    const outputSha256 = createHash("sha256").update(outputBytes).digest("hex");
    const uploadUrl = new URL("/storage/v1/object/upload/sign/" + job.outputUpload.bucket + "/" + job.outputUpload.path, job.artifactUrl.origin);
    uploadUrl.searchParams.set("token", job.outputUpload.token);
    const uploadResponse = await fetchImpl(uploadUrl, { method: "PUT", redirect: "error", signal: AbortSignal.timeout(30_000), headers: { "Content-Type": "application/zip", "cache-control": "max-age=3600" }, body: outputBytes });
    if (!uploadResponse.ok) throw Object.assign(new Error("Private output artifact upload failed"), { code: "OUTPUT_UPLOAD_FAILED" });
    const summary = job.taskType === "build" ? "Build completed in isolated gVisor sandbox." : "Tests completed in isolated gVisor sandbox.";
    await callback(job, "complete", { leaseToken: job.leaseToken, summary, checks: ["gvisor", "network-disabled", "resource-limits", "source-integrity", "output-uploaded"], durationMs: Math.min(600000, now() - started), ...(diagnostics ? { diagnostics } : {}), ...(behaviorPassport ? { behaviorPassport } : {}), output: { bucket: job.outputUpload.bucket, path: job.outputUpload.path, sha256: outputSha256, byteSize: outputBytes.byteLength, contentType: "application/zip", fileName: "project.zip" } }, fetchImpl);
    return { ok: true };
  } catch (error) {
    const code = /^[A-Z][A-Z0-9_]{1,63}$/.test(error?.code || "") ? error.code : "RUNNER_FAILED";
    const failureDiagnostics = normalizeExecutionDiagnostics({ stdout: typeof error?.stdout === "string" ? error.stdout : diagnostics?.stdout || "", stderr: typeof error?.stderr === "string" ? error.stderr : diagnostics?.stderr || "", truncated: error?.outputTruncated === true || diagnostics?.truncated === true });
    try { await callback(job, "fail", { leaseToken: job.leaseToken, errorCode: code, retryable: ["DOCKER_UNAVAILABLE", "ARTIFACT_DOWNLOAD_FAILED"].includes(code), ...(failureDiagnostics ? { diagnostics: failureDiagnostics } : {}) }, fetchImpl); } catch {}
    return { ok: false, errorCode: code };
  } finally {
    clearIntervalImpl(heartbeat);
    if (workspace) await rm(workspace, { recursive: true, force: true }).catch(() => {});
    try { spawnSync("docker", ["rm", "-f", "astra-job-" + job.jobId], { stdio: "ignore", timeout: 10_000, windowsHide: true }); } catch {}
    if (outputWorkspace) await rm(outputWorkspace, { recursive: true, force: true }).catch(() => {});
  }
}
export function createRunnerServer(env, dependencies = {}) {
  let active = 0;
  const activeJobs = new Set();
  const maxActive = Math.max(1, Math.min(4, Number(env.ASTRA_RUNNER_MAX_CONCURRENCY) || 1));
  const executeJob = typeof dependencies.executeJobImpl === "function"
    ? dependencies.executeJobImpl
    : (body => executeRunnerJob(body, env, dependencies));
  return createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://runner.local");
    if (request.method === "GET" && url.pathname === "/healthz") return json(response, 200, { ok: true, active, maxActive });
    if (request.method !== "POST" || url.pathname !== "/v1/jobs") return json(response, 404, { error: "Not found" });
    if (!secretEqual(bearer(request), env.ASTRA_RUNNER_TOKEN)) return json(response, 401, { error: "Unauthorized" });
    let body;
    try { body = await readBody(request); }
    catch (error) { return json(response, error.status || 400, { error: error.message }); }
    try { validateRunnerJob(body, env); }
    catch (error) { return json(response, 400, { error: error.code || "INVALID_JOB" }); }
    // Reserve capacity only after the body has been read and validated. Checking
    // before the await above lets concurrent requests all pass the same slot.
    if (activeJobs.has(body.jobId)) return json(response, 409, { error: "Job is already active" });
    if (active >= maxActive) return json(response, 429, { error: "Runner capacity is full" });
    active++;
    activeJobs.add(body.jobId);
    json(response, 202, { accepted: true, jobId: body.jobId });
    void Promise.resolve().then(() => executeJob(body)).catch(() => {}).finally(() => {
      active--;
      activeJobs.delete(body.jobId);
    });
  });
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  const required = ["ASTRA_RUNNER_TOKEN", "ASTRA_RUNNER_IMAGE", "ASTRA_CALLBACK_HOSTS"];
  for (const key of required) if (!process.env[key]) throw new Error("Missing required setting: " + key);
  if (!/@sha256:[a-f0-9]{64}$/.test(process.env.ASTRA_RUNNER_IMAGE)) throw new Error("ASTRA_RUNNER_IMAGE must use an immutable digest.");
  const runtime = spawnSync("docker", ["info", "--format", "{{json .Runtimes}}"], { encoding: "utf8", timeout: 10_000 });
  if (runtime.status !== 0) throw new Error("Docker Engine is not available.");
  let runtimes; try { runtimes = JSON.parse(runtime.stdout || "{}"); } catch { throw new Error("Docker runtime inventory is invalid."); }
  if (!runtimes.runsc) throw new Error("The gVisor runsc runtime is not registered with Docker.");
  const image = spawnSync("docker", ["image", "inspect", process.env.ASTRA_RUNNER_IMAGE], { stdio: "ignore", timeout: 10_000 });
  if (image.status !== 0) throw new Error("The digest-pinned ASTRA runner image is not present locally.");
  const server = createRunnerServer(process.env);
  server.listen(Number(process.env.PORT) || 8789, "0.0.0.0", () => process.stdout.write("ASTRA isolated runner listening\n"));
}
