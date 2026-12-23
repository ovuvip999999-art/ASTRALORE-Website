import { extractFirstJsonObject } from "./json-extraction.mjs";
import { createUniversalCreationPipeline } from "./universal-creation-pipeline.mjs";
import { createRestrictedStaticProjectRunner } from "./restricted-static-project-runner.mjs";
import { auditStaticProjectDesign } from "./static-project-design-quality.mjs";
import { auditStaticProjectFunctionality } from "./static-project-functionality-quality.mjs";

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
  let functionalityReview = null;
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
      let lastFunctionalityFeedback = "";
      for (let attempt = 0; attempt < 2; attempt++) {
        const plannerRequest = [
          userRequest,
          fileContract,
          lastSafetyError ? "MANIFEST REPAIR REQUIRED: The previous response did not contain a usable file manifest: " + lastSafetyError + ". Do not return an empty steps array. Return ONLY this exact JSON shape, replacing the example file contents with the complete project source: {\\"steps\\":[{\\"kind\\":\\"write_files\\",\\"files\\":[{\\"path\\":\\"index.html\\",\\"content\\":\\"<!doctype html><html><head><title>Project</title></head><body><main><h1>Project</h1></main></body></html>\\"}]},{\\"kind\\":\\"build\\"},{\\"kind\\":\\"test\\"}]}. The write_files.files array must contain all requested source files. Do not return markdown, explanations, tool calls, or any other step kinds." : "",
          lastDesignFeedback ? "VISUAL DESIGN REPAIR REQUIRED: " + lastDesignFeedback + " Regenerate all project files with a stronger visual system while preserving functionality and safety." : "",
          "FUNCTIONAL APPLICATION CONTRACT: Treat every requested interaction as a required working feature, not decorative UI. Every visible button, link-like action, form, search box, filter, tab, and chart control must have a real event handler and a meaningful outcome. For CRUD, implement add, edit, and delete against the same in-memory data collection; re-render the table after every mutation; update totals, averages, and charts from the current data rather than hardcoded sample values. Search and filters must operate on the current collection. Use semantic forms and labels, validate user input, handle empty states, and provide visible success/error feedback. Never use placeholder alerts, dead buttons, TODOs, fake modal claims, or controls that do nothing. Include realistic sample data but compute all displayed totals from the data. The generated source is not executed during static validation, so do not claim runtime testing; still implement complete behavior in local JavaScript.",
          lastFunctionalityFeedback ? "FUNCTIONALITY REPAIR REQUIRED: " + lastFunctionalityFeedback + " Regenerate the project source and ensure every requested behavior is implemented, not merely described." : ""
        ].filter(Boolean).join("\n\n");
        const response = await generatePlan({ request: plannerRequest, tools: [] });
        let plan;
        let steps;
        try {
          plan = parseModelJson(response);
          steps = Array.isArray(plan.steps) ? plan.steps : [];
          // Accept the common compact file-manifest shapes returned by models
          // that omit the workflow wrapper but still provide actual source files.
          if (steps.length === 0) {
            const directFiles = Array.isArray(plan.files) ? plan.files :
              (Array.isArray(plan.project?.files) ? plan.project.files :
              (Array.isArray(plan.artifact?.files) ? plan.artifact.files : null));
            if (directFiles?.length) steps = [{ kind: "write_files", files: directFiles }];
          }
          const kinds = steps.map(item => item?.kind);
          const writeSteps = steps.filter(item => item?.kind === "write_files");
          const buildSteps = steps.filter(item => item?.kind === "build");
          const testSteps = steps.filter(item => item?.kind === "test");
          const unsupported = steps.filter(item => !["write_files", "build", "test"].includes(item?.kind));
          if (unsupported.length || writeSteps.length !== 1 || buildSteps.length > 1 || testSteps.length > 1) {
            throw new Error("Expected exactly one write_files step and at most one each of build and test; received: " +
              (kinds.length ? kinds.map(kind => String(kind || "missing-kind")).join(", ") : "(no steps returned)") +
              ". Connected tools and other step types are unavailable in this workflow.");
          }
          // Some models return the source manifest correctly but omit the two
          // declarative validation stages. These stages are implemented locally
          // and never execute generated source, so safely supply missing stages.
          steps = [
            writeSteps[0],
            buildSteps[0] || { kind: "build" },
            testSteps[0] || { kind: "test" }
          ];
          plan = { ...plan, steps };
        } catch (error) {
          lastSafetyError = "The planner returned an incomplete or invalid project manifest: " +
            String(error?.message || error).slice(0, 320) +
            ". Return one write_files step with files, then build and test; no tools.";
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
          const functionality = auditStaticProjectFunctionality(writeStep.files, userRequest);
          functionalityReview = functionality;
          if (!functionality.ok) {
            lastFunctionalityFeedback = functionality.feedback;
            if (attempt === 1) {
              const error = new Error("ASTRA could not produce a functionally complete static project after automatic repair: " + functionality.feedback);
              error.code = "STATIC_PROJECT_FUNCTIONALITY_QUALITY_FAILED";
              throw error;
            }
            continue;
          }
          return plan;
        } catch (error) {
          if (error?.code === "STATIC_PROJECT_DESIGN_QUALITY_FAILED" || error?.code === "STATIC_PROJECT_FUNCTIONALITY_QUALITY_FAILED") throw error;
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
    qualityReview: designReview,
    functionalityReview
  };
}
