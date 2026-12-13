const USER_PER_MINUTE_LIMIT = 20;
const USER_PER_DAY_LIMIT = 400;
const GLOBAL_PER_MINUTE_LIMIT = 300;

function validConfig(env) {
  return typeof env?.SUPABASE_URL === "string" &&
    /^https:\/\//i.test(env.SUPABASE_URL) &&
    typeof env.SUPABASE_ANON_KEY === "string" &&
    env.SUPABASE_ANON_KEY.length > 20;
}

/**
 * Atomically consumes account and global request buckets in Postgres.
 * Fails closed: an unavailable limiter must not silently allow unmetered AI traffic.
 */
export async function consumeAstraAiCapacity({
  env,
  authorization,
  fetchImpl = fetch
}) {
  if (!validConfig(env) || typeof authorization !== "string" || !authorization.startsWith("Bearer ")) {
    return { allowed: false, status: 503, error: "ASTRA traffic protection is not configured." };
  }

  let response;
  try {
    response = await fetchImpl(
      String(env.SUPABASE_URL).replace(/\/+$/, "") + "/rest/v1/rpc/astra_consume_ai_request_capacity",
      {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: authorization,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: "{}",
        redirect: "error"
      }
    );
  } catch {
    return { allowed: false, status: 503, error: "ASTRA traffic protection is temporarily unavailable." };
  }

  if (!response.ok) {
    return { allowed: false, status: 503, error: "ASTRA could not verify request capacity. Please retry shortly." };
  }

  let result;
  try { result = await response.json(); }
  catch { return { allowed: false, status: 503, error: "ASTRA traffic protection returned an invalid response." }; }

  if (!result || typeof result.allowed !== "boolean") {
    return { allowed: false, status: 503, error: "ASTRA traffic protection returned an invalid response." };
  }
  if (!result.allowed) {
    const retryAfterSeconds = Number.isInteger(result.retry_after_seconds)
      ? Math.max(1, Math.min(86400, result.retry_after_seconds))
      : 60;
    return {
      allowed: false,
      status: 429,
      error: result.scope === "global"
        ? "ASTRA is handling high traffic right now. Please retry shortly."
        : "You've reached the current ASTRA request limit. Please retry after the displayed wait.",
      retryAfterSeconds,
      scope: result.scope === "global" ? "global" : "account"
    };
  }
  return { allowed: true };
}

export const ASTRA_AI_CAPACITY_LIMITS = Object.freeze({
  userPerMinute: USER_PER_MINUTE_LIMIT,
  userPerDay: USER_PER_DAY_LIMIT,
  globalPerMinute: GLOBAL_PER_MINUTE_LIMIT
});
