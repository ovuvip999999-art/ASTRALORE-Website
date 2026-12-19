import test from "node:test";
import assert from "node:assert/strict";
import {
  dispatchUniversalBuild, getSupportedBuildWorkflow,
  listUniversalBuildArtifacts, listUniversalBuildRuns
} from "./github-build-runner.mjs";

function response(status, data = {}) {
  return { status, ok: status >= 200 && status < 300, text: async () => JSON.stringify(data) };
}
const base = {
  accessToken: "x".repeat(32),
  repositoryFullName: "owner/repo",
  target: "android",
  branch: "astra-project-test",
  projectPath: "generated/fitness-app"
};

test("maps supported build targets to fixed workflow and artifact names", () => {
  assert.equal(getSupportedBuildWorkflow("android").file, "astra-android-build.yml");
  assert.equal(getSupportedBuildWorkflow("android").artifact, "astra-android-apk");
  assert.equal(getSupportedBuildWorkflow("unknown"), null);
});

test("dispatches only the fixed Android workflow with the feature branch and project path", async () => {
  let captured;
  const result = await dispatchUniversalBuild({
    ...base,
    fetchImpl: async (url, init) => {
      captured = { url, init };
      return response(204);
    }
  });
  assert.equal(result.status, "build_dispatched");
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.url.endsWith("/actions/workflows/astra-android-build.yml/dispatches"), true);
  assert.deepEqual(JSON.parse(captured.init.body), {
    ref: "astra-project-test",
    inputs: { ref: "astra-project-test", project_path: "generated/fitness-app" }
  });
});

test("rejects production branches, unsupported targets and unsafe project paths before network", async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return response(204); };
  await assert.rejects(dispatchUniversalBuild({ ...base, branch: "main", fetchImpl }));
  await assert.rejects(dispatchUniversalBuild({ ...base, target: "ios", fetchImpl }));
  await assert.rejects(dispatchUniversalBuild({ ...base, projectPath: "../escape", fetchImpl }));
  assert.equal(called, false);
});

test("lists workflow runs with bounded normalized fields", async () => {
  const result = await listUniversalBuildRuns({
    accessToken: base.accessToken,
    repositoryFullName: base.repositoryFullName,
    workflow: "astra-android-build.yml",
    branch: base.branch,
    fetchImpl: async () => response(200, { workflow_runs: [{
      id: 123, status: "completed", conclusion: "success",
      html_url: "https://github.com/owner/repo/actions/runs/123",
      head_sha: "a".repeat(40), created_at: "2026-12-19T00:00:00Z"
    }] })
  });
  assert.equal(result.runs[0].id, 123);
  assert.equal(result.runs[0].conclusion, "success");
});

test("returns only the expected non-expired non-empty build artifact", async () => {
  const result = await listUniversalBuildArtifacts({
    accessToken: base.accessToken,
    repositoryFullName: base.repositoryFullName,
    runId: 123,
    expectedArtifact: "astra-android-apk",
    fetchImpl: async () => response(200, { artifacts: [
      { id: 1, name: "wrong", size_in_bytes: 100, expired: false },
      { id: 2, name: "astra-android-apk", size_in_bytes: 900, expired: false, expires_at: "2026-12-22T00:00:00Z" },
      { id: 3, name: "astra-android-apk", size_in_bytes: 900, expired: true }
    ] })
  });
  assert.equal(result.ready, true);
  assert.equal(result.artifact.id, 2);
  assert.equal(result.artifact.sizeBytes, 900);
});

test("does not treat absent or empty artifacts as ready", async () => {
  const result = await listUniversalBuildArtifacts({
    accessToken: base.accessToken,
    repositoryFullName: base.repositoryFullName,
    runId: 123,
    expectedArtifact: "astra-android-apk",
    fetchImpl: async () => response(200, { artifacts: [] })
  });
  assert.equal(result.ready, false);
});
