const SHA256 = /^[a-f0-9]{64}$/i;
const NODE_22 = /^v?22\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const SAFE_RELATIVE_PATH = /^(?!\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*[\\:*?"<>|])(?:[A-Za-z0-9_.@+-]+\/)*[A-Za-z0-9_.@+-]+$/;

export const RUNNER_RUNTIME_LIMITS = Object.freeze({
  executionSeconds: 240,
  memoryMiB: 512,
  cpuCount: 1,
  processLimit: 64,
  maxOutputBytes: 5 * 1024 * 1024,
  maxOutputFiles: 1000,
});

function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

/** Validate claims from a trusted provider control plane; this is not attestation. */
export function validateRunnerRuntimeDescriptor(descriptor) {
  if (!descriptor || typeof descriptor !== "object" ||
      !NODE_22.test(descriptor.nodeVersion || "") ||
      !SHA256.test(descriptor.nodeBinarySha256 || "") ||
      !/^sha256:[a-f0-9]{64}$/i.test(descriptor.imageDigest || "") ||
      descriptor.platform !== "linux" ||
      !["x64", "arm64"].includes(descriptor.architecture) ||
      descriptor.networkPolicy !== "disabled" ||
      descriptor.dependencyPolicy !== "offline-only" ||
      descriptor.readOnlyRoot !== true ||
      descriptor.nonRoot !== true) {
    fail("Runner runtime does not satisfy the pinned offline Node.js 22 contract.", "RUNTIME_CONTRACT_UNSATISFIED");
  }
  return Object.freeze({
    nodeVersion: descriptor.nodeVersion,
    nodeBinarySha256: descriptor.nodeBinarySha256.toLowerCase(),
    imageDigest: descriptor.imageDigest.toLowerCase(),
    platform: descriptor.platform,
    architecture: descriptor.architecture,
    networkPolicy: descriptor.networkPolicy,
    dependencyPolicy: descriptor.dependencyPolicy,
    readOnlyRoot: true,
    nonRoot: true,
  });
}

/** Provider-neutral argv and resource policy; adapters must enforce every field. */
export function createRunnerLaunchSpec(taskType) {
  if (!["build", "test"].includes(taskType)) {
    fail("Only build and test tasks are supported by this runtime lane.", "TASK_TYPE_UNSUPPORTED");
  }
  return Object.freeze({
    argv: Object.freeze(["node", "/opt/astra-runner/execute.mjs", taskType]),
    cwd: "/workspace",
    timeoutSeconds: RUNNER_RUNTIME_LIMITS.executionSeconds,
    memoryMiB: RUNNER_RUNTIME_LIMITS.memoryMiB,
    cpuCount: RUNNER_RUNTIME_LIMITS.cpuCount,
    processLimit: RUNNER_RUNTIME_LIMITS.processLimit,
    network: "disabled",
    rootFilesystem: "read-only",
    user: "non-root",
    environment: Object.freeze({}),
    dependencyMode: "offline-only",
  });
}

/** Validate regular-file metadata before an adapter reads or packages output. */
export function validateRunnerOutputPath(path) {
  if (typeof path !== "string" || !SAFE_RELATIVE_PATH.test(path)) {
    fail("Runner output contains an unsafe relative path.", "OUTPUT_PATH_REJECTED");
  }
  return path;
}

export function validateRunnerOutputManifest(entries, {
  maxFiles = RUNNER_RUNTIME_LIMITS.maxOutputFiles,
  maxBytes = RUNNER_RUNTIME_LIMITS.maxOutputBytes,
} = {}) {
  if (!Array.isArray(entries) || !Number.isInteger(maxFiles) || maxFiles < 1 ||
      !Number.isInteger(maxBytes) || maxBytes < 1 || entries.length > maxFiles) {
    fail("Runner output manifest exceeds its configured bounds.", "OUTPUT_MANIFEST_INVALID");
  }

  const seen = new Set();
  let totalBytes = 0;
  const files = entries.map(entry => {
    if (!entry || entry.type !== "file" || typeof entry.path !== "string" ||
        !SAFE_RELATIVE_PATH.test(entry.path) ||
        !Number.isSafeInteger(entry.size) || entry.size < 0 ||
        !SHA256.test(entry.sha256 || "")) {
      fail("Runner output contains an unsafe or invalid file entry.", "OUTPUT_MANIFEST_INVALID");
    }
    const canonicalPath = entry.path.toLowerCase();
    if (seen.has(canonicalPath)) {
      fail("Runner output contains duplicate or case-colliding paths.", "OUTPUT_PATH_REJECTED");
    }
    seen.add(canonicalPath);
    totalBytes += entry.size;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > maxBytes) {
      fail("Runner output exceeds the configured byte limit.", "OUTPUT_LIMIT_EXCEEDED");
    }
    return Object.freeze({
      path: entry.path,
      type: "file",
      size: entry.size,
      sha256: entry.sha256.toLowerCase(),
    });
  });

  return Object.freeze({ files: Object.freeze(files), totalBytes });
}
