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
 * Executes only a static-source project workflow. Connected tools are
 * discovered dynamically but only read-only tools with explicit grants are
 * exposed to the planner. No generated code is executed.
 */
export async function createStaticProjectArtifact({
  request, context = {}, registry, permissionsForTool = () => [],
  generatePlan, timeoutMs = 45000
} = {}) {
  if (!registry || typeof registry.describe !== "function" ||
      typeof registry.validate !== "function" || typeof registry.execute !== "function") {
    throw new TypeError("A connected ASTRA tool registry is required.");
  }
  if (typeof generatePlan !== "function") throw new TypeError("A project planning provider is required.");
  const catalog = registry.describe().filter(tool => tool.sideEffect !== true &&
    tool.permissions.every(permission => permissionsForTool(tool.id).includes(permission)));
  const toolAdapters = new Map(catalog.map(tool => [tool.id, tool]));
  const runner = createRestrictedStaticProjectRunner();
  let staged = null;
  let buildPassed = false;
  let testPassed = false;
  const pipeline = createUniversalCreationPipeline({
    discoverTools: async () => catalog.map(tool => ({
      id: tool.id, name: tool.name, description: tool.description,
      sideEffect: false,
      execute: async (input) => {
        const validation = registry.validate(tool.id, input);
        if (!validation.ok) throw new Error("A discovered read-only tool rejected its input.");
        const result = await registry.execute(tool.id, validation.input, {
          permissions: permissionsForTool(tool.id), approved: false,
          userId: context.userId, requestId: context.requestId
        });
        if (!result.ok) throw new Error(result.error || "Read-only tool failed.");
        return result.output;
      }
    })),
    planProject: async ({ request: userRequest, tools }) => {
      const response = await generatePlan({
        request: userRequest,
        tools: tools.map(({ id, name, description }) => ({ id, name, description }))
      });
      const plan = parseModelJson(response);
      const kinds = Array.isArray(plan.steps) ? plan.steps.map(item => item?.kind) : [];
      if (kinds.filter(kind => kind === "write_files").length !== 1 ||
          kinds.filter(kind => kind === "build").length !== 1 ||
          kinds.filter(kind => kind === "test").length !== 1) {
        throw new Error("The static project plan must include one source-file, build, and test step. No project was saved.");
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
