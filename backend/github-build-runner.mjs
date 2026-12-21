const API = "https://api.github.com";
const API_VERSION = "2022-11-28";
const WORKFLOWS = Object.freeze({
  node: Object.freeze({ file: "astra-node-build-v2.yml", artifact: "astra-node-build" }),
  android: Object.freeze({ file: "astra-android-build.yml", artifact: "astra-android-apk" }),
  windows: Object.freeze({ file: "astra-windows-desktop-build.yml", artifact: "astra-windows-desktop" })
});

function validRepository(value) {
  return typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98}$/.test(value);
}
function validBranch(value) {
  return typeof value === "string" && value.length <= 240 &&
    /^[A-Za-z0-9._/-]+$/.test(value) &&
    !["main", "master"].includes(value) &&
    !value.startsWith("/") && !value.endsWith("/") &&
    !value.includes("..") && !value.includes("//");
}
function validProjectPath(value) {
  return typeof value === "string" && value.length <= 300 &&
    /^[A-Za-z0-9._/-]+$/.test(value) &&
    !value.startsWith("/") && !value.endsWith("/") &&
    !value.includes("..") && !value.includes("//") &&
    !value.split("/").some(part => part.startsWith("."));
}
function requestHeaders(token, extra = {}) {
  if (typeof token !== "string" || token.length < 20 || token.length > 8192) {
    throw new TypeError("A valid GitHub access token is required.");
  }
  return {
    Authorization: "Bearer " + token,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": "ASTRA/1.0 (isolated project builder)",
    ...extra
  };
}
async function readJson(response) {
  const raw = await response.text().catch(() => "");
  let data = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch {}
  if (!response.ok) {
    const error = new Error("GitHub build API request failed (HTTP " + response.status + ").");
    error.httpStatus = response.status;
    error.detail = typeof data.message === "string" ? data.message.slice(0, 180) : "";
    error.code = response.status === 403 ? "GITHUB_BUILD_FORBIDDEN" :
      response.status === 404 ? "GITHUB_BUILD_NOT_FOUND" : "GITHUB_BUILD_API_ERROR";
    throw error;
  }
  return data;
}
function repoRoot(repositoryFullName) {
  if (!validRepository(repositoryFullName)) throw new TypeError("A valid repository is required.");
  return API + "/repos/" + repositoryFullName.split("/").map(encodeURIComponent).join("/");
}

export function getSupportedBuildWorkflow(target) {
  const item = WORKFLOWS[target];
  return item ? { target, ...item } : null;
}

async function resolveWorkflowId(root, workflow, accessToken, fetchImpl, signal) {
  const data = await fetchImpl(root + "/actions/workflows/" +
    encodeURIComponent(workflow.file), {
    headers: requestHeaders(accessToken), ...(signal ? { signal } : {})
  }).then(readJson);
  if (!Number.isSafeInteger(data.id) || data.state !== "active") {
    throw new Error("GitHub's registered build workflow is unavailable or inactive.");
  }
  return data.id;
}

export async function dispatchUniversalBuild({
  accessToken, repositoryFullName, target, branch, projectPath,
  fetchImpl = fetch, signal
} = {}) {
  const workflow = getSupportedBuildWorkflow(target);
  if (!workflow || !validBranch(branch) || !validProjectPath(projectPath) ||
      typeof fetchImpl !== "function") {
    throw new TypeError("The requested isolated build is invalid or unsupported.");
  }
  const root = repoRoot(repositoryFullName);
  const workflowId = await resolveWorkflowId(root, workflow, accessToken, fetchImpl, signal);
  const dispatchUrl = target === "node"
    ? root + "/dispatches"
    : root + "/actions/workflows/" + workflowId + "/dispatches";
  const dispatchBody = target === "node"
    ? {
        event_type: "astra-node-build",
        client_payload: { ref: branch, project_path: projectPath }
      }
    : { ref: branch, inputs: { ref: branch, project_path: projectPath } };
  const response = await fetchImpl(dispatchUrl, {
    method: "POST",
    headers: requestHeaders(accessToken, { "Content-Type": "application/json" }),
    body: JSON.stringify(dispatchBody),
    ...(signal ? { signal } : {})
  });
  if (response.status !== 204) {
    await readJson(response);
    throw new Error("GitHub did not accept the isolated build dispatch.");
  }
  return {
    status: "build_dispatched",
    target,
    workflow: workflow.file,
    expectedArtifact: workflow.artifact,
    repository: repositoryFullName,
    branch,
    projectPath
  };
}

