import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { validateNodeProjectFiles } from "./node-project-service.mjs";
import { validateRunnerJob } from "./isolated-runner/runner.mjs";
import { normalizeExecutionDiagnostics } from "./execution-diagnostics.mjs";
import { createRunrSandboxClient } from "./runr-sandbox-client.mjs";
import { createRunnerLaunchSpec, validateRunnerOutputManifest, validateRunnerOutputPath } from "./runner-runtime-contract.mjs";

const MAX_SOURCE = 300_000;
const MAX_OUTPUT = 5 * 1024 * 1024;
const MAX_FILES = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TENANT_ID = /^[A-Za-z0-9_-]{1,100}$/;
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function zipFiles(files) {
  const local = [], central = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path, "utf8");
    const data = Buffer.from(file.bytes);
    const compressed = deflateRawSync(data, { level: 6 });
    const crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    header.writeUInt16LE(0, 28);
    local.push(header, name, compressed);

    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt16LE(0, 8);
    directory.writeUInt16LE(8, 10);
    directory.writeUInt16LE(0, 12);
    directory.writeUInt16LE(0, 14);
    directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(compressed.length, 20);
    directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt16LE(0, 30);
    directory.writeUInt16LE(0, 32);
    directory.writeUInt16LE(0, 34);
    directory.writeUInt16LE(0, 36);
    directory.writeUInt32LE(0, 38);
    directory.writeUInt32LE(offset, 42);
    central.push(directory, name);
    offset += header.length + name.length + compressed.length;
  }
  const centralBytes = central.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBytes, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...local, ...central, end]);
}
function json(res, status, body) {
  const bytes = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": bytes.length, "cache-control": "no-store" });
  res.end(bytes);
}
function secretEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || typeof b !== "string") return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && left.length > 0 && (awaitlessEqual(left, right));
}
function awaitlessEqual(left, right) {
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}
function bearer(request) {
  const value = request.headers.authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}
