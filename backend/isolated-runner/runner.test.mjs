import test from "node:test";
import assert from "node:assert/strict";
import { buildDockerArgs, validateRunnerJob, createRunnerServer, executeRunnerJob } from "./runner.mjs";
import { handleAstraExecutionRunnerCallback } from "../execution-runner-callback.mjs";
import { createRunnerLaunchSpec } from "../runner-runtime-contract.mjs";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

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
  },
  outputUpload: { bucket: "astra-execution-outputs", path: "11111111-1111-4111-8111-111111111111/" + jobId + ".zip", token: "output-upload-token-long-enough-for-tests" }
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
  assert.ok(args.includes("--pull=never"));
  assert.ok(args.some(value => value.includes("dst=/input,readonly")));
  assert.ok(args.some(value => value.startsWith("/workspace:rw")));
  assert.ok(!args.some(value => value.includes("SUPABASE_SERVICE_ROLE_KEY")));
});

test("refuses mutable image tags and non-temporary workspace paths", () => {
  assert.throws(() => buildDockerArgs({ workspace: "/tmp/astra-job-test", image: "node:22", taskType: "test", jobId }), /digest-pinned/);
  assert.throws(() => buildDockerArgs({ workspace: "/etc", image: env.ASTRA_RUNNER_IMAGE, taskType: "test", jobId }), /digest-pinned/);
});


