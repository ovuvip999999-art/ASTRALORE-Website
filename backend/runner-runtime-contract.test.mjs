import test from "node:test";
import assert from "node:assert/strict";
import {
  RUNNER_RUNTIME_LIMITS,
  createRunnerLaunchSpec,
  validateRunnerOutputManifest,
  validateRunnerRuntimeDescriptor,
} from "./runner-runtime-contract.mjs";

const hash = "a".repeat(64);
function runtime(overrides = {}) {
  return {
    nodeVersion: "v22.14.0",
    nodeBinarySha256: hash,
    imageDigest: "sha256:" + hash,
    platform: "linux",
    architecture: "x64",
    networkPolicy: "disabled",
    dependencyPolicy: "offline-only",
    readOnlyRoot: true,
    nonRoot: true,
    ...overrides,
  };
}

test("runtime descriptor accepts only pinned Node 22 and required isolation claims", () => {
  const accepted = validateRunnerRuntimeDescriptor(runtime());
  assert.equal(accepted.nodeVersion, "v22.14.0");
  assert.equal(accepted.imageDigest, "sha256:" + hash);
  for (const overrides of [
    { nodeVersion: "v20.18.0" },
    { nodeBinarySha256: "not-a-digest" },
    { imageDigest: "latest" },
    { platform: "win32" },
    { architecture: "unknown" },
    { networkPolicy: "enabled" },
    { dependencyPolicy: "online" },
    { readOnlyRoot: false },
    { nonRoot: false },
  ]) {
    assert.throws(() => validateRunnerRuntimeDescriptor(runtime(overrides)), error =>
      error.code === "RUNTIME_CONTRACT_UNSATISFIED");
  }
});

test("launch spec uses a fixed argv without shell-string interpolation and bounded offline controls", () => {
  const spec = createRunnerLaunchSpec("build");
  assert.deepEqual(spec.argv, ["npm", "run", "build"]);
  assert.equal(spec.taskType, "build");
  assert.equal(spec.cwd, "/workspace");
  assert.equal(spec.timeoutSeconds, RUNNER_RUNTIME_LIMITS.executionSeconds);
  assert.equal(spec.memoryMiB, 512);
  assert.equal(spec.network, "disabled");
  assert.equal(spec.rootFilesystem, "read-only");
  assert.equal(spec.user, "non-root");
  assert.deepEqual(spec.environment, {});
  assert.equal(spec.dependencyMode, "offline-only");
  assert.throws(() => createRunnerLaunchSpec("shell"), error => error.code === "TASK_TYPE_UNSUPPORTED");
});

test("output manifest accepts bounded regular files and normalizes metadata", () => {
  const result = validateRunnerOutputManifest([
    { path: "dist/index.html", type: "file", size: 12, sha256: hash },
    { path: "README.md", type: "file", size: 5, sha256: hash.toUpperCase() },
  ]);
  assert.equal(result.totalBytes, 17);
  assert.equal(result.files[1].sha256, hash);
  assert.equal(Object.isFrozen(result.files), true);
});

test("output manifest rejects traversal, absolute paths, symlinks and malformed entries", () => {
  for (const entry of [
    { path: "../escape", type: "file", size: 1, sha256: hash },
    { path: "/absolute", type: "file", size: 1, sha256: hash },
    { path: "folder\\escape", type: "file", size: 1, sha256: hash },
    { path: "link", type: "symlink", size: 1, sha256: hash },
    { path: "bad", type: "file", size: -1, sha256: hash },
    { path: "bad", type: "file", size: 1, sha256: "invalid" },
  ]) {
    assert.throws(() => validateRunnerOutputManifest([entry]));
  }
});

test("output manifest rejects duplicate paths, case collisions, file-count and byte overflow", () => {
  const file = path => ({ path, type: "file", size: 1, sha256: hash });
  assert.throws(() => validateRunnerOutputManifest([file("dist/a.js"), file("dist/a.js")]), error =>
    error.code === "OUTPUT_PATH_REJECTED");
  assert.throws(() => validateRunnerOutputManifest([file("Readme.md"), file("README.md")]), error =>
    error.code === "OUTPUT_PATH_REJECTED");
  assert.throws(() => validateRunnerOutputManifest([file("a"), file("b")], { maxFiles: 1 }), error =>
    error.code === "OUTPUT_MANIFEST_INVALID");
  assert.throws(() => validateRunnerOutputManifest([{ ...file("a"), size: 6 }], { maxBytes: 5 }), error =>
    error.code === "OUTPUT_LIMIT_EXCEEDED");
});
