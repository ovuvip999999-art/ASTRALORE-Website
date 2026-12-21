import test from "node:test";
import assert from "node:assert/strict";
import { buildDockerArgs, validateRunnerJob } from "./runner.mjs";

const jobId = "22222222-2222-4222-8222-222222222222";
const env = {
  ASTRA_RUNNER_TOKEN: "runner-token-that-is-long-enough-for-tests",
  ASTRA_RUNNER_IMAGE: "registry.example/astra-runner@sha256:" + "a".repeat(64),
  ASTRA_CALLBACK_HOSTS: "api.astralore.workers.dev,preview.astralore.workers.dev"
};
const job = {
  jobId,
  taskType: "build",
  leaseToken: "33333333-3333-4333-8333-333333333333",
  leaseSeconds: 120,
  callbackUrl: "https://api.astralore.workers.dev/internal/execution-jobs/" + jobId,
  artifact: {
    url: "https://project.supabase.co/storage/v1/object/sign/private/source.json?token=short-lived",
    sha256: "b".repeat(64),
    byteSize: 1024,
    target: "node",
    toolchain: "node22"
  }
};

test("accepts only authenticated-lane Node build/test jobs with approved URLs", () => {
  const checked = validateRunnerJob(job, env);
  assert.equal(checked.jobId, jobId);
  assert.equal(checked.artifactUrl.hostname, "project.supabase.co");
  assert.equal(checked.callbackUrl.hostname, "api.astralore.workers.dev");
});

test("rejects artifact URL hosts outside Supabase HTTPS", () => {
  assert.throws(() => validateRunnerJob({
    ...job, artifact: { ...job.artifact, url: "https://attacker.example/source.json" }
  }, env), error => error.code === "ARTIFACT_HOST_DENIED");
});

test("rejects callback host and path substitution", () => {
  assert.throws(() => validateRunnerJob({
    ...job, callbackUrl: "https://attacker.example/internal/execution-jobs/" + jobId
  }, env), error => error.code === "CALLBACK_HOST_DENIED");
  assert.throws(() => validateRunnerJob({
    ...job, callbackUrl: "https://api.astralore.workers.dev/internal/execution-jobs/11111111-1111-4111-8111-111111111111"
  }, env), error => error.code === "CALLBACK_HOST_DENIED");
});

test("rejects browser, web, and unsupported toolchain jobs", () => {
  assert.throws(() => validateRunnerJob({ ...job, taskType: "browser_test" }, env), error => error.code === "INVALID_JOB");
  assert.throws(() => validateRunnerJob({ ...job, artifact: { ...job.artifact, target: "web" } }, env), error => error.code === "INVALID_JOB");
  assert.throws(() => validateRunnerJob({ ...job, artifact: { ...job.artifact, toolchain: "node20" } }, env), error => error.code === "INVALID_JOB");
});

test("Docker execution uses gVisor, no network, read-only root and bounded resources", () => {
  const args = buildDockerArgs({
    workspace: "/tmp/astra-job-test",
    image: env.ASTRA_RUNNER_IMAGE,
    taskType: "build",
    jobId
  });
  assert.ok(args.includes("--runtime=runsc"));
  assert.ok(args.includes("--network=none"));
  assert.ok(args.includes("--read-only"));
  assert.ok(args.includes("--memory=512m"));
  assert.ok(args.includes("--cpus=1"));
  assert.ok(args.includes("--pids-limit=64"));
  assert.ok(args.includes("--cap-drop=ALL"));
  assert.ok(args.includes("--security-opt=no-new-privileges"));
  assert.ok(args.includes("--pull=never") === false);
  assert.ok(args.some(value => value.includes("dst=/input,readonly")));
  assert.ok(args.some(value => value.startsWith("/workspace:rw")));
  assert.ok(!args.some(value => value.includes("SUPABASE_SERVICE_ROLE_KEY")));
});

test("refuses mutable image tags and non-temporary workspace paths", () => {
  assert.throws(() => buildDockerArgs({ workspace: "/tmp/astra-job-test", image: "node:22", taskType: "test", jobId }), /digest-pinned/);
  assert.throws(() => buildDockerArgs({ workspace: "/etc", image: env.ASTRA_RUNNER_IMAGE, taskType: "test", jobId }), /digest-pinned/);
});
