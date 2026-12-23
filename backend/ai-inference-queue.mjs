const LEASE_SECONDS = 180;
const POLL_INTERVAL_MS = 750;
const MAX_WAIT_MS = 30000;

function validConfig(env) {
  return typeof env?.SUPABASE_URL === "string" &&
    /^https:\/\//i.test(env.SUPABASE_URL) &&
    typeof env?.SUPABASE_ANON_KEY === "string" &&
    env.SUPABASE_ANON_KEY.length > 10;
}

async function rpc({ env, authorization, name, body, fetchImpl }) {
  if (!validConfig(env) || typeof authorization !== "string" || !authorization.startsWith("Bearer ")) {
    return { ok: false, code: "INFERENCE_QUEUE_NOT_CONFIGURED", error: "ASTRA inference queue is not configured." };
  }
  try {
    const response = await fetchImpl(
      String(env.SUPABASE_URL).replace(/\/+$/, "") + "/rest/v1/rpc/" + name,
      {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: authorization,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify(body),
        redirect: "follow"
      }
    );
    if (!response.ok) return {
      ok: false,
      code: "INFERENCE_QUEUE_RPC_FAILED",
      status: response.status,
      error: "ASTRA inference queue RPC failed."
    };
    let data;
    try { data = await response.json(); }
    catch {
      return { ok: false, code: "INFERENCE_QUEUE_INVALID_RESPONSE", status: response.status, error: "ASTRA inference queue returned invalid JSON." };
    }
    return { ok: true, data: Array.isArray(data) ? data[0] : data };
  } catch (error) {
    return {
      ok: false,
      code: "INFERENCE_QUEUE_NETWORK_ERROR",
      errorName: String(error?.name || "Error").slice(0, 80),
      error: "ASTRA inference queue network request failed."
    };
  }
}

export async function acquireAstraAiInferenceSlot({
  env, authorization, requestId = crypto.randomUUID(),
  fetchImpl = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  maxWaitMs = MAX_WAIT_MS
}) {
  const started = Date.now();
  while (Date.now() - started <= maxWaitMs) {
    const result = await rpc({
      env, authorization, fetchImpl,
      name: "astra_acquire_ai_inference_slot",
      body: { p_request_id: requestId, p_lease_seconds: LEASE_SECONDS }
    });
    if (!result.ok || !result.data || typeof result.data.granted !== "boolean") {
      await releaseAstraAiInferenceSlot({ env, authorization, requestId, fetchImpl }).catch(() => {});
      return {
        allowed: false, status: result.status || 503,
        code: result.code || "INFERENCE_QUEUE_INVALID_RESPONSE",
        error: result.error || "ASTRA inference queue returned an invalid response."
      };
    }
    if (result.data.granted === true && typeof result.data.lease_token === "string") {
      return { allowed: true, requestId, leaseToken: result.data.lease_token };
    }
    if (result.data.full === true) {
      return { allowed: false, status: 429, code: "INFERENCE_QUEUE_FULL", error: "ASTRA's inference queue is full. Please retry shortly.", retryAfterSeconds: 5 };
    }
    await sleep(POLL_INTERVAL_MS);
  }
  await releaseAstraAiInferenceSlot({ env, authorization, requestId, fetchImpl });
  return { allowed: false, status: 429, code: "INFERENCE_QUEUE_WAIT_LIMIT", error: "ASTRA is busy. Your request reached the waiting limit; please retry shortly.", retryAfterSeconds: 5 };
}

export async function renewAstraAiInferenceSlot({ env, authorization, requestId, leaseToken, fetchImpl = fetch }) {
  const result = await rpc({
    env, authorization, fetchImpl,
    name: "astra_renew_ai_inference_slot",
    body: { p_request_id: requestId, p_lease_token: leaseToken, p_lease_seconds: LEASE_SECONDS }
  });
  return result.ok && result.data === true;
}

export async function releaseAstraAiInferenceSlot({ env, authorization, requestId, leaseToken = null, fetchImpl = fetch }) {
  const result = await rpc({
    env, authorization, fetchImpl,
    name: "astra_release_ai_inference_slot",
    body: { p_request_id: requestId, p_lease_token: leaseToken }
  });
  return result.ok && result.data === true;
}

/**
 * Keep the response stream alive until its database lease has been released.
 * Cloudflare may end a detached stream task once the response is closed, so
 * cleanup must finish before closeStream is called.
 */
export async function finalizeAstraAiInferenceStream({ release, closeStream }) {
  let released = false;
  try {
    released = typeof release === "function" && await release() === true;
  } catch {
    released = false;
  }
  try { if (typeof closeStream === "function") closeStream(); } catch {}
  return released;
}

export const ASTRA_AI_INFERENCE_QUEUE = Object.freeze({
  concurrentSlots: 4,
  maximumWaiting: 40,
  maximumQueuedPerAccount: 3,
  leaseSeconds: LEASE_SECONDS,
  maximumWaitMs: MAX_WAIT_MS,
  pollIntervalMs: POLL_INTERVAL_MS
});