async function readBody(request) {
  const chunks = []; let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_000) throw Object.assign(new Error("Request too large"), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(new Error("Invalid JSON"), { status: 400 }); }
}
async function callback(job, action, body, fetchImpl) {
  const response = await fetchImpl(new URL(action, job.callbackUrl.href + "/"), {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { authorization: "Bearer " + job.runnerToken, "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error("ASTRA runner callback rejected: " + response.status);
}
async function fetchSource(job, fetchImpl) {
  const response = await fetchImpl(job.artifactUrl, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw Object.assign(new Error("Source artifact download failed"), { code: "ARTIFACT_DOWNLOAD_FAILED" });
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > MAX_SOURCE) throw Object.assign(new Error("Source artifact exceeds its size limit"), { code: "ARTIFACT_SIZE_MISMATCH" });
  const chunks = [];
  let total = 0;
  if (!response.body) throw Object.assign(new Error("Source artifact response has no body"), { code: "ARTIFACT_INVALID" });
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > MAX_SOURCE) throw Object.assign(new Error("Source artifact exceeds its size limit"), { code: "ARTIFACT_SIZE_MISMATCH" });
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks, total);
  if (!bytes.length || bytes.length !== job.artifact.byteSize) {
    throw Object.assign(new Error("Source artifact size is invalid"), { code: "ARTIFACT_SIZE_MISMATCH" });
  }
  if (createHash("sha256").update(bytes).digest("hex") !== job.artifact.sha256) {
    throw Object.assign(new Error("Source artifact integrity check failed"), { code: "ARTIFACT_HASH_MISMATCH" });
  }
  let manifest;
  try { manifest = JSON.parse(bytes.toString("utf8")); }
  catch { throw Object.assign(new Error("Source manifest is invalid"), { code: "ARTIFACT_INVALID" }); }
  if (manifest?.version !== 1 || manifest.target !== "node" || manifest.toolchain !== "node22") {
    throw Object.assign(new Error("Unsupported source manifest"), { code: "MANIFEST_UNSUPPORTED" });
  }
  const checked = validateNodeProjectFiles({ files: manifest.files });
  if (!checked.ok) throw Object.assign(new Error("Source validation failed"), { code: "SOURCE_REJECTED" });
  const pkg = JSON.parse(checked.project.files.find(file => file.path === "package.json").content);
  if (Object.keys(pkg.dependencies || {}).length || Object.keys(pkg.devDependencies || {}).length) {
    throw Object.assign(new Error("External dependencies are not supported in the offline RunR lane"), { code: "DEPENDENCIES_UNAVAILABLE" });
  }
  if (job.taskType === "build" && !checked.project.hasBuildScript) throw Object.assign(new Error("Build script is missing"), { code: "BUILD_SCRIPT_MISSING" });
  if (job.taskType === "test" && !checked.project.hasTestScript) throw Object.assign(new Error("Test script is missing"), { code: "TEST_SCRIPT_MISSING" });
  return checked.project.files.map(file => ({
    path: "/workspace/" + file.path,
    content_base64: Buffer.from(file.content, "utf8").toString("base64")
  }));
}
export async function collectRunrWorkspace(client, sandboxId) {
  const queue = ["/workspace"], files = [], manifest = [], visitedDirectories = new Set(queue);
  let totalBytes = 0;
  while (queue.length) {
    const directory = queue.shift();
    const listing = await client.listFiles(sandboxId, directory);
    for (const entry of listing?.entries || []) {
      if (entry.type === "dir") {
        if (typeof entry.path !== "string" || !entry.path.startsWith("/workspace/")) {
          throw Object.assign(new Error("Unsafe RunR directory entry"), { code: "OUTPUT_PATH_REJECTED" });
        }
        validateRunnerOutputPath(entry.path.slice("/workspace/".length));
        if (visitedDirectories.has(entry.path) || visitedDirectories.size >= MAX_FILES) {
          throw Object.assign(new Error("RunR output contains a repeated or excessive directory tree"), { code: "OUTPUT_PATH_REJECTED" });
        }
        visitedDirectories.add(entry.path);
        queue.push(entry.path);
      } else if (entry.type === "file") {
        if (typeof entry.path !== "string" || !entry.path.startsWith("/workspace/")) {
          throw Object.assign(new Error("RunR output contains an unsafe file path"), { code: "OUTPUT_PATH_REJECTED" });
        }
        const relativePath = entry.path.slice("/workspace/".length);
        validateRunnerOutputPath(relativePath);
        if (manifest.length >= MAX_FILES) {
          throw Object.assign(new Error("RunR output contains too many files"), { code: "OUTPUT_LIMIT_EXCEEDED" });
        }
        const result = await client.readFile(sandboxId, entry.path);
        const encoded = result?.content_base64;
        if (typeof encoded !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
          throw Object.assign(new Error("RunR output file encoding is invalid"), { code: "OUTPUT_INVALID" });
        }
        const bytes = Buffer.from(encoded, "base64");
        if (!Number.isInteger(result?.size) || bytes.length !== result.size || bytes.toString("base64") !== encoded) {
          throw Object.assign(new Error("RunR output file size is invalid"), { code: "OUTPUT_INVALID" });
        }
        totalBytes += bytes.length;
        if (totalBytes > MAX_OUTPUT) {
          throw Object.assign(new Error("RunR output exceeds the 5 MB limit"), { code: "OUTPUT_LIMIT_EXCEEDED" });
        }
        manifest.push({
          path: relativePath,
          type: "file",
          size: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex")
        });
        files.push({ path: relativePath, bytes });
      } else {
        throw Object.assign(new Error("RunR output contains a non-regular file"), { code: "OUTPUT_PATH_REJECTED" });
      }
    }
  }
  validateRunnerOutputManifest(manifest);
  return files;
}
export function validateRunrRunnerJob(body, env = {}) {
  const job = validateRunnerJob(body, env);
  if (!TENANT_ID.test(body?.runrTenantId || "")) throw Object.assign(new Error("Trusted RunR tenant scope is missing"), { code: "RUNR_TENANT_SCOPE_MISSING" });
  if (typeof env.ASTRA_RUNR_API_URL !== "string" || !/^https:\/\//i.test(env.ASTRA_RUNR_API_URL) ||
      typeof env.ASTRA_RUNR_API_KEY !== "string" || env.ASTRA_RUNR_API_KEY.length < 32) {
    throw Object.assign(new Error("RunR provider credentials are not configured"), { code: "RUNR_CONFIG_MISSING" });
  }
  return { ...job, runrTenantId: body.runrTenantId };
}
export async function executeRunrRunnerJob(body, env, {
  fetchImpl = fetch, now = Date.now, setIntervalImpl = setInterval, clearIntervalImpl = clearInterval
} = {}) {
  const job = validateRunrRunnerJob(body, env);
  const runnerToken = env.ASTRA_RUNNER_TOKEN;
  if (typeof runnerToken !== "string" || runnerToken.length < 32) throw new Error("Runner authentication is not configured");
  job.runnerToken = runnerToken;
  const started = now();
  let sandboxId = null, diagnostics = null;
  const heartbeat = setIntervalImpl(async () => {
    try { await callback(job, "heartbeat", { leaseToken: job.leaseToken, leaseSeconds: 120 }, fetchImpl); } catch {}
  }, 30_000);
  try {
    const sourceFiles = await fetchSource(job, fetchImpl);
    const client = createRunrSandboxClient({ env, tenantId: job.runrTenantId, fetchImpl });
    const created = await client.createSandbox({ files: sourceFiles });
    sandboxId = created?.id;
    if (typeof sandboxId !== "string" || !sandboxId) throw Object.assign(new Error("RunR did not return a sandbox ID"), { code: "RUNR_SANDBOX_CREATE_FAILED" });
    if (created.status !== "running") {
      const deadline = now() + 120_000;
      let current = created;
      while (current?.status !== "running" && now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        current = await client.getSandbox(sandboxId);
      }
      if (current?.status !== "running") throw Object.assign(new Error("RunR sandbox did not become ready"), { code: "RUNR_SANDBOX_START_TIMEOUT", retryable: true });
    }
    const launch = createRunnerLaunchSpec(job.taskType);
    const execution = await client.exec(sandboxId, { cmd: [...launch.argv], cwd: launch.cwd, timeout: launch.timeoutSeconds });
    diagnostics = normalizeExecutionDiagnostics({ stdout: execution?.stdout, stderr: execution?.stderr, truncated: execution?.truncated === true });
    if (execution?.timed_out || execution?.exit_code !== 0) {
      throw Object.assign(new Error("RunR project command failed"), { code: job.taskType === "build" ? "BUILD_FAILED" : "TEST_FAILED", stdout: execution?.stdout, stderr: execution?.stderr, outputTruncated: execution?.truncated === true });
    }
    const outputFiles = await collectRunrWorkspace(client, sandboxId);
    const outputBytes = zipFiles(outputFiles);
    if (!outputBytes.length || outputBytes.length > MAX_OUTPUT) throw Object.assign(new Error("Project output exceeds the 5 MB ZIP limit"), { code: "OUTPUT_LIMIT_EXCEEDED" });
    const outputSha256 = createHash("sha256").update(outputBytes).digest("hex");
    const uploadUrl = new URL("/storage/v1/object/upload/sign/" + job.outputUpload.bucket + "/" + job.outputUpload.path, job.artifactUrl.origin);
    uploadUrl.searchParams.set("token", job.outputUpload.token);
    const upload = await fetchImpl(uploadUrl, {
      method: "PUT", redirect: "error", signal: AbortSignal.timeout(30_000),
      headers: { "Content-Type": "application/zip", "cache-control": "max-age=3600" },
      body: outputBytes
    });
    if (!upload.ok) throw Object.assign(new Error("Private output upload failed"), { code: "OUTPUT_UPLOAD_FAILED", retryable: upload.status >= 500 });
    await callback(job, "complete", {
      leaseToken: job.leaseToken,
      summary: job.taskType === "build" ? "Build completed in RunR isolated sandbox." : "Tests completed in RunR isolated sandbox.",
      checks: ["runr-tenant-isolation", "network-disabled", "resource-limits", "source-integrity", "output-uploaded"],
      durationMs: Math.min(600000, now() - started),
      ...(diagnostics ? { diagnostics } : {}),
      output: { bucket: job.outputUpload.bucket, path: job.outputUpload.path, sha256: outputSha256, byteSize: outputBytes.length, contentType: "application/zip", fileName: "project.zip" }
    }, fetchImpl);
    return { ok: true };
  } catch (error) {
    const code = /^[A-Z][A-Z0-9_]{1,63}$/.test(error?.code || "") ? error.code : "RUNR_EXECUTION_FAILED";
    try {
      await callback(job, "fail", {
        leaseToken: job.leaseToken,
        errorCode: code,
        retryable: error?.retryable === true || ["RUNR_UNAVAILABLE", "RUNR_RATE_LIMITED", "ARTIFACT_DOWNLOAD_FAILED"].includes(code),
        ...((normalizeExecutionDiagnostics({ stdout: error?.stdout ?? diagnostics?.stdout, stderr: error?.stderr ?? diagnostics?.stderr, truncated: error?.outputTruncated === true || diagnostics?.truncated === true })) ? { diagnostics: normalizeExecutionDiagnostics({ stdout: error?.stdout ?? diagnostics?.stdout, stderr: error?.stderr ?? diagnostics?.stderr, truncated: error?.outputTruncated === true || diagnostics?.truncated === true }) } : {})
      }, fetchImpl);
    } catch {}
    return { ok: false, errorCode: code };
  } finally {
    clearIntervalImpl(heartbeat);
    if (sandboxId) {
      try {
        const client = createRunrSandboxClient({ env, tenantId: job.runrTenantId, fetchImpl });
        await client.deleteSandbox(sandboxId);
      } catch {}
    }
  }
}
export function createRunrRunnerServer(env, dependencies = {}) {
  let active = 0;
  const activeJobs = new Set();
  const maxActive = Math.max(1, Math.min(20, Number(env.ASTRA_RUNR_RUNNER_MAX_CONCURRENCY) || 2));
  const executeJob = typeof dependencies.executeJobImpl === "function"
    ? dependencies.executeJobImpl
    : body => executeRunrRunnerJob(body, env, dependencies);
  return createServer(async (request, response) => {
    const url = new URL(request.url || "/", "http://runr-runner.local");
    if (request.method === "GET" && url.pathname === "/healthz") return json(response, 200, { ok: true, provider: "runr", active, maxActive });
    if (request.method !== "POST" || url.pathname !== "/v1/jobs") return json(response, 404, { error: "Not found" });
    if (!secretEqual(bearer(request), env.ASTRA_RUNNER_TOKEN)) return json(response, 401, { error: "Unauthorized" });
    let body;
    try { body = await readBody(request); }
    catch (error) { return json(response, error.status || 400, { error: error.message }); }
    try { validateRunrRunnerJob(body, env); }
    catch (error) { return json(response, 400, { error: error.code || "INVALID_JOB" }); }
    if (activeJobs.has(body.jobId)) return json(response, 409, { error: "Job is already active" });
    if (active >= maxActive) return json(response, 429, { error: "Runner capacity is full" });
    active++;
    activeJobs.add(body.jobId);
    json(response, 202, { accepted: true, jobId: body.jobId, provider: "runr" });
    void Promise.resolve().then(() => executeJob(body)).catch(() => {}).finally(() => {
      active--;
      activeJobs.delete(body.jobId);
    });
  });
}


if (process.env.ASTRA_RUNR_RUNNER_AUTOSTART === "true") {
  for (const key of ["ASTRA_RUNNER_TOKEN", "ASTRA_CALLBACK_HOSTS", "ASTRA_RUNR_API_URL", "ASTRA_RUNR_API_KEY"]) {
    if (!process.env[key]) throw new Error("Missing required RunR runner setting: " + key);
  }
  if (!/^https:\/\//i.test(process.env.ASTRA_RUNR_API_URL) || process.env.ASTRA_RUNR_API_KEY.length < 32 ||
      process.env.ASTRA_RUNNER_TOKEN.length < 32) {
    throw new Error("RunR runner credentials or endpoint are invalid.");
  }
  const server = createRunrRunnerServer(process.env);
  server.listen(Number(process.env.PORT) || 8790, "0.0.0.0", () => {
    process.stdout.write("ASTRA RunR execution bridge listening\n");
  });
}
