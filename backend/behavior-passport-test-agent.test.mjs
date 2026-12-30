import test from "node:test";
import assert from "node:assert/strict";
import { dispatchBehaviorPassportTests, listBehaviorPassportTestRuns } from "./behavior-passport-test-agent.mjs";

const token = "x".repeat(40);
const requestId = "123e4567-e89b-42d3-a456-426614174000";
const ok = body => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

test("dispatch validates a public repository, branch commit and active workflow before starting", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", body: init.body || null });
    if (String(url).endsWith("/branches/main")) return ok({ commit: { sha: "a".repeat(40) } });
    if (String(url).endsWith("/actions/workflows/behavior-passport-test-agent.yml")) return ok({ state: "active" });
    if (String(url).endsWith("/dispatches")) return new Response(null, { status: 204 });
    return ok({ private: false, archived: false, disabled: false });
  };
  const result = await dispatchBehaviorPassportTests({ accessToken: token, repositoryFullName: "octo/demo", ref: "main", requestId, fetchImpl });
  assert.equal(result.status, "dispatched");
  assert.equal(result.commitSha, "a".repeat(40));
  assert.equal(calls.at(-1).method, "POST");
  assert.match(calls.at(-1).body, /123e4567-e89b-42d3-a456-426614174000/);
  assert.match(calls.at(-1).body, /"commit":"a{40}"/);
});

test("dispatch refuses private repositories before requesting a workflow run", async () => {
  let calls = 0;
  await assert.rejects(
    dispatchBehaviorPassportTests({
      accessToken: token, repositoryFullName: "octo/private", ref: "main", requestId,
      fetchImpl: async () => { calls++; return ok({ private: true }); }
    }),
    error => error.code === "TEST_PUBLIC_REPOSITORY_REQUIRED"
  );
  assert.equal(calls, 1);
});

test("dispatch rejects malformed repository, branch and request IDs before network access", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return ok({}); };
  await assert.rejects(dispatchBehaviorPassportTests({ accessToken: token, repositoryFullName: "../repo", ref: "main", requestId, fetchImpl }), e => e.code === "TEST_REQUEST_INVALID");
  await assert.rejects(dispatchBehaviorPassportTests({ accessToken: token, repositoryFullName: "octo/repo", ref: "../main", requestId, fetchImpl }), e => e.code === "TEST_REQUEST_INVALID");
  await assert.rejects(dispatchBehaviorPassportTests({ accessToken: token, repositoryFullName: "octo/repo", ref: "main", requestId: "not-a-uuid", fetchImpl }), e => e.code === "TEST_REQUEST_INVALID");
  assert.equal(calls, 0);
});

test("dispatch refuses to run until the workflow exists and is active on the default branch", async () => {
  await assert.rejects(
    dispatchBehaviorPassportTests({
      accessToken: token, repositoryFullName: "octo/demo", ref: "main", requestId,
      fetchImpl: async url => {
        if (String(url).endsWith("/branches/main")) return ok({ commit: { sha: "b".repeat(40) } });
        if (String(url).endsWith("/actions/workflows/behavior-passport-test-agent.yml")) return ok({ state: "disabled_inactivity" });
        return ok({ private: false });
      }
    }),
    error => error.code === "TEST_WORKFLOW_NOT_PUBLISHED"
  );
});

test("run lookup returns only the matching request and safe status fields", async () => {
  const fetchImpl = async () => ok({ workflow_runs: [
    { id: 10, display_title: "Behavior Passport tests · octo/demo · " + requestId, actor: { login: "garvit" }, status: "completed", conclusion: "success", html_url: "https://github.com/run/10", run_number: 3 },
    { id: 11, display_title: "Another request", status: "queued", html_url: "https://github.com/run/11" }
  ] });
  const result = await listBehaviorPassportTestRuns({ accessToken: token, requestId, fetchImpl });
  assert.equal(result.runs.length, 1);
  assert.equal(result.runs[0].id, 10);
  assert.equal(result.runs[0].conclusion, "success");
  assert.equal(result.runs[0].actor, "garvit");
});
