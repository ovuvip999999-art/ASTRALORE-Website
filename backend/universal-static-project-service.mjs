import { extractFirstJsonObject } from "./json-extraction.mjs";
import { createUniversalCreationPipeline } from "./universal-creation-pipeline.mjs";
import { createRestrictedStaticProjectRunner } from "./restricted-static-project-runner.mjs";
import { auditStaticProjectDesign } from "./static-project-design-quality.mjs";

function parseModelJson(value) {
  const parsed = extractFirstJsonObject(typeof value === "string" ? value : "");
  if (!parsed) throw new Error("The project planner did not return a complete valid JSON plan.");
  return parsed;
}

/**
 * Standalone static project creation. This path deliberately has no connected
 * app registry, plugin permissions, GitHub access, or external tool discovery.
 * It generates, stages, and validates source files only; generated code is
 * never executed by the Worker.
 */
export async function createStaticProjectArtifact({
  request, context = {}, generatePlan, timeoutMs = 45000, planTimeoutMs = 600000
} = {}) {
  if (typeof generatePlan !== "function") throw new TypeError("A project planning provider is required.");
  const runner = createRestrictedStaticProjectRunner();
  let staged = null;
  let buildPassed = false;
  let testPassed = false;
  let designReview = null;
  const pipeline = createUniversalCreationPipeline({
    discoverTools: async () => [],
    planProject: async ({ request: userRequest }) => {
      const fileContract = [
        "STATIC WEBSITE FILE-SAFETY CONTRACT:",
        "- Generate HTML, CSS, and JavaScript as separate local files.",
        "- Never put executable JavaScript inside HTML script tags; put it in a local app.js file.",
        "- Link local JavaScript with <script src=\"app.js\" defer></script> and local CSS with <link rel=\"stylesheet\" href=\"styles.css\">.",
        "- Implement interactions in app.js with addEventListener; never use inline onclick/onchange/on* attributes.",
        "- Do not load executable scripts from remote URLs, CDNs, or third-party hosts.",
        "- Do not use javascript: URLs, eval, or dynamic code execution.",
        "- Do not use inline script blocks. Static HTML may contain ordinary markup and non-executable content.",
        "- Keep the exact user-requested behavior; if it is interactive, use the separate local app.js file.",
        "- Return exactly one write_files step, one build step, and one test step; no connected tools."
      ].join("\n");
      let lastSafetyError = "";
      let lastDesignFeedback = "";
      for (let attempt = 0; attempt < 2; attempt++) {
        const plannerRequest = [
          userRequest,
          fileContract,
          lastSafetyError ? "REPAIR REQUIRED: Your previous files failed ASTRA static safety validation: " + lastSafetyError + ". Regenerate all files to satisfy the file contract." : "",
          lastDesignFeedback ? "VISUAL DESIGN REPAIR REQUIRED: " + lastDesignFeedback + " Regenerate all project files with a stronger visual system while preserving functionality and safety." : ""
        ].filter(Boolean).join("\n\n");
        const response = await generatePlan({ request: plannerRequest, tools: [] });
        let plan;
        let steps;
        try {
          plan = parseModelJson(response);
          steps = Array.isArray(plan.steps) ? plan.steps : [];
          const kinds = steps.map(item => item?.kind);
          if (steps.some(item => item?.kind === "tool") ||
              kinds.filter(kind => kind === "write_files").length !== 1 ||
              kinds.filter(kind => kind === "build").length !== 1 ||
              kinds.filter(kind => kind === "test").length !== 1) {
            throw new Error("Standalone project plans must contain source files, build, and test steps only. Connected tools are not available in this workflow.");
          }
        } catch (error) {
          lastSafetyError = "The planner returned an incomplete or invalid project manifest: " +
            String(error?.message || error).slice(0, 220);
          if (attempt === 1) throw new Error("ASTRA could not produce a valid static project after one automatic manifest repair: " + lastSafetyError);
          continue;
        }
        try {
          const writeStep = steps.find(item => item?.kind === "write_files");
          runner.stage({ files: writeStep.files });
          const review = auditStaticProjectDesign(writeStep.files);
          designReview = review;
          if (!review.ok) {
            lastDesignFeedback = review.feedback;
            if (attempt === 1) {
              const error = new Error("ASTRA could not produce a visually complete static project after automatic design repair: " + review.feedback);
              error.code = "STATIC_PROJECT_DESIGN_QUALITY_FAILED";
              throw error;
            }
            continue;
          }
          return plan;
        } catch (error) {
          if (error?.code === "STATIC_PROJECT_DESIGN_QUALITY_FAILED") throw error;
          lastSafetyError = error instanceof Error ? error.message : "Static project safety validation failed.";
          if (attempt === 1) throw new Error("ASTRA could not produce a safe static project after one automatic repair: " + lastSafetyError);
        }
      }
      throw new Error("ASTRA could not produce a valid static project.");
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
    timeoutMs,
    planTimeoutMs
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
    verification: result.verification,
    qualityReview: designReview
  };
}
