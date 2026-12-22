import { classifyAstraIntent } from "./intent-router.mjs";
import { validateNodeProjectFiles } from "./node-project-service.mjs";

const BUILD_REQUEST = /\bbuild\s+and\s+test\b|\b(?:run|execute)\s+(?:the\s+)?build\b|\bcompile\b|\bbundle\b|\bbuild\s+(?:this|the|my)?\s*(?:node(?:\.js)?\s+)?project\b/i;
const TEST_REQUEST = /\b(?:run|execute)\s+(?:the\s+)?tests?\b|\btest\s+(?:this|the|my)\s+(?:node(?:\.js)?\s+)?project\b|\btest\s+(?:the\s+)?(?:node|npm)\s+project\b/i;

/**
 * Decide whether a user explicitly requested isolated Node build/test work.
 * This is a routing policy only: it never uploads source or starts a job.
 */
export function routeAstraExecutionRequest({ message, files, approvedTaskType } = {}) {
  if (typeof message !== "string" || !message.trim() || message.length > 8000) {
    return { ok: false, status: "invalid_request", error: "A valid user request is required." };
  }

  const route = classifyAstraIntent(message);
  const hasApprovedTask = approvedTaskType === "build" || approvedTaskType === "test";
  const wantsBuild = hasApprovedTask ? approvedTaskType === "build" : BUILD_REQUEST.test(message);
  const wantsTest = hasApprovedTask ? approvedTaskType === "test" : TEST_REQUEST.test(message);

  if (!["software_project", "code_help"].includes(route.intent)) {
    return {
      ok: true,
      status: "not_required",
      reason: "The request does not target a software project or code task.",
      intent: route.intent
    };
  }

  if (!wantsBuild && !wantsTest) {
    return {
      ok: true,
      status: "not_required",
      reason: "The user did not explicitly request a build or test run or approve one in the project UI.",
      intent: route.intent
    };
  }

  if (wantsBuild && wantsTest) {
    return {
      ok: true,
      status: "sequential_tasks_required",
      reason: "Build and test are separate queued tasks in this first runner lane. Submit the build first, then submit tests after it succeeds.",
      intent: route.intent
    };
  }

  const checked = validateNodeProjectFiles({ files });
  if (!checked.ok) {
    return {
      ok: true,
      status: "unsupported_project",
      reason: checked.error,
      intent: route.intent
    };
  }

  const taskType = wantsTest ? "test" : "build";
  const pkg = JSON.parse(checked.project.files.find(file => file.path === "package.json").content);
  if (!pkg.scripts || typeof pkg.scripts[taskType] !== "string") {
    return {
      ok: true,
      status: "unsupported_task",
      reason: "The project does not define an allowlisted " + taskType + " script.",
      intent: route.intent
    };
  }

  if (Object.keys(pkg.dependencies || {}).length || Object.keys(pkg.devDependencies || {}).length) {
    return {
      ok: true,
      status: "unsupported_dependencies",
      reason: "This first offline runner lane does not install project dependencies. The project must use the pinned tools already present in the runner image.",
      intent: route.intent
    };
  }

  return {
    ok: true,
    status: "ready",
    intent: route.intent,
    workflow: route.workflow,
    taskType,
    target: "node",
    toolchain: "node22",
    fileCount: checked.project.files.length,
    byteSize: checked.project.totalBytes
  };
}