test("runner reserves capacity atomically and rejects duplicate or over-capacity jobs", async () => {
  const serverEnv = { ...env, ASTRA_RUNNER_MAX_CONCURRENCY: "1" };
  let release;
  const server = createRunnerServer(serverEnv, {
    executeJobImpl: () => new Promise(resolve => { release = resolve; })
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  const endpoint = "http://127.0.0.1:" + address.port;
  const makeJob = id => ({
    ...job,
    jobId: id,
    callbackUrl: "https://api.astralore.workers.dev/internal/execution-jobs/" + id,
    outputUpload: { ...job.outputUpload, path: job.outputUpload.path.replace(jobId + ".zip", id + ".zip") }
  });
  const send = body => fetch(endpoint + "/v1/jobs", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.ASTRA_RUNNER_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  try {
    const first = await send(makeJob(jobId));
    assert.equal(first.status, 202);
    const duplicate = await send(makeJob(jobId));
    assert.equal(duplicate.status, 409);
    const secondId = "55555555-5555-4555-8555-555555555555";
    const overCapacity = await send(makeJob(secondId));
    assert.equal(overCapacity.status, 429);
    const health = await fetch(endpoint + "/healthz").then(response => response.json());
    assert.equal(health.active, 1);
    assert.equal(health.maxActive, 1);
  } finally {
    release?.();
    await new Promise(resolve => server.close(resolve));
  }
});


async function runLifecycle(exitCode = 0) {
  const callbackEnv = {
    SUPABASE_URL: "https://dev.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-key-long-enough-for-tests",
    ASTRA_EXECUTION_QUEUE_ENABLED: "true",
    ASTRA_EXECUTION_RUNNER_READY: "true",
    ASTRA_EXECUTION_RUNNER_TOKEN: env.ASTRA_RUNNER_TOKEN
  };
  const files = [
    { path: "package.json", content: JSON.stringify({
      name: "astra-lifecycle-fixture",
      version: "1.0.0",
      scripts: { test: "node --test" }
    }) },
    { path: "src/index.mjs", content: "export const astraLifecycleFixture = true;\\n" }
  ];
  const manifestBytes = Buffer.from(JSON.stringify({
    version: 1, target: "node", toolchain: "node22", files
  }));
  const digest = await import("node:crypto").then(({ createHash }) =>
    createHash("sha256").update(manifestBytes).digest("hex")
  );
  const lifecycleJob = {
    ...job,
    taskType: "test",
    artifact: { ...job.artifact, url: "https://project.supabase.co/source.json", sha256: digest,
      byteSize: manifestBytes.byteLength }
  };
  const rpcCalls = [];
  let heartbeatPromise;
  const fetchImpl = async (url, options = {}) => {
    const target = new URL(String(url));
    if (target.hostname === "project.supabase.co" && options.method === "PUT") return new Response("{}", { status: 200 });
    if (target.hostname === "project.supabase.co") {
      return new Response(manifestBytes, { status: 200, headers: { "content-length": String(manifestBytes.byteLength) } });
    }
    const action = target.pathname.split("/").at(-1);
    if (["heartbeat", "complete", "fail"].includes(action)) {
      const callbackResponse = await handleAstraExecutionRunnerCallback({
        request: new Request(target, options),
        env: callbackEnv,
        jobId: lifecycleJob.jobId,
        action,
        fetchImpl: async (rpcUrl, rpcOptions) => {
          rpcCalls.push({ name: new URL(rpcUrl).pathname.split("/").at(-1), body: JSON.parse(rpcOptions.body) });
          return new Response("true", { status: 200, headers: { "content-type": "application/json" } });
        }
      });
      return callbackResponse;
    }
    throw new Error("Unexpected lifecycle fetch " + target.href);
  };
  const spawnImpl = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    queueMicrotask(() => {
      child.stdout.emit("data", Buffer.from("Build output: all modules parsed\\n"));
      child.stderr.emit("data", Buffer.from("Test diagnostic: assertion details\\n"));
      child.emit("close", exitCode);
    });
    return child;
  };
  const result = await executeRunnerJob({
    jobId: lifecycleJob.jobId,
    taskType: lifecycleJob.taskType,
    leaseToken: lifecycleJob.leaseToken,
    leaseSeconds: 120,
    callbackUrl: "https://api.astralore.workers.dev/internal/execution-jobs/" + lifecycleJob.jobId,
    artifact: lifecycleJob.artifact,
    outputUpload: job.outputUpload
  }, {
    ...env,
    ASTRA_RUNNER_IMAGE: env.ASTRA_RUNNER_IMAGE,
    ASTRA_CALLBACK_HOSTS: "api.astralore.workers.dev"
  }, {
    fetchImpl,
    spawnImpl,
    copyOutputImpl: async (_containerName, destination) => {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(destination, Buffer.from("zip-fixture"));
    },
    setIntervalImpl: callback => {
      heartbeatPromise = Promise.resolve().then(callback);
      return 1;
    },
    clearIntervalImpl: () => {}
  });
  await heartbeatPromise;
  return { result, rpcCalls };
}

test("runs a verified source artifact and persists heartbeat plus completion through the real callback handler", async () => {
  const { result, rpcCalls } = await runLifecycle(0);
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(rpcCalls.map(call => call.name), [
    "astra_heartbeat_execution_job",
    "astra_finish_execution_job"
  ]);
  assert.equal(rpcCalls[0].body.p_job_id, jobId);
  assert.equal(rpcCalls[1].body.p_result.summary, "Tests completed in isolated gVisor sandbox.");
  assert.match(rpcCalls[1].body.p_result.diagnostics.stdout, /Build output/);
  assert.match(rpcCalls[1].body.p_result.diagnostics.stderr, /Test diagnostic/);
  assert.equal(rpcCalls[1].body.p_result.behaviorPassport.format, "behavior-passport/v1");
  assert.equal(rpcCalls[1].body.p_result.behaviorPassport.coverage.passed, 1);
  assert.equal(rpcCalls[1].body.p_result.behaviorPassport.observations[0].id, "isolated-test-suite");
});

test("reports sandbox failures through the real callback handler and queue failure RPC", async () => {
  const { result, rpcCalls } = await runLifecycle(1);
  assert.deepEqual(result, { ok: false, errorCode: "SANDBOX_FAILED" });
  assert.deepEqual(rpcCalls.map(call => call.name), [
    "astra_heartbeat_execution_job",
    "astra_fail_execution_job"
  ]);
  assert.equal(rpcCalls[1].body.p_error_code, "SANDBOX_FAILED");
  assert.equal(rpcCalls[1].body.p_retryable, false);
  assert.match(rpcCalls[1].body.p_diagnostics.stdout, /Build output/);
  assert.match(rpcCalls[1].body.p_diagnostics.stderr, /Test diagnostic/);
});


test("rejects runner callbacks when the configured secret is missing, empty, or too short", async () => {
  const base = {
    request: new Request("https://worker.example/internal/execution-jobs/" + jobId + "/heartbeat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leaseToken: job.leaseToken, leaseSeconds: 120 })
    }),
    jobId,
    action: "heartbeat",
    fetchImpl: async () => { throw new Error("Unauthenticated callback must not reach the database"); }
  };
  for (const configuredToken of [undefined, "", "short"]) {
    const response = await handleAstraExecutionRunnerCallback({
      ...base,
      env: {
        SUPABASE_URL: "https://dev.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: "service-role-key-long-enough-for-tests",
        ASTRA_EXECUTION_QUEUE_ENABLED: "true",
        ASTRA_EXECUTION_RUNNER_READY: "true",
        ASTRA_EXECUTION_RUNNER_TOKEN: configuredToken
      }
    });
    assert.equal(response.status, 401);
  }
});

test("gVisor Docker launch consumes shared runtime resource limits", () => {
  const launch = createRunnerLaunchSpec("test");
  const args = buildDockerArgs({ workspace: "/tmp/astra-job-test", image: env.ASTRA_RUNNER_IMAGE, taskType: "test", jobId });
  assert.equal(launch.timeoutSeconds, 240);
  assert.ok(args.includes("--memory=" + launch.memoryMiB + "m"));
  assert.ok(args.includes("--cpus=" + launch.cpuCount));
  assert.ok(args.includes("--pids-limit=" + launch.processLimit));
  assert.ok(args.includes("--network=none"));
  assert.ok(args.includes("--read-only"));
  assert.ok(args.includes("node"));
  assert.ok(args.includes("/opt/astra-runner/execute.mjs"));
});
