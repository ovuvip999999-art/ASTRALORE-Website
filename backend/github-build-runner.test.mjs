import test from "node:test";
import assert from "node:assert/strict";
import {
  dispatchUniversalBuild, fetchUniversalBuildDiagnostics, getSupportedBuildWorkflow,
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
  assert.equal(getSupportedBuildWorkflow("node").file, "astra-node-build-v2.yml");
  assert.equal(getSupportedBuildWorkflow("node").artifact, "astra-node-build");
  assert.equal(getSupportedBuildWorkflow("unknown"), null);
});

test("dispatches only the fixed Android workflow with the feature branch and project path", async () => {
  let captured;
  const result = await dispatchUniversalBuild({
    ...base,
    fetchImpl: async (url, init) => {
      if (String(url).includes("/actions/workflows/") && !String(url).endsWith("/dispatches")) {
        return response(200, { id: 99, state: "active" });
      }
      captured = { url, init };
      return response(204);
    }
  });
  assert.equal(result.status, "build_dispatched");
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.url.endsWith("/actions/workflows/99/dispatches"), true);
  assert.deepEqual(JSON.parse(captured.init.body), {
    ref: "astra-project-test",
    inputs: { ref: "astra-project-test", project_path: "generated/fitness-app" }
  });
});

test("dispatches Node projects to the dedicated isolated Node workflow", async () => {
  let captured;
  const result = await dispatchUniversalBuild({
    ...base, target: "node", branch: "astra-project/user-node-test",
    projectPath: "generated/node-api",
    fetchImpl: async (url, init) => {
      if (String(url).includes("/actions/workflows/") && !String(url).endsWith("/dispatches")) {
        return response(200, { id: 462373977, state: "active" });
      }
      captured = { url, init };
      return response(204);
    }
  });
  assert.equal(result.workflow, "astra-node-build-v2.yml");
  assert.equal(result.expectedArtifact, "astra-node-build");
  assert.equal(captured.url.endsWith("/dispatches"), true);
  assert.deepEqual(JSON.parse(captured.init.body), {
    event_type: "astra-node-build",
    client_payload: { ref: "astra-project/user-node-test", project_path: "generated/node-api" }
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
    fetchImpl: async url => String(url).includes("/actions/workflows/") && !String(url).includes("/runs?")
      ? response(200, { id: 99, state: "active" })
      : response(200, { workflow_runs: [{
      id: 123, status: "completed", conclusion: "success",
      html_url: "https://github.com/owner/repo/actions/runs/123",
      head_sha: "a".repeat(40), created_at: "2026-12-19T00:00:00Z"
    }] })
  });
  assert.equal(result.runs[0].id, 123);
  assert.equal(result.runs[0].conclusion, "success");
});


test("finds Node repository_dispatch runs by the generated project branch, not GitHub's default-branch attribution", async () => {
  let runsUrl = "";
  const result = await listUniversalBuildRuns({
    accessToken: base.accessToken,
    repositoryFullName: base.repositoryFullName,
    workflow: "astra-node-build-v2.yml",
    branch: "astra-project/user-node-unique",
    fetchImpl: async url => {
      const value = String(url);
      if (value.includes("/actions/workflows/") && !value.includes("/runs?")) {
        return response(200, { id: 462373977, state: "active" });
      }
      runsUrl = value;
      return response(200, { workflow_runs: [
        { id: 999, display_title: "ASTRA Node build · astra-project/another-user", status: "completed", conclusion: "success" },
        { id: 123, display_title: "ASTRA Node build · astra-project/user-node-unique", status: "completed", conclusion: "success",
          html_url: "https://github.com/owner/repo/actions/runs/123", head_sha: "b".repeat(40) }
      ] });
    }
  });
  assert.equal(new URL(runsUrl).searchParams.get("branch"), null);
  assert.equal(new URL(runsUrl).searchParams.get("event"), "repository_dispatch");
  assert.equal(result.runs.length, 1);
  assert.equal(result.runs[0].id, 123);
  assert.equal(result.runs[0].displayTitle, "ASTRA Node build · astra-project/user-node-unique");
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


test("fetches bounded failure diagnostics and redacts access tokens", async () => {
  let calls = 0;
  const result = await fetchUniversalBuildDiagnostics({
    accessToken: base.accessToken,
    repositoryFullName: base.repositoryFullName,
    runId: 456,
    fetchImpl: async url => {
      calls++;
      if (String(url).includes("/jobs?")) {
        return response(200, { jobs: [{
          id: 99, name: "build", conclusion: "failure",
          steps: [{ name: "Compile", number: 4, conclusion: "failure" }]
        }] });
      }
      return { ok: true, status: 200, text: async () => "compile failed ghp_abcdefghijklmnopqrstuvwxyz0123456789" };
    }
  });
  assert.equal(calls, 2);
  assert.equal(result.available, true);
  assert.equal(result.failedSteps[0].name, "Compile");
  assert.equal(result.logs.includes("ghp_abcdefghijklmnopqrstuvwxyz0123456789"), false);
  assert.equal(result.logs.includes("[REDACTED_TOKEN]"), true);
});
