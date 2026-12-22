const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SNAPSHOT_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;
const MAX_EXECUTION_SECONDS = 240;
const MAX_VM_EXEC_SECONDS = 300;
const MAX_VM_LIFETIME_SECONDS = 600;
const MAX_FREE_CONCURRENT_VMS = 10;

export const FREESTYLE_COMPATIBILITY_LIMITS = Object.freeze({
  maxFreeConcurrentVms: MAX_FREE_CONCURRENT_VMS,
  maxExecutionSeconds: MAX_EXECUTION_SECONDS,
  maxVmExecSeconds: MAX_VM_EXEC_SECONDS,
  maxVmLifetimeSeconds: MAX_VM_LIFETIME_SECONDS,
});

/**
 * Build the fail-closed VM request for one ASTRA build/test job.
 *
 * A prebuilt, independently verified Node.js 22 snapshot is mandatory:
 * the documented public base snapshots do not establish that Node 22 is
 * available. The VM receives no network permissions and is disposable.
 */
export function createFreestyleJobVmRequest(job, { node22SnapshotId } = {}) {
  if (!job || !UUID.test(job.jobId || "") || !UUID.test(job.leaseToken || "")) {
    throw Object.assign(new Error("Invalid ASTRA execution job envelope."), { code: "ASTRA_JOB_INVALID" });
  }
  if (!["build", "test"].includes(job.taskType)) {
    throw Object.assign(new Error("Freestyle compatibility lane supports build and test only."), { code: "TASK_TYPE_UNSUPPORTED" });
  }
  if (typeof node22SnapshotId !== "string" || !SNAPSHOT_ID.test(node22SnapshotId)) {
    throw Object.assign(new Error("A verified Node.js 22 Freestyle snapshot is required."), { code: "NODE22_SNAPSHOT_REQUIRED" });
  }

  return Object.freeze({
    snapshotId: node22SnapshotId,
    slug: "astra-job-" + job.jobId,
    firewall: Object.freeze({ rules: Object.freeze([]) }),
    autoDeleteSeconds: 0,
    ttlSeconds: MAX_VM_LIFETIME_SECONDS,
    maxRunSeconds: MAX_VM_EXEC_SECONDS,
    metadata: Object.freeze({
      managedBy: "astra",
      workload: "isolated-build-test",
      taskType: job.taskType,
    }),
  });
}

/**
 * The existing ASTRA runner uses a 240-second command budget. This helper
 * rejects a requested timeout that would exceed Freestyle's documented
 * five-minute vm.exec ceiling.
 */
export function validateFreestyleExecutionTimeout(timeoutSeconds = MAX_EXECUTION_SECONDS) {
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > MAX_EXECUTION_SECONDS ||
      timeoutSeconds > MAX_VM_EXEC_SECONDS) {
    throw Object.assign(new Error("Execution timeout exceeds the ASTRA/Freestyle compatibility budget."), {
      code: "EXECUTION_TIMEOUT_UNSUPPORTED",
    });
  }
  return timeoutSeconds;
}
