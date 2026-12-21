import { createUniversalCreationPipeline } from "./universal-creation-pipeline.mjs";
import { createRestrictedStaticProjectRunner } from "./restricted-static-project-runner.mjs";

function parseModelJson(value) {
  const raw = typeof value === "string" ? value : "";
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("The project planner did not return a structured plan.");
  return JSON.parse(raw.slice(start, end + 1));
}

/**
 * Standalone static project creation. This path deliberately has no connected
 * app registry, plugin permissions, GitHub access, or external tool discovery.
 * It generates, stages, and validates source files only; generated code is
 * never executed by the Worker.
 */
export async function createStaticProjectArtifact({
  request, context = {}, generatePlan, timeoutMs = 45000
} = {}) {
  if (typeof generatePlan !== "function") throw new TypeError("A project planning provider is required.");
  const runner = createRestrictedStaticProjectRunner();
  let staged = null;
  let buildPassed = false;
  let testPassed = false;
  const pipeline = createUniversalCreationPipeline({
    discoverTools: async () => [],
    planProject: async ({ request: userRequest }) => {
      const response = await generatePlan({ request: userRequest, tools: [] });
      const plan = parseModelJson(response);
      const steps = Array.isArray(plan.steps) ? plan.steps : [];
      const kinds = steps.map(item => item?.kind);
      if (steps.some(item => item?.kind === "tool") ||
          kinds.filter(kind => kind === "write_files").length !== 1 ||
          kinds.filter(kind => kind === "build").length !== 1 ||
          kinds.filter(kind => kind === "test").length !== 1) {
        throw new Error("Standalone project plans must contain source files, build, and test steps only. Connected tools are not available in this workflow.");
      }
      return plan;
    },
    createWorkspace: async () => ({
      files: [],
      async writeFiles(files) {
        this.files.push(...files);
        return { written: files.length };
      }
    }),
    buildProject: async ({ workspace }) => {
      staged = runner.stage({ files: workspace.files });
      buildPassed = true;
      return { ok: true, mode: staged.mode, fileCount: staged.summary.fileCount };
    },
    testProject: async ({ workspace }) => {
      if (!staged || staged.files.length !== workspace.files.length) throw new Error("Static staging verification failed.");
      testPassed = true;
      return { ok: true, checks: ["manifest-limits", "file-types", "html-safety", "local-references"], warnings: staged.warnings.length };
    },
    verifyProject: async ({ workspace, results }) => ({
      ok: Boolean(staged && workspace.files.length > 0 &&
        staged.files.length === workspace.files.length && buildPassed && testPassed &&
        results.some(item => item?.checks?.includes("manifest-limits"))),
      artifactReady: Boolean(staged),
      fileCount: workspace.files.length
    }),
    timeoutMs
  });
  const result = await pipeline.run(request, context);
  if (!result.ok) return result;
  const manifest = staged.files.map(file => ({ path: file.path, content: file.content }));
  return {
    ok: true,
    mode: "static-source-only",
    execution: "not-executed",
    artifact: {
      name: "astra-static-project",
      entry: staged.entry,
      files: manifest,
      summary: staged.summary,
      warnings: staged.warnings
    },
    trace: result.trace,
    verification: result.verification
  };
}
