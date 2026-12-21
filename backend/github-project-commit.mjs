const API = "https://api.github.com";
const API_VERSION = "2022-11-28";
const MAX_FILES = 40;
const MAX_FILE_CHARS = 40000;
const MAX_TOTAL_CHARS = 250000;

function headers(token, extra = {}) {
  return {
    Authorization: "Bearer " + token,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    "User-Agent": "ASTRA/1.0 (GitHub integration)",
    ...extra
  };
}
function safeRepository(value) {
  return typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,98}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,98}$/.test(value);
}
function safeRef(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 240 &&
    /^[A-Za-z0-9._/-]+$/.test(value) &&
    !["main", "master"].includes(value) &&
    !value.startsWith("/") && !value.endsWith("/") &&
    !value.includes("..") && !value.includes("//");
}
function safePath(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 300 &&
    /^[A-Za-z0-9._/-]+$/.test(value) &&
    !value.startsWith("/") && !value.endsWith("/") &&
    !value.includes("..") && !value.includes("//") &&
    !value.split("/").some(part => part.startsWith("."));
}
async function githubJson(response) {
  const body = await response.text().catch(() => "");
  let data = {};
  try { data = body ? JSON.parse(body) : {}; } catch {}
  if (!response.ok) {
    const error = new Error("GitHub project commit failed (HTTP " + response.status + ").");
    error.httpStatus = response.status;
    error.code = response.status === 401 ? "GITHUB_API_UNAUTHORIZED" :
      response.status === 403 ? "GITHUB_API_FORBIDDEN" : "GITHUB_PROJECT_COMMIT_FAILED";
    error.detail = typeof data.message === "string" ? data.message.slice(0, 180) : "";
    throw error;
  }
  return data;
}

/**
 * Adds a complete generated project to one feature-branch commit.
 * Existing paths are rejected by default. A recovery caller may explicitly
 * update existing project paths only, never add paths or overwrite unrelated files.
 */
export async function commitGitHubProjectFiles({
  accessToken,
  repositoryFullName,
  branch,
  projectPath,
  files,
  allowOverwrite = false,
  commitMessage = "ASTRA: add generated project",
  fetchImpl = fetch,
  signal
} = {}) {
  if (typeof accessToken !== "string" || accessToken.length < 20 ||
      !safeRepository(repositoryFullName) || !safeRef(branch) ||
      !safePath(projectPath) || !Array.isArray(files) ||
      typeof allowOverwrite !== "boolean" || typeof commitMessage !== "string" ||
      !commitMessage.trim() || commitMessage.length > 120 ||
      files.length < 1 || files.length > MAX_FILES ||
      typeof fetchImpl !== "function") {
    throw new TypeError("Project commit details are invalid or exceed the safe limits.");
  }

  const seen = new Set();
  let total = 0;
  const normalized = files.map(file => {
    if (!file || typeof file !== "object" || Array.isArray(file) ||
        !safePath(file.path) || typeof file.content !== "string" ||
        !file.content.length || file.content.length > MAX_FILE_CHARS ||
        file.content.includes("\0") || seen.has(file.path)) {
      throw new TypeError("Project contains an invalid, duplicate, empty, or oversized file.");
    }
    seen.add(file.path);
    total += file.content.length;
    return { path: projectPath + "/" + file.path, content: file.content };
  });
  if (total > MAX_TOTAL_CHARS) throw new TypeError("Project exceeds the total source limit.");

  const root = API + "/repos/" + repositoryFullName;
  const encodedBranch = branch.split("/").map(encodeURIComponent).join("/");
  const ref = await fetchImpl(root + "/git/ref/heads/" + encodedBranch, {
    headers: headers(accessToken), ...(signal ? { signal } : {})
  }).then(githubJson);
  const parentSha = ref?.object?.sha;
  if (typeof parentSha !== "string" || !/^[0-9a-f]{40}$/i.test(parentSha)) {
    throw new Error("GitHub did not return a valid feature-branch commit.");
  }

  const tree = await fetchImpl(root + "/git/trees/" + parentSha + "?recursive=1", {
    headers: headers(accessToken), ...(signal ? { signal } : {})
  }).then(githubJson);
  if (tree.truncated === true || !Array.isArray(tree.tree)) {
    throw new Error("GitHub could not safely inspect the target branch tree.");
  }
  const existing = new Set(tree.tree.filter(item => item && typeof item.path === "string").map(item => item.path));
  const collisions = normalized.filter(file => existing.has(file.path)).map(file => file.path);
  if (!allowOverwrite && collisions.length) {
    throw new Error("Project upload would overwrite existing files: " + collisions.slice(0, 3).join(", "));
  }
  if (allowOverwrite && normalized.some(file => !existing.has(file.path))) {
    throw new Error("A repair commit may update existing project files only.");
  }

  const entries = [];
  for (const file of normalized) {
    const blob = await fetchImpl(root + "/git/blobs", {
      method: "POST",
      headers: headers(accessToken, { "Content-Type": "application/json" }),
      body: JSON.stringify({ content: file.content, encoding: "utf-8" }),
      ...(signal ? { signal } : {})
    }).then(githubJson);
    if (typeof blob.sha !== "string" || !/^[0-9a-f]{40}$/i.test(blob.sha)) {
      throw new Error("GitHub did not confirm a project file blob.");
    }
    entries.push({ path: file.path, mode: "100644", type: "blob", sha: blob.sha });
  }

  const nextTree = await fetchImpl(root + "/git/trees", {
    method: "POST",
    headers: headers(accessToken, { "Content-Type": "application/json" }),
    body: JSON.stringify({ base_tree: tree.sha || ref.object.sha, tree: entries }),
    ...(signal ? { signal } : {})
  }).then(githubJson);
  if (typeof nextTree.sha !== "string" || !/^[0-9a-f]{40}$/i.test(nextTree.sha)) {
    throw new Error("GitHub did not confirm the project tree.");
  }

  const commit = await fetchImpl(root + "/git/commits", {
    method: "POST",
    headers: headers(accessToken, { "Content-Type": "application/json" }),
    body: JSON.stringify({
      message: commitMessage,
      tree: nextTree.sha,
      parents: [parentSha]
    }),
    ...(signal ? { signal } : {})
  }).then(githubJson);
  if (typeof commit.sha !== "string" || !/^[0-9a-f]{40}$/i.test(commit.sha)) {
    throw new Error("GitHub did not confirm the project commit.");
  }

  const updated = await fetchImpl(root + "/git/refs/heads/" + encodedBranch, {
    method: "PATCH",
    headers: headers(accessToken, { "Content-Type": "application/json" }),
    body: JSON.stringify({ sha: commit.sha, force: false }),
    ...(signal ? { signal } : {})
  }).then(githubJson);
  if (updated?.object?.sha !== commit.sha) {
    throw new Error("GitHub did not confirm the feature branch update.");
  }

  return {
    status: "project_committed",
    repository: repositoryFullName,
    branch,
    projectPath,
    fileCount: normalized.length,
    totalCharacters: total,
    commitSha: commit.sha,
    commitUrl: "https://github.com/" + repositoryFullName + "/commit/" + commit.sha
  };
}
