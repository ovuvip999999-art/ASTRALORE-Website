export const ASTRA_EXECUTION_TASKS = Object.freeze({
  format: Object.freeze({ lane: "inline", resourceClass: "light", requiresIsolation: false }),
  lint: Object.freeze({ lane: "inline", resourceClass: "light", requiresIsolation: false }),
  build: Object.freeze({ lane: "queued", resourceClass: "cpu", requiresIsolation: true }),
  test: Object.freeze({ lane: "queued", resourceClass: "cpu", requiresIsolation: true }),
  browser_test: Object.freeze({ lane: "queued", resourceClass: "browser", requiresIsolation: true })
});

const DEFAULT_LIMITS = Object.freeze({
  maxPendingPerUser: 3,
  maxActivePerUser: 1,
  maxPendingGlobal: 1000,
  maxActiveGlobal: 2,
  maxActiveBrowser: 1
});

function boundedInteger(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function usageCount(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? Math.min(parsed, 100000000) : 0;
}

/**
 * Resolve execution placement without starting work.
 *
 * Queue execution is deliberately disabled by default. A deployment must
 * explicitly enable it only after a real isolated runner fleet is provisioned.
 * This module never executes source code and never assumes that a free tier
 * provides a particular amount of compute.
 */
export function createAstraExecutionPolicy(config = {}) {
  const limits = Object.freeze({
    maxPendingPerUser: boundedInteger(config.maxPendingPerUser, DEFAULT_LIMITS.maxPendingPerUser, 1, 100),
    maxActivePerUser: boundedInteger(config.maxActivePerUser, DEFAULT_LIMITS.maxActivePerUser, 1, 10),
    maxPendingGlobal: boundedInteger(config.maxPendingGlobal, DEFAULT_LIMITS.maxPendingGlobal, 1, 1000000),
    maxActiveGlobal: boundedInteger(config.maxActiveGlobal, DEFAULT_LIMITS.maxActiveGlobal, 1, 256),
    maxActiveBrowser: boundedInteger(config.maxActiveBrowser, DEFAULT_LIMITS.maxActiveBrowser, 1, 64)
  });
  const enabled = config.enabled === true;
  const runnerReady = config.runnerReady === true;

  return Object.freeze({
    limits,
    enabled,
    runnerReady,
    plan(taskType, usage = {}) {
      const task = ASTRA_EXECUTION_TASKS[taskType];
      if (!task) return Object.freeze({ accepted: false, lane: "rejected", code: "UNSUPPORTED_TASK" });
      if (task.lane === "inline") {
        return Object.freeze({ accepted: true, lane: "inline", resourceClass: task.resourceClass, isolated: false });
      }
      if (!enabled) return Object.freeze({ accepted: false, lane: "rejected", code: "EXECUTION_QUEUE_DISABLED" });
      if (!runnerReady) return Object.freeze({ accepted: false, lane: "rejected", code: "ISOLATED_RUNNER_UNAVAILABLE" });

      const pendingUser = usageCount(usage.pendingUser);
      const activeUser = usageCount(usage.activeUser);
      const pendingGlobal = usageCount(usage.pendingGlobal);
      const activeGlobal = usageCount(usage.activeGlobal);
      const activeBrowser = usageCount(usage.activeBrowser);

      if (pendingUser >= limits.maxPendingPerUser) {
        return Object.freeze({ accepted: false, lane: "rejected", code: "USER_QUEUE_LIMIT" });
      }
      if (pendingGlobal >= limits.maxPendingGlobal) {
        return Object.freeze({ accepted: false, lane: "rejected", code: "GLOBAL_QUEUE_BACKPRESSURE" });
      }
      if (activeGlobal >= limits.maxActiveGlobal) {
        return Object.freeze({ accepted: true, lane: "queued", deferred: true, code: "GLOBAL_CAPACITY_BUSY", resourceClass: task.resourceClass, isolated: true });
      }
      if (activeUser >= limits.maxActivePerUser) {
        return Object.freeze({ accepted: true, lane: "queued", deferred: true, code: "USER_CONCURRENCY_BUSY", resourceClass: task.resourceClass, isolated: true });
      }
      if (task.resourceClass === "browser" && activeBrowser >= limits.maxActiveBrowser) {
        return Object.freeze({ accepted: true, lane: "queued", deferred: true, code: "BROWSER_CAPACITY_BUSY", resourceClass: task.resourceClass, isolated: true });
      }
      return Object.freeze({ accepted: true, lane: "queued", deferred: false, resourceClass: task.resourceClass, isolated: true });
    }
  });
}

export const ASTRA_EXECUTION_DEFAULT_LIMITS = DEFAULT_LIMITS;
