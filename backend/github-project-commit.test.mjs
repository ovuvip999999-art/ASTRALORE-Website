import test from "node:test";
import assert from "node:assert/strict";
import { commitGitHubProjectFiles } from "./github-project-commit.mjs";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);
const SHA_D = "d".repeat(40);

function fakeFetch({ collision = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    let payload;
    if (String(url).includes("/git/ref/heads/")) payload = { object: { sha: SHA_A } };
    else if (String(url).includes("/git/trees/" + SHA_A)) payload = {
      sha: SHA_B, truncated: false,
      tree: collision ? [{ path: "demo/index.html" }] : []
    };
    else if (String(url).endsWith("/git/blobs")) payload = { sha: SHA_C };
    else if (String(url).endsWith("/git/trees")) payload = { sha: SHA_D };
    else if (String(url).endsWith("/git/commits")) payload = { sha: "e".repeat(40) };
    else if (String(url).includes("/git/refs/heads/")) payload = { object: { sha: "e".repeat(40) } };
    else throw new Error("Unexpected GitHub request: " + url);
    return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return { fetchImpl, calls };
}

test("commits all project files in one feature-branch commit", async () => {
  const { fetchImpl, calls } = fakeFetch();
  const result = await commitGitHubProjectFiles({
    accessToken: "x".repeat(32),
    repositoryFullName: "owner/repo",
    branch: "feature/generated-demo",
    projectPath: "projects/demo",
    files: [
      { path: "index.html", content: "<h1>Hello</h1>" },
      { path: "assets/app.js", content: "console.log('hello');" }
    ],
    fetchImpl
  });
  assert.equal(result.status, "project_committed");
  assert.equal(result.fileCount, 2);
  assert.equal(result.commitSha, "e".repeat(40));
  assert.equal(calls.filter(call => call.url.endsWith("/git/commits")).length, 1);
  assert.equal(calls.filter(call => call.method === "PATCH").length, 1);
});

test("rejects unsafe branches, paths, duplicate files and oversized manifests before network access", async () => {
  const { fetchImpl, calls } = fakeFetch();
  const base = {
    accessToken: "x".repeat(32), repositoryFullName: "owner/repo",
    branch: "feature/generated-demo", projectPath: "projects/demo", fetchImpl
  };
  await assert.rejects(() => commitGitHubProjectFiles({ ...base, branch: "main", files: [{ path: "index.html", content: "x" }] }));
  await assert.rejects(() => commitGitHubProjectFiles({ ...base, files: [{ path: "../index.html", content: "x" }] }));
  await assert.rejects(() => commitGitHubProjectFiles({ ...base, files: [{ path: "index.html", content: "x" }, { path: "index.html", content: "y" }] }));
  await assert.rejects(() => commitGitHubProjectFiles({ ...base, files: [{ path: "index.html", content: "x".repeat(40001) }] }));
  assert.equal(calls.length, 0);
});

test("rejects an upload that would overwrite an existing repository file", async () => {
  const { fetchImpl, calls } = fakeFetch({ collision: true });
  await assert.rejects(() => commitGitHubProjectFiles({
    accessToken: "x".repeat(32), repositoryFullName: "owner/repo",
    branch: "feature/generated-demo", projectPath: "demo",
    files: [{ path: "index.html", content: "<h1>new</h1>" }], fetchImpl
  }), /overwrite existing files/);
  assert.equal(calls.some(call => call.url.endsWith("/git/blobs")), false);
});


test("allows an atomic repair commit to update existing project files only", async () => {
  const { fetchImpl, calls } = fakeFetch({ collision: true });
  const result = await commitGitHubProjectFiles({
    accessToken: "x".repeat(32), repositoryFullName: "owner/repo",
    branch: "feature/generated-demo", projectPath: "demo",
    files: [{ path: "index.html", content: "<h1>repaired</h1>" }],
    allowOverwrite: true,
    commitMessage: "ASTRA: repair generated project",
    fetchImpl
  });
  assert.equal(result.status, "project_committed");
  const commitCall = calls.find(call => call.url.endsWith("/git/commits"));
  assert.equal(commitCall.body.message, "ASTRA: repair generated project");
});

test("repair commits cannot add new paths", async () => {
  const { fetchImpl, calls } = fakeFetch({ collision: false });
  await assert.rejects(() => commitGitHubProjectFiles({
    accessToken: "x".repeat(32), repositoryFullName: "owner/repo",
    branch: "feature/generated-demo", projectPath: "demo",
    files: [{ path: "new-file.txt", content: "not allowed in repair" }],
    allowOverwrite: true,
    fetchImpl
  }), /existing project files only/);
  assert.equal(calls.some(call => call.url.endsWith("/git/blobs")), false);
});
