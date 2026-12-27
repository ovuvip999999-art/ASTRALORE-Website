import { normalizeExecutionDiagnostics } from "./execution-diagnostics.mjs";
import { createBehaviorPassport, verifyBehaviorPassport } from "./behavior-passport.mjs";

const MAX_TASK_LENGTH = 8000;
const MAX_PLAN_STEPS = 20;
const MAX_CHANGED_FILES = 100;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_REPAIR_ITERATIONS = 3;
const ALLOWED_CHECKS = new Set(["typecheck", "lint", "test", "build", "security"]);
const FORBIDDEN_SEGMENTS = new Set([".git", "node_modules", ".next", "dist", "coverage"]);

function isRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null));
}
function safePath(value) {
  if (typeof value !== "string" || !value || value.length > 240 ||
      value.startsWith("/") || value.includes("\\") || /[<>:"|?*\0]/.test(value)) return false;
  const parts = value.split("/");
  return parts.every(part => part && part !== "." && part !== ".." &&
    !FORBIDDEN_SEGMENTS.has(part.toLowerCase()) && !part.startsWith(".env"));
}
function normalizePatch(value) {
  if (!isRecord(value) || Object.keys(value).some(key => !["files", "deletions"].includes(key)) ||
      (value.files !== undefined && !Array.isArray(value.files)) ||
      (value.deletions !== undefined && !Array.isArray(value.deletions))) {
    throw new TypeError("The coding agent returned an invalid file patch.");
  }
  const sourceFiles = value.files || [];
  const deletions = value.deletions || [];
  if (sourceFiles.length + deletions.length < 1 ||
      sourceFiles.length + deletions.length > MAX_CHANGED_FILES) {
    throw new TypeError("The coding agent returned an invalid number of file operations.");
  }
  const seen = new Set();
  let total = 0;
  const files = sourceFiles.map(file => {
    if (!isRecord(file) || Object.keys(file).some(key => !["path", "content"].includes(key)) ||
        !safePath(file.path) || typeof file.content !== "string" || file.content.includes("\0") ||
        new TextEncoder().encode(file.content).byteLength > MAX_FILE_BYTES) {
      throw new TypeError("The coding agent returned an unsafe or oversized file.");
    }
    const key = file.path.toLocaleLowerCase("en-US");
    if (seen.has(key)) throw new TypeError("The coding agent returned duplicate file paths.");
    seen.add(key);
    total += new TextEncoder().encode(file.content).byteLength;
    return Object.freeze({ path: file.path, content: file.content });
  });
  const normalizedDeletions = deletions.map(path => {
    if (!safePath(path)) throw new TypeError("The coding agent returned an unsafe deletion path.");
    const key = path.toLocaleLowerCase("en-US");
    if (seen.has(key)) throw new TypeError("The coding agent returned duplicate file operations.");
    seen.add(key);
    return path;
  });
  if (total > MAX_TOTAL_BYTES) throw new TypeError("The coding agent patch exceeds the total size limit.");
  return Object.freeze({ files: Object.freeze(files), deletions: Object.freeze(normalizedDeletions) });
}
function normalizePlan(value) {
  if (!isRecord(value) || typeof value.summary !== "string" ||
      !value.summary.trim() || value.summary.length > 2000 ||
      !Array.isArray(value.steps) || value.steps.length < 1 ||
      value.steps.length > MAX_PLAN_STEPS ||
      !Array.isArray(value.checks) || value.checks.length < 1 || value.checks.length > ALLOWED_CHECKS.size ||
      value.checks.some(check => !ALLOWED_CHECKS.has(check)) ||
      new Set(value.checks).size !== value.checks.length) {
    throw new TypeError("The coding agent returned an invalid implementation plan.");
  }
  const steps = value.steps.map((step, index) => {
    if (!isRecord(step) || typeof step.title !== "string" || !step.title.trim() ||
        step.title.length > 180 || typeof step.description !== "string" ||
        !step.description.trim() || step.description.length > 1200) {
      throw new TypeError("The coding plan contains an invalid step at position " + (index + 1) + ".");
    }
    return Object.freeze({ title: step.title.trim(), description: step.description.trim() });
  });
  return Object.freeze({
    summary: value.summary.trim(),
    steps: Object.freeze(steps),
    checks: Object.freeze([...value.checks])
  });
}
function traceEntry(stage, ok, details = {}) {
  return Object.freeze({ stage, ok, ...details });
}

/**
 * Adapter-driven coding-agent loop.
 *
 * The model proposes plans and file contents only. It never supplies shell
 * commands, permissions, user identity, runner credentials, or deployment
 * authority. Check names are allowlisted and mapped by the trusted runner.
 * Applying patches is confined to the user's isolated workspace. Publishing,
 * pushing, merging, or deploying is deliberately outside this runtime.
 */
export function createNovaCodingAgent({
  inspectWorkspace,
  planTask,
  proposePatch,
  applyPatch,
  runChecks,
  diagnoseFailures,
  createCheckpoint,
  restoreCheckpoint,
  maxRepairIterations = MAX_REPAIR_ITERATIONS
} = {}) {
  const adapters = { inspectWorkspace, planTask, proposePatch, applyPatch, runChecks, diagnoseFailures, createCheckpoint, restoreCheckpoint };
  for (const [name, fn] of Object.entries(adapters)) {
    if (typeof fn !== "function") throw new TypeError("Missing Nova coding-agent adapter: " + name);
  }
  if (!Number.isInteger(maxRepairIterations) || maxRepairIterations < 0 ||
      maxRepairIterations > MAX_REPAIR_ITERATIONS) {
    throw new TypeError("Nova repair iteration limit is invalid.");
  }

  return Object.freeze({
    async run({ task, workspaceId, signal, onEvent } = {}, context = {}) {
      if (typeof task !== "string" || !task.trim() || task.length > MAX_TASK_LENGTH ||
          typeof workspaceId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(workspaceId)) {
        return { ok: false, status: "invalid_request", trace: [], error: "A valid task and workspace are required." };
      }
      if (signal?.aborted) return { ok: false, status: "cancelled", trace: [] };

      const trace = [];
      const emit = async (stage, ok, details = {}) => {
        const entry = traceEntry(stage, ok, details);
        trace.push(entry);
        if (typeof onEvent === "function") {
          try { await onEvent(entry); } catch { /* Progress delivery must never break a coding task. */ }
        }
      };
      let checkpoint;
      let changedFiles = [];
      let workspace;
      try {
        workspace = await inspectWorkspace({ workspaceId, context, signal });
        if (!isRecord(workspace) || workspace.workspaceId !== workspaceId ||
            !Array.isArray(workspace.files) || workspace.files.length > 5000) {
          throw new Error("Workspace inspection returned an invalid manifest.");
        }
        await emit("inspect", true, { fileCount: workspace.files.length });

        const planRaw = await planTask({ task: task.trim(), workspace, context, signal });
        const plan = normalizePlan(planRaw);
        await emit("plan", true, { stepCount: plan.steps.length, checks: plan.checks, summary: plan.summary, steps: plan.steps });

        checkpoint = await createCheckpoint({ workspaceId, workspace, context, signal });
        if (checkpoint === undefined || checkpoint === null) {
          throw new Error("Workspace checkpoint could not be created.");
        }
        await emit("checkpoint", true);

        let diagnostics = [];
        let lastChecks = [];
        for (let iteration = 0; iteration <= maxRepairIterations; iteration++) {
          if (signal?.aborted) throw Object.assign(new Error("Cancelled"), { code: "CANCELLED" });

          const patchRaw = await proposePatch({
            task: task.trim(), workspace, plan, diagnostics,
            iteration, previousChecks: lastChecks, context, signal
          });
          const patch = normalizePatch(patchRaw);
          const operationPaths = [...patch.files.map(file => file.path), ...patch.deletions];
          const applied = await applyPatch({
            workspaceId, files: patch.files, deletions: patch.deletions,
            checkpoint, iteration, context, signal
          });
          if (!isRecord(applied) || applied.ok !== true ||
              !Array.isArray(applied.changedFiles) ||
              applied.changedFiles.length !== operationPaths.length ||
              applied.changedFiles.some(path => !operationPaths.includes(path))) {
            throw new Error("Workspace adapter did not confirm the exact applied patch.");
          }
          changedFiles = [...new Set([...changedFiles, ...applied.changedFiles])];
          await emit("edit", true, { iteration, fileCount: operationPaths.length, files: operationPaths });

          const checkResult = await runChecks({
            workspaceId, checks: plan.checks, context, signal
          });
          if (signal?.aborted) throw Object.assign(new Error("Cancelled"), { code: "CANCELLED" });
          if (!isRecord(checkResult) || !Array.isArray(checkResult.results) ||
              checkResult.results.length !== plan.checks.length ||
              checkResult.results.some(item => !isRecord(item) ||
                !plan.checks.includes(item.check) || typeof item.ok !== "boolean") ||
              new Set(checkResult.results.map(item => item.check)).size !== plan.checks.length) {
            throw new Error("The trusted runner returned an invalid check report.");
          }
          lastChecks = checkResult.results.map(item => ({
            check: item.check, ok: item.ok,
            summary: typeof item.summary === "string" ? item.summary.slice(0, 2000) : "",
            ...(normalizeExecutionDiagnostics(item.diagnostics) ? { diagnostics: normalizeExecutionDiagnostics(item.diagnostics) } : {})
          }));
          await emit("verify", lastChecks.every(item => item.ok), {
            iteration, checks: lastChecks
          });

          if (lastChecks.every(item => item.ok)) {
            let behaviorPassport = null;
            if (checkResult.behaviorPassport !== undefined || checkResult.behaviorEvidence !== undefined) {
              try {
                if (checkResult.behaviorPassport !== undefined) {
                  const verification = await verifyBehaviorPassport(checkResult.behaviorPassport);
                  if (!verification.valid) throw new TypeError("The isolated runner returned an invalid Behavior Passport.");
                  behaviorPassport = checkResult.behaviorPassport;
                } else {
                  behaviorPassport = await createBehaviorPassport(checkResult.behaviorEvidence);
                }
                await emit("passport", true, {
                  name: behaviorPassport.subject.name,
                  version: behaviorPassport.subject.version,
                  digest: behaviorPassport.integrity.digest,
                  source: checkResult.behaviorPassport !== undefined ? "isolated-runner" : "trusted-check-adapter"
                });
              } catch (error) {
                await emit("passport", false, {
                  error: String(error?.message || "Behavior evidence could not be packaged.").slice(0, 300)
                });
              }
            }
            return {
              ok: true, status: "verified", summary: plan.summary,
              changedFiles, checks: lastChecks, repairIterations: iteration, trace,
              ...(behaviorPassport ? { behaviorPassport } : {})
            };
          }
          if (iteration === maxRepairIterations) break;

          const diagnosis = await diagnoseFailures({
            task: task.trim(), plan, failedChecks: lastChecks.filter(item => !item.ok),
            workspace, iteration, context, signal
          });
          if (!Array.isArray(diagnosis) || diagnosis.length > 20 ||
              diagnosis.some(item => typeof item !== "string" || item.length > 2000)) {
            throw new Error("Failure diagnosis returned an invalid report.");
          }
          diagnostics = diagnosis;
          await emit("diagnose", true, { issueCount: diagnostics.length, diagnostics });
        }

        await restoreCheckpoint({ workspaceId, checkpoint, context, signal });
        await emit("rollback", true);
        return {
          ok: false, status: "checks_failed", summary: plan.summary,
          changedFiles: [], checks: lastChecks, repairIterations: maxRepairIterations,
          rollbackConfirmed: true, trace,
          error: "The project did not pass verification after the bounded repair attempts; workspace changes were rolled back."
        };
      } catch (error) {
        let rollbackConfirmed = false;
        if (checkpoint !== undefined && checkpoint !== null) {
          try {
            await restoreCheckpoint({ workspaceId, checkpoint, context, signal: undefined });
            rollbackConfirmed = true;
            trace.push(traceEntry("rollback", true));
          } catch {
            await emit("rollback", false);
          }
        }
        const cancelled = error?.code === "CANCELLED" || signal?.aborted;
        return {
          ok: false,
          status: cancelled ? "cancelled" : "failed",
          changedFiles: rollbackConfirmed ? [] : changedFiles,
          rollbackConfirmed,
          trace,
          error: cancelled ? "Coding task was cancelled." :
            (typeof error?.message === "string" ? error.message.slice(0, 500) : "Coding task failed.")
        };
      }
    }
  });
}