export async function listUniversalBuildRuns({
  accessToken, repositoryFullName, workflow, branch,
  fetchImpl = fetch, signal
} = {}) {
  if (!Object.values(WORKFLOWS).some(item => item.file === workflow) ||
      !validBranch(branch) || typeof fetchImpl !== "function") {
    throw new TypeError("Build-run lookup details are invalid.");
  }
  const root = repoRoot(repositoryFullName);
  const workflowConfig = Object.values(WORKFLOWS).find(item => item.file === workflow);
  const workflowId = await resolveWorkflowId(root, workflowConfig, accessToken, fetchImpl, signal);
  const isNodeRepositoryDispatch = workflow === "astra-node-build-v2.yml";
  const event = isNodeRepositoryDispatch ? "repository_dispatch" : "workflow_dispatch";
  // repository_dispatch runs are attributed to the workflow's default branch by GitHub.
  // Identify the generated project using the run-name set from client_payload.ref instead.
  const query = new URLSearchParams({ event, per_page: isNodeRepositoryDispatch ? "100" : "10" });
  if (!isNodeRepositoryDispatch) query.set("branch", branch);
  const data = await fetchImpl(root + "/actions/workflows/" +
    workflowId + "/runs?" + query, {
    headers: requestHeaders(accessToken), ...(signal ? { signal } : {})
  }).then(readJson);
  const allRuns = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
  const expectedDisplayTitle = "ASTRA Node build · " + branch;
  const runs = isNodeRepositoryDispatch
    ? allRuns.filter(run => run && run.display_title === expectedDisplayTitle)
    : allRuns;
  return {
    runs: runs.slice(0, 10).map(run => ({
      id: Number.isSafeInteger(run.id) ? run.id : null,
      status: typeof run.status === "string" ? run.status : "unknown",
      conclusion: typeof run.conclusion === "string" ? run.conclusion : null,
      htmlUrl: typeof run.html_url === "string" ? run.html_url : null,
      displayTitle: typeof run.display_title === "string" ? run.display_title : null,
      headSha: typeof run.head_sha === "string" ? run.head_sha : null,
      createdAt: typeof run.created_at === "string" ? run.created_at : null,
      updatedAt: typeof run.updated_at === "string" ? run.updated_at : null
    }))
  };
}

export async function fetchUniversalBuildDiagnostics({
  accessToken, repositoryFullName, runId, fetchImpl = fetch, signal
} = {}) {
  if (!Number.isSafeInteger(runId) || runId <= 0 || typeof fetchImpl !== "function") {
    throw new TypeError("Build diagnostic lookup details are invalid.");
  }
  const root = repoRoot(repositoryFullName);
  const jobsData = await fetchImpl(root + "/actions/runs/" + runId + "/jobs?per_page=10", {
    headers: requestHeaders(accessToken), ...(signal ? { signal } : {})
  }).then(readJson);
  const jobs = Array.isArray(jobsData.jobs) ? jobsData.jobs : [];
  const job = jobs.find(item => item && item.conclusion === "failure") || jobs[0];
  if (!job || !Number.isSafeInteger(job.id)) {
    return { available: false, job: null, failedSteps: [], logs: "" };
  }
  const response = await fetchImpl(root + "/actions/jobs/" + job.id + "/logs", {
    headers: requestHeaders(accessToken), redirect: "follow",
    ...(signal ? { signal } : {})
  });
  if (!response.ok) throw new Error("GitHub did not provide build diagnostics.");
  const contentLength = Number(response.headers?.get?.("content-length") || 0);
  if (contentLength > 1000000) throw new Error("Build diagnostics exceed the safe size limit.");
  const raw = await response.text();
  const logs = raw.slice(-50000)
    .replace(/(gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, "[REDACTED_TOKEN]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]{20,}/gi, "$1[REDACTED]");
  const steps = Array.isArray(job.steps) ? job.steps : [];
  return {
    available: Boolean(logs.trim()),
    job: {
      id: job.id,
      name: typeof job.name === "string" ? job.name.slice(0, 120) : "Build",
      conclusion: typeof job.conclusion === "string" ? job.conclusion : null
    },
    failedSteps: steps.filter(step => step && step.conclusion === "failure").slice(0, 8).map(step => ({
      name: typeof step.name === "string" ? step.name.slice(0, 160) : "Build step",
      number: Number.isSafeInteger(step.number) ? step.number : null
    })),
    logs
  };
}

export async function listUniversalBuildArtifacts({
  accessToken, repositoryFullName, runId, expectedArtifact,
  fetchImpl = fetch, signal
} = {}) {
  if (!Number.isSafeInteger(runId) || runId <= 0 ||
      !Object.values(WORKFLOWS).some(item => item.artifact === expectedArtifact) ||
      typeof fetchImpl !== "function") {
    throw new TypeError("Build-artifact lookup details are invalid.");
  }
  const root = repoRoot(repositoryFullName);
  const data = await fetchImpl(root + "/actions/runs/" + runId + "/artifacts?per_page=20", {
    headers: requestHeaders(accessToken), ...(signal ? { signal } : {})
  }).then(readJson);
  const artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
  const artifact = artifacts.find(item => item && item.name === expectedArtifact &&
    item.expired !== true && Number.isSafeInteger(item.id) &&
    Number.isSafeInteger(item.size_in_bytes) && item.size_in_bytes > 0);
  if (!artifact) return { ready: false, artifact: null };
  return {
    ready: true,
    artifact: {
      id: artifact.id,
      name: artifact.name,
      sizeBytes: artifact.size_in_bytes,
      expired: artifact.expired === true,
      expiresAt: typeof artifact.expires_at === "string" ? artifact.expires_at : null,
      archiveDownloadUrl: root + "/actions/artifacts/" + artifact.id + "/zip"
    }
  };
}
