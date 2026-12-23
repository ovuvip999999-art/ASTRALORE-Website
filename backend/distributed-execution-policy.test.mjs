import test from "node:test";
import assert from "node:assert/strict";
import {
  ASTRA_EXECUTION_TASKS,
  ASTRA_EXECUTION_DEFAULT_LIMITS,
  createAstraExecutionPolicy
} from "./distributed-execution-policy.mjs";

test("keeps ordinary formatting and linting out of the build queue", () => {
  const policy = createAstraExecutionPolicy();
  assert.deepEqual(policy.plan("format"), {
    accepted: true, lane: "inline", resourceClass: "light", isolated: false
  });
  assert.deepEqual(policy.plan("lint"), {
    accepted: true, lane: "inline", resourceClass: "light", isolated: false
  });
});

test("fails closed until an isolated runner fleet is explicitly ready", () => {
  const disabled = createAstraExecutionPolicy({ enabled: true, runnerReady: false });
  assert.equal(disabled.plan("build").code, "ISOLATED_RUNNER_UNAVAILABLE");
  const notEnabled = createAstraExecutionPolicy({ runnerReady: true });
  assert.equal(notEnabled.plan("test").code, "EXECUTION_QUEUE_DISABLED");
});

test("admits build work only when queue and isolated runner are enabled", () => {
  const policy = createAstraExecutionPolicy({ enabled: true, runnerReady: true });
  assert.deepEqual(policy.plan("build"), {
    accepted: true, lane: "queued", deferred: false, resourceClass: "cpu", isolated: true
  });
  assert.deepEqual(policy.plan("browser_test"), {
    accepted: true, lane: "queued", deferred: false, resourceClass: "browser", isolated: true
  });
});

test("enforces per-user and global backpressure", () => {
  const policy = createAstraExecutionPolicy({
    enabled: true, runnerReady: true,
    maxPendingPerUser: 2, maxActivePerUser: 1, maxPendingGlobal: 5, maxActiveGlobal: 2
  });
  assert.equal(policy.plan("build", { pendingUser: 2 }).code, "USER_QUEUE_LIMIT");
  assert.equal(policy.plan("build", { pendingGlobal: 5 }).code, "GLOBAL_QUEUE_BACKPRESSURE");
  const saturated = policy.plan("build", { activeGlobal: 2 });
  assert.equal(saturated.accepted, true);
  assert.equal(saturated.deferred, true);
  assert.equal(saturated.code, "GLOBAL_CAPACITY_BUSY");
  assert.equal(policy.plan("build", { activeUser: 1 }).code, "USER_CONCURRENCY_BUSY");
});

test("applies a separate browser concurrency ceiling", () => {
  const policy = createAstraExecutionPolicy({
    enabled: true, runnerReady: true, maxActiveGlobal: 4, maxActiveBrowser: 1
  });
  const browserBusy = policy.plan("browser_test", { activeBrowser: 1 });
  assert.equal(browserBusy.accepted, true);
  assert.equal(browserBusy.deferred, true);
  assert.equal(browserBusy.code, "BROWSER_CAPACITY_BUSY");
  assert.equal(policy.plan("build", { activeBrowser: 1 }).accepted, true);
});

test("rejects unsupported task types and clamps invalid configuration to safe defaults", () => {
  const policy = createAstraExecutionPolicy({
    enabled: true, runnerReady: true, maxActiveGlobal: 999999, maxPendingPerUser: -1
  });
  assert.equal(policy.plan("deploy").code, "UNSUPPORTED_TASK");
  assert.equal(policy.limits.maxActiveGlobal, ASTRA_EXECUTION_DEFAULT_LIMITS.maxActiveGlobal);
  assert.equal(policy.limits.maxPendingPerUser, ASTRA_EXECUTION_DEFAULT_LIMITS.maxPendingPerUser);
  assert.deepEqual(Object.keys(ASTRA_EXECUTION_TASKS).sort(), ["browser_test", "build", "format", "lint", "test"]);
});
