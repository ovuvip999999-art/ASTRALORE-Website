import test from "node:test";
import assert from "node:assert/strict";
import {
  createFreestyleJobVmRequest,
  FREESTYLE_COMPATIBILITY_LIMITS,
  validateFreestyleExecutionTimeout,
} from "./freestyle-execution-profile.mjs";

const job = {
  jobId: "22222222-2222-4222-8222-222222222222",
  leaseToken: "44444444-4444-4444-8444-444444444444",
  taskType: "build",
};

test("Freestyle profile maps an ASTRA build job to a disposable, network-isolated VM", () => {
  const request = createFreestyleJobVmRequest(job, { node22SnapshotId: "astra/node22-offline-v1" });
  assert.equal(request.snapshotId, "astra/node22-offline-v1");
  assert.equal(request.slug, "astra-job-" + job.jobId);
  assert.deepEqual(request.firewall, { rules: [] });
  assert.equal(request.autoDeleteSeconds, 0);
  assert.equal(request.ttlSeconds, 600);
  assert.equal(request.maxRunSeconds, 300);
  assert.deepEqual(request.metadata, {
    managedBy: "astra",
    workload: "isolated-build-test",
    taskType: "build",
  });
  assert.equal("env" in request, false);
  assert.equal("secrets" in request, false);
});

test("Freestyle profile supports the ASTRA test task", () => {
  const request = createFreestyleJobVmRequest({ ...job, taskType: "test" }, {
    node22SnapshotId: "astra/node22-offline-v1",
  });
  assert.equal(request.metadata.taskType, "test");
});

test("profile fails closed without a verified Node 22 snapshot", () => {
  assert.throws(
    () => createFreestyleJobVmRequest(job),
    error => error.code === "NODE22_SNAPSHOT_REQUIRED",
  );
  assert.throws(
    () => createFreestyleJobVmRequest(job, { node22SnapshotId: " " }),
    error => error.code === "NODE22_SNAPSHOT_REQUIRED",
  );
});

test("profile rejects malformed jobs and unsupported task types", () => {
  assert.throws(
    () => createFreestyleJobVmRequest({ ...job, jobId: "bad" }, { node22SnapshotId: "astra/node22-offline-v1" }),
    error => error.code === "ASTRA_JOB_INVALID",
  );
  assert.throws(
    () => createFreestyleJobVmRequest({ ...job, taskType: "browser" }, { node22SnapshotId: "astra/node22-offline-v1" }),
    error => error.code === "TASK_TYPE_UNSUPPORTED",
  );
});

test("ASTRA's four-minute command budget fits Freestyle's five-minute vm.exec ceiling", () => {
  assert.equal(validateFreestyleExecutionTimeout(), 240);
  assert.throws(() => validateFreestyleExecutionTimeout(300), error => error.code === "EXECUTION_TIMEOUT_UNSUPPORTED");
  assert.equal(FREESTYLE_COMPATIBILITY_LIMITS.maxVmExecSeconds, 300);
  assert.equal(FREESTYLE_COMPATIBILITY_LIMITS.maxFreeConcurrentVms, 10);
  assert.throws(() => validateFreestyleExecutionTimeout(301), error => error.code === "EXECUTION_TIMEOUT_UNSUPPORTED");
  assert.throws(() => validateFreestyleExecutionTimeout(0), error => error.code === "EXECUTION_TIMEOUT_UNSUPPORTED");
});
