import test from "node:test";
import assert from "node:assert/strict";
import {
  enqueueApkBuildJob, claimNextApkBuildJob, markApkBuildDispatched,
  failApkBuildDispatch, updateApkBuildStatus, findUserApkBuildJob
} from "./apk-build-queue.mjs";

const env = {
  SUPABASE_URL: "https://supabase.example",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key-that-is-long-enough-for-tests"
};
const userId = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";
const lease = "33333333-3333-4333-8333-333333333333";
const job = {
  userId, repository: "ovuvip999999-art/ASTRALORE-Website",
  branch: "astra-project/11111111-abcd1234ef56",
  projectPath: "generated/sample-app-abcd1234ef56",
  sourceCommitSha: "a".repeat(40),
  idempotencyKey: "abcd1234ef56"
};
function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

test("enqueue persists an idempotent approved build without arbitrary count limits", async () => {
  let request;
  const result = await enqueueApkBuildJob(env, job, async (url, options) => {
    request = { url, options };
    return jsonResponse({ id: jobId, status: "queued", branch: job.branch });
  });
  assert.equal(result.id, jobId);
  assert.match(request.url, /rpc\/astra_enqueue_apk_build_job$/);
  assert.equal(request.options.headers.Authorization, "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY);
  assert.deepEqual(JSON.parse(request.options.body), {
    p_user_id: job.userId,
    p_repository: job.repository,
    p_branch: job.branch,
    p_project_path: job.projectPath,
    p_source_commit_sha: job.sourceCommitSha,
    p_idempotency_key: job.idempotencyKey
  });
});

test("rejects unsafe source references before contacting queue storage", async () => {
  let called = false;
  await assert.rejects(enqueueApkBuildJob(env, { ...job, projectPath: "../private" }, async () => {
    called = true; return jsonResponse({});
  }), /Invalid ASTRA APK build queue request/);
  assert.equal(called, false);
});

test("claims one durable job with dispatcher identity", async () => {
  let payload;
  const result = await claimNextApkBuildJob(env, "preview-dispatcher-1", async (_url, options) => {
    payload = JSON.parse(options.body);
    return jsonResponse({ id: jobId, dispatch_lease_token: lease, status: "dispatching" });
  });
  assert.equal(result.id, jobId);
  assert.deepEqual(payload, { p_dispatcher_id: "preview-dispatcher-1", p_lease_seconds: 120 });
});

test("marks a claimed job dispatched with a verified GitHub run reference", async () => {
  let payload;
  const result = await markApkBuildDispatched(env, jobId, lease, {
    id: 1234, htmlUrl: "https://github.com/owner/repo/actions/runs/1234"
  }, async (_url, options) => {
    payload = JSON.parse(options.body);
    return jsonResponse(true);
  });
  assert.equal(result, true);
  assert.equal(payload.p_github_run_id, 1234);
});

test("requeues transient dispatch failures through bounded retry policy", async () => {
  let payload;
  const result = await failApkBuildDispatch(env, jobId, lease, "GITHUB_API_ERROR", true, async (_url, options) => {
    payload = JSON.parse(options.body);
    return jsonResponse("queued");
  });
  assert.equal(result, "queued");
  assert.equal(payload.p_retryable, true);
});

test("records terminal build outcome only for the owning account", async () => {
  let payload;
  const result = await updateApkBuildStatus(env, jobId, userId, "succeeded", {
    id: 1234, htmlUrl: "https://github.com/owner/repo/actions/runs/1234"
  }, null, async (_url, options) => {
    payload = JSON.parse(options.body);
    return jsonResponse(true);
  });
  assert.equal(result, true);
  assert.equal(payload.p_user_id, userId);
  assert.equal(payload.p_status, "succeeded");
});

test("looks up only the signed-in user's own branch job", async () => {
  let requested;
  const result = await findUserApkBuildJob(env, userId, job.branch, async (url, options) => {
    requested = { url, options };
    return jsonResponse([{ id: jobId, status: "queued" }]);
  });
  assert.equal(result.id, jobId);
  assert.match(requested.url, /user_id=eq\./);
  assert.match(requested.url, /branch=eq\./);
  assert.equal(requested.options.headers.Authorization, "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY);
});
