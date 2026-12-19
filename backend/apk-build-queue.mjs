const REPOSITORY = "ovuvip999999-art/ASTRALORE-Website";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA = /^[0-9a-f]{40}$/;

function config(env) {
  const baseUrl = String(env?.SUPABASE_URL || "").replace(/\/+$/, "");
  const key = env?.SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\//i.test(baseUrl) || typeof key !== "string" || key.length < 32) {
    const error = new Error("Private APK queue storage is not configured.");
    error.code = "APK_QUEUE_CONFIG_MISSING";
    throw error;
  }
  return { baseUrl, key };
}

function headers(key, extra = {}) {
  return {
    apikey: key,
    Authorization: "Bearer " + key,
    Accept: "application/json",
    ...extra
  };
}

async function rpc(env, name, body, fetchImpl = fetch) {
  const { baseUrl, key } = config(env);
  const response = await fetchImpl(baseUrl + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: headers(key, { "Content-Type": "application/json" }),
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    const error = new Error("ASTRA APK queue storage rejected " + name + " (HTTP " + response.status + ").");
    error.httpStatus = response.status;
    error.code = "APK_QUEUE_STORAGE_ERROR";
    throw error;
  }
  return response.json();
}

function validateJobInput(input) {
  if (!input || !UUID.test(input.userId || "") ||
      input.repository !== REPOSITORY ||
      typeof input.branch !== "string" ||
      !/^astra-project\/[A-Za-z0-9._/-]{1,220}$/.test(input.branch) ||
      input.branch.includes("..") || input.branch.includes("//") ||
      typeof input.projectPath !== "string" ||
      !/^[A-Za-z0-9._/-]{1,300}$/.test(input.projectPath) ||
      input.projectPath.startsWith("/") || input.projectPath.endsWith("/") ||
      input.projectPath.includes("..") || input.projectPath.includes("//") ||
      !SHA.test(input.sourceCommitSha || "") ||
      typeof input.idempotencyKey !== "string" ||
      input.idempotencyKey.length < 8 || input.idempotencyKey.length > 128) {
    throw new TypeError("Invalid ASTRA APK build queue request.");
  }
}

export async function enqueueApkBuildJob(env, input, fetchImpl = fetch) {
  validateJobInput(input);
  return rpc(env, "astra_enqueue_apk_build_job", {
    p_user_id: input.userId,
    p_repository: input.repository,
    p_branch: input.branch,
    p_project_path: input.projectPath,
    p_source_commit_sha: input.sourceCommitSha,
    p_idempotency_key: input.idempotencyKey
  }, fetchImpl);
}

export async function claimNextApkBuildJob(env, dispatcherId, fetchImpl = fetch) {
  if (typeof dispatcherId !== "string" || dispatcherId.trim().length < 1 || dispatcherId.length > 100) {
    throw new TypeError("Invalid ASTRA APK dispatcher identity.");
  }
  return rpc(env, "astra_claim_next_apk_build_job", {
    p_dispatcher_id: dispatcherId,
    p_lease_seconds: 120
  }, fetchImpl);
}

export async function markApkBuildDispatched(env, jobId, leaseToken, run = null, fetchImpl = fetch) {
  if (!UUID.test(jobId || "") || !UUID.test(leaseToken || "")) {
    throw new TypeError("Invalid ASTRA APK dispatch lease.");
  }
  return rpc(env, "astra_mark_apk_build_dispatched", {
    p_job_id: jobId,
    p_lease_token: leaseToken,
    p_github_run_id: Number.isSafeInteger(run?.id) && run.id > 0 ? run.id : null,
    p_github_run_url: typeof run?.htmlUrl === "string" ? run.htmlUrl : null
  }, fetchImpl);
}

export async function failApkBuildDispatch(env, jobId, leaseToken, errorCode, retryable = true, fetchImpl = fetch) {
  if (!UUID.test(jobId || "") || !UUID.test(leaseToken || "") ||
      typeof errorCode !== "string" || !/^[A-Z][A-Z0-9_]{1,63}$/.test(errorCode)) {
    throw new TypeError("Invalid ASTRA APK dispatch failure.");
  }
  return rpc(env, "astra_fail_apk_build_dispatch", {
    p_job_id: jobId,
    p_lease_token: leaseToken,
    p_error_code: errorCode,
    p_retryable: retryable === true
  }, fetchImpl);
}

export async function updateApkBuildStatus(env, jobId, userId, status, run = null, errorCode = null, fetchImpl = fetch) {
  if (!UUID.test(jobId || "") || !UUID.test(userId || "") ||
      !["dispatched", "running", "succeeded", "failed", "cancelled"].includes(status) ||
      (errorCode !== null && (typeof errorCode !== "string" || !/^[A-Z][A-Z0-9_]{1,63}$/.test(errorCode)))) {
    throw new TypeError("Invalid ASTRA APK build status update.");
  }
  return rpc(env, "astra_update_apk_build_status", {
    p_job_id: jobId,
    p_user_id: userId,
    p_status: status,
    p_github_run_id: Number.isSafeInteger(run?.id) && run.id > 0 ? run.id : null,
    p_github_run_url: typeof run?.htmlUrl === "string" ? run.htmlUrl : null,
    p_error_code: errorCode
  }, fetchImpl);
}

export async function findUserApkBuildJob(env, userId, branch, fetchImpl = fetch) {
  if (!UUID.test(userId || "") || typeof branch !== "string" || branch.length > 240) {
    throw new TypeError("Invalid ASTRA APK build lookup.");
  }
  const { baseUrl, key } = config(env);
  const query = new URLSearchParams({
    select: "id,user_id,branch,project_path,status,attempts,github_run_id,github_run_url,error_code,created_at,updated_at,dispatched_at,completed_at",
    user_id: "eq." + userId,
    branch: "eq." + branch,
    order: "created_at.desc",
    limit: "1"
  });
  const response = await fetchImpl(baseUrl + "/rest/v1/astra_apk_build_jobs?" + query, {
    headers: headers(key)
  });
  if (!response.ok) throw new Error("ASTRA could not retrieve the durable APK build job.");
  const rows = await response.json();
  return Array.isArray(rows) ? rows[0] || null : null;
}

export { REPOSITORY as ASTRA_APK_BUILD_REPOSITORY };
