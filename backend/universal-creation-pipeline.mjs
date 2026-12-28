const MAX_FILES = 40;
const MAX_FILE_BYTES = 40000;
const MAX_TOTAL_BYTES = 250000;
const MAX_STEPS = 8;
const PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!.*[\\\\:*?"<>|])(?:[A-Za-z0-9_.@+-]+\/)*[A-Za-z0-9_.@+-]+$/;

function record(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null));
}
function safePath(value) {
  return typeof value === "string" && value.length <= 180 && PATH.test(value) &&
    !value.split("/").some(part => part.startsWith(".") && part !== ".well-known");
}
function boundedText(value, max = MAX_FILE_BYTES) {
  return typeof value === "string" && value.length <= max && !value.includes("\\0");
}
function normalizeManifest(manifest) {
  if (!record(manifest) || !Array.isArray(manifest.files) || manifest.files.length < 1 ||
      manifest.files.length > MAX_FILES) throw new TypeError("Project manifest is invalid.");
  const seen = new Set();
  let total = 0;
  const files = manifest.files.map(file => {
    if (!record(file) || !safePath(file.path) || !boundedText(file.content) || seen.has(file.path)) {
      throw new TypeError("Project contains an invalid or duplicate file.");
    }
    seen.add(file.path);
    total += file.content.length;
    return Object.freeze({ path: file.path, content: file.content });
  });
  if (total > MAX_TOTAL_BYTES) throw new TypeError("Project exceeds the safe total size limit.");
  return Object.freeze(files);
}
function timeout(promise, ms, label) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + " timed out.")), ms); })
  ]).finally(() => clearTimeout(timer));
}

/**
 * Provider-independent project pipeline. Planning is supplied by the existing
 * model planner; this layer validates, stages, builds, tests and verifies only
 * through explicitly injected adapters. It never evaluates user source itself.
 */
export function createUniversalCreationPipeline({
  discoverTools,
  planProject,
  createWorkspace,
  buildProject,
  testProject,
  verifyProject,
  recoverProject,
  requestApproval,
  timeoutMs = 30000,
  planTimeoutMs = 600000
} = {}) {
  for (const [name, fn] of Object.entries({
    discoverTools, planProject, createWorkspace, buildProject, testProject, verifyProject
  })) if (typeof fn !== "function") throw new TypeError("Missing pipeline adapter: " + name);
  if (recoverProject !== undefined && typeof recoverProject !== "function") throw new TypeError("Recovery adapter is invalid.");
  if (requestApproval !== undefined && typeof requestApproval !== "function") throw new TypeError("Approval adapter is invalid.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw new TypeError("Pipeline timeout is invalid.");
  if (!Number.isInteger(planTimeoutMs) || planTimeoutMs < 100 || planTimeoutMs > 600000) throw new TypeError("Project planning timeout is invalid.");

  return Object.freeze({
    async run(request, context = {}) {
      if (typeof request !== "string" || !request.trim() || request.length > 4000) {
        return { ok: false, stage: "request", error: "Project request is invalid." };
      }
      const trace = [];
      let activeStage = "pipeline";
      const step = async (name, operation) => {
        activeStage = name;
        try {
          const result = await timeout(operation(), name === "plan" ? planTimeoutMs : timeoutMs, name);
          trace.push({ stage: name, ok: true });
          return result;
        } catch (error) {
          trace.push({ stage: name, ok: false });
          throw error;
        }
      };
      try {
        const catalog = await step("discover", () => discoverTools({ request, context }));
        if (!Array.isArray(catalog) || catalog.length > 80) throw new Error("Tool discovery returned an invalid catalog.");
        const plan = await step("plan", () => planProject({ request, tools: catalog, context }));
        if (!record(plan) || !Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > MAX_STEPS) {
          throw new Error("Planner returned an invalid project plan.");
        }
        const normalized = [];
        for (const item of plan.steps) {
          if (!record(item) || typeof item.kind !== "string" ||
              !["tool", "write_files", "build", "test"].includes(item.kind)) {
            throw new Error("Project plan contains an unsupported step.");
          }
          if (item.kind === "tool" && (typeof item.toolId !== "string" || !catalog.some(tool => tool.id === item.toolId))) {
            throw new Error("Project plan references an undiscovered tool.");
          }
          if (item.kind === "write_files") normalized.push({ kind: item.kind, files: normalizeManifest({ files: item.files }) });
          else normalized.push(item);
        }
        const writes = normalized.some(item => item.kind === "write_files");
        if (writes && (!normalized.some(item => item.kind === "build") || !normalized.some(item => item.kind === "test"))) {
          throw new Error("File-generation plans must include explicit build and test stages.");
        }
        const consequential = normalized.some(item => item.kind === "tool" && catalog.find(tool => tool.id === item.toolId)?.sideEffect === true);
        if (consequential) {
          if (typeof requestApproval !== "function") throw new Error("Approval service is unavailable; consequential actions are blocked.");
          const approved = await step("approval", () => requestApproval({
            request, plan: normalized, userId: context.userId || null,
            summary: "ASTRA proposes " + normalized.filter(item => item.kind === "tool" && item.sideEffect).length + " consequential action(s)."
          }));
          if (approved !== true) return { ok: false, stage: "approval", cancelled: true, trace };
        }
        const workspace = await step("workspace", () => createWorkspace({ request, plan: normalized, context }));
        if (!workspace || typeof workspace !== "object") throw new Error("Workspace adapter did not return a workspace.");
        if (writes && typeof workspace.writeFiles !== "function") throw new Error("Workspace cannot write project files.");
        const results = [];
        for (const item of normalized) {
          if (item.kind === "tool") {
            const tool = catalog.find(candidate => candidate.id === item.toolId);
            if (tool.sideEffect && !consequential) throw new Error("Side-effecting tool was not approval-gated.");
            if (typeof tool.execute !== "function") throw new Error("Discovered tool has no execution adapter.");
            results.push(await step("tool:" + item.toolId, () => tool.execute(item.input || {}, { workspace, context })));
          } else if (item.kind === "write_files") {
            results.push(await step("write_files", () => workspace.writeFiles(item.files)));
          } else if (item.kind === "build") {
            results.push(await step("build", () => buildProject({ workspace, spec: item.spec || {}, context })));
          } else if (item.kind === "test") {
            results.push(await step("test", () => testProject({ workspace, spec: item.spec || {}, context })));
          }
        }
        const verification = await step("verify", () => verifyProject({ workspace, results, context }));
        if (!record(verification) || verification.ok !== true) {
          // The adapter call completed, but semantic verification failed.
          // Reflect that distinction in the trace instead of reporting verify: ok.
          const verificationTrace = trace[trace.length - 1];
          if (verificationTrace?.stage === "verify") verificationTrace.ok = false;
          throw new Error(typeof verification?.error === "string" ? verification.error : "Project verification did not pass.");
        }
        return { ok: true, stage: "complete", trace, results, verification };
      } catch (error) {
        const failed = activeStage;
        let recovery = null;
        if (typeof recoverProject === "function") {
          try { recovery = await timeout(recoverProject({ request, failedStage: failed, trace, context }), timeoutMs, "Recovery"); }
          catch { recovery = { ok: false, message: "Recovery could not complete." }; }
        }
        return { ok: false, stage: failed, error: error instanceof Error ? error.message : "Project pipeline failed.", errorName: String(error?.name || "Error").slice(0, 80), errorCode: typeof error?.code === "string" ? error.code.slice(0, 80) : null, trace, recovery };
      }
    }
  });
}
