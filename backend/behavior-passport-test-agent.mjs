const API = "https://api.github.com";
const ASTRA_REPOSITORY = "ovuvip999999-art/ASTRALORE-Website";
const WORKFLOW_FILE = "behavior-passport-test-agent.yml";
const API_VERSION = "2022-11-28";

function validAccessToken(value) {
  return typeof value === "string" && value.length >= 20 && value.length <= 8192;
}
function validRepository(value) {
  return typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98}$/.test(value);
}
function validBranch(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 240 &&
    !value.startsWith("-") && !value.startsWith("/") && !value.endsWith("/") &&
    !value.endsWith(".") && !value.includes("..") && !value.includes("@{") &&
    !/[\s~^:?*\[\]\\\x00-\x1f]/.test(value);
}
function validRequestId(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function headers(token, json = false) {
  return {
    Authorization: "Bearer " + token,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": "ASTRA/1.0 (Behavior Passport test agent)",
    ...(json ? { "Content-Type": "application/json" } : {})
  };
}
async function githubJson(response, code) {
  let body = {};
  try { body = await response.json(); } catch {}
  if (!response.ok) {
    const error = new Error("GitHub API request failed.");
    error.code = response.status === 404 ? code + "_NOT_FOUND" :
      response.status === 403 ? code + "_FORBIDDEN" : code + "_HTTP_" + response.status;
    error.status = response.status;
    throw error;
  }
  return body;
}

export async function dispatchBehaviorPassportTests({
  accessToken, repositoryFullName, ref, requestId, fetchImpl = fetch, workflowRef = "main"
}) {
  if (!validAccessToken(accessToken)) throw Object.assign(new Error("GitHub authorization is unavailable."), { code: "GITHUB_TOKEN_INVALID" });
  if (!validRepository(repositoryFullName) || !validBranch(ref) || !validRequestId(requestId)) {
    throw Object.assign(new Error("Testing request details are invalid."), { code: "TEST_REQUEST_INVALID" });
  }
  if (!validBranch(workflowRef)) throw Object.assign(new Error("The test workflow ref is invalid."), { code: "TEST_WORKFLOW_REF_INVALID" });

  const targetUrl = API + "/repos/" + repositoryFullName.split("/").map(encodeURIComponent).join("/");
  const target = await fetchImpl(targetUrl, { headers: headers(accessToken) }).then(r => githubJson(r, "TARGET_REPOSITORY"));
  if (target.private !== false) throw Object.assign(new Error("The automated hosted runner currently accepts public GitHub repositories only."), { code: "TEST_PUBLIC_REPOSITORY_REQUIRED" });
  if (target.archived || target.disabled) throw Object.assign(new Error("The target repository is archived or disabled."), { code: "TEST_REPOSITORY_UNAVAILABLE" });

  const branchUrl = targetUrl + "/branches/" + encodeURIComponent(ref);
  const branch = await fetchImpl(branchUrl, { headers: headers(accessToken) }).then(r => githubJson(r, "TARGET_BRANCH"));
  const commitSha = branch?.commit?.sha;
  if (typeof commitSha !== "string" || !/^[0-9a-f]{40}$/i.test(commitSha)) {
    throw Object.assign(new Error("GitHub did not return a valid commit for this branch."), { code: "TEST_TARGET_COMMIT_INVALID" });
  }

  const workflowUrl = API + "/repos/" + ASTRA_REPOSITORY + "/actions/workflows/" + WORKFLOW_FILE;
  const workflow = await fetchImpl(workflowUrl, { headers: headers(accessToken) }).then(r => githubJson(r, "TEST_WORKFLOW"));
  if (workflow.state !== "active") throw Object.assign(new Error("The Behavior Passport test workflow is not active on the default branch yet."), { code: "TEST_WORKFLOW_NOT_PUBLISHED" });

  const dispatchUrl = workflowUrl + "/dispatches";
  const response = await fetchImpl(dispatchUrl, {
    method: "POST",
    headers: headers(accessToken, true),
    body: JSON.stringify({ ref: workflowRef, inputs: { repository: repositoryFullName, ref, commit: commitSha, request_id: requestId } })
  });
  if (response.status !== 204) {
    let body = {}; try { body = await response.json(); } catch {}
    const error = new Error("GitHub did not accept the automated test run.");
    error.code = response.status === 403 ? "TEST_DISPATCH_FORBIDDEN" : response.status === 404 ? "TEST_WORKFLOW_NOT_PUBLISHED" : "TEST_DISPATCH_HTTP_" + response.status;
    throw error;
  }
  return {
    status: "dispatched",
    requestId,
    repository: repositoryFullName,
    ref,
    commitSha,
    workflow: WORKFLOW_FILE,
    workflowRef,
    runLookupUrl: "https://github.com/" + ASTRA_REPOSITORY + "/actions/workflows/" + WORKFLOW_FILE
  };
}

export async function listBehaviorPassportTestRuns({ accessToken, requestId, fetchImpl = fetch, perPage = 10 }) {
  if (!validAccessToken(accessToken)) throw Object.assign(new Error("GitHub authorization is unavailable."), { code: "GITHUB_TOKEN_INVALID" });
  if (requestId !== undefined && !validRequestId(requestId)) throw Object.assign(new Error("Testing request ID is invalid."), { code: "TEST_REQUEST_INVALID" });
  const url = API + "/repos/" + ASTRA_REPOSITORY + "/actions/workflows/" + WORKFLOW_FILE +
    "/runs?" + new URLSearchParams({ event: "workflow_dispatch", per_page: String(Math.min(Math.max(Number(perPage) || 10, 1), 20)) });
  const data = await fetchImpl(url, { headers: headers(accessToken) }).then(r => githubJson(r, "TEST_RUNS"));
  const runs = (Array.isArray(data.workflow_runs) ? data.workflow_runs : []).map(run => ({
    id: Number.isSafeInteger(run.id) ? run.id : null,
    displayTitle: String(run.display_title || run.name || "").slice(0, 240),
    actor: String(run.actor?.login || "").slice(0, 100),
    status: String(run.status || "unknown"),
    conclusion: run.conclusion ? String(run.conclusion) : null,
    createdAt: run.created_at || null,
    updatedAt: run.updated_at || null,
    htmlUrl: typeof run.html_url === "string" ? run.html_url : null,
    runNumber: Number.isSafeInteger(run.run_number) ? run.run_number : null
  })).filter(run => run.id);
  return { runs: requestId ? runs.filter(run => run.displayTitle.includes(requestId)) : runs };
}

export const behaviorPassportTestAgentConstants = Object.freeze({ ASTRA_REPOSITORY, WORKFLOW_FILE });
