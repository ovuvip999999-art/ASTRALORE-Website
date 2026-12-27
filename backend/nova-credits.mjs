const CREDITS_PER_ESTIMATED_TOKENS = 10;

function endpoint(env, authorization) {
  const baseUrl = String(env?.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  if (baseUrl.slice(0, 8).toLowerCase() !== "https://" ||
      typeof env?.SUPABASE_ANON_KEY !== "string" ||
      !authorization?.startsWith("Bearer ")) {
    const error = new Error("Nova's credit ledger is not configured for this authenticated session.");
    error.status = 503;
    error.code = "NOVA_CREDIT_LEDGER_NOT_CONFIGURED";
    throw error;
  }
  return { baseUrl, key: env.SUPABASE_ANON_KEY };
}

async function rpc({ env, authorization, name, body, fetchImpl = fetch }) {
  const config = endpoint(env, authorization);
  const response = await fetchImpl(config.baseUrl + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      apikey: config.key,
      Authorization: authorization,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    const error = new Error("Nova's credit ledger request failed (" + response.status + ").");
    error.status = response.status === 401 || response.status === 403 ? 401 : 503;
    error.code = "NOVA_CREDIT_LEDGER_REQUEST_FAILED";
    throw error;
  }
  return response.json();
}

export function estimateNovaCredits(messages, maxTokens) {
  const inputCharacters = (Array.isArray(messages) ? messages : [])
    .reduce((sum, item) => sum + String(item?.content || "").length, 0);
  const estimatedInputTokens = Math.ceil(inputCharacters / 4);
  const estimatedOutputTokens = Math.max(0, Math.ceil(Number(maxTokens) || 0));
  return Math.max(1, Math.ceil((estimatedInputTokens + estimatedOutputTokens) / CREDITS_PER_ESTIMATED_TOKENS));
}

export function estimateNovaActualCredits({ messages, result, outputText = "" }) {
  const reported = Number(result?.usage?.total_tokens);
  if (Number.isFinite(reported) && reported >= 0) return Math.ceil(reported / CREDITS_PER_ESTIMATED_TOKENS);
  const promptTokens = Number(result?.usage?.prompt_tokens);
  const completionTokens = Number(result?.usage?.completion_tokens);
  if (Number.isFinite(promptTokens) && promptTokens >= 0 &&
      Number.isFinite(completionTokens) && completionTokens >= 0) {
    return Math.ceil((promptTokens + completionTokens) / CREDITS_PER_ESTIMATED_TOKENS);
  }
  const inputCharacters = (Array.isArray(messages) ? messages : [])
    .reduce((sum, item) => sum + String(item?.content || "").length, 0);
  return Math.max(1, Math.ceil((Math.ceil(inputCharacters / 4) + Math.ceil(String(outputText || "").length / 4)) /
    CREDITS_PER_ESTIMATED_TOKENS));
}

export async function getNovaCreditStatus({ env, authorization, fetchImpl }) {
  return rpc({ env, authorization, name: "astra_nova_credit_status", body: {}, fetchImpl });
}

export async function runNovaModelWithCredits({
  env, authorization, userId, messages, maxTokens, run,
  fetchImpl = fetch, reservationId = crypto.randomUUID()
}) {
  if (!userId || typeof run !== "function") throw new TypeError("Nova credit accounting requires an authenticated user and model callback.");
  const reservedCredits = estimateNovaCredits(messages, maxTokens);
  const reservation = await rpc({
    env, authorization, fetchImpl,
    name: "astra_reserve_nova_credits",
    body: { p_reservation_id: reservationId, p_credits: reservedCredits }
  });
  if (!reservation?.allowed) {
    const error = new Error("Your Nova Stars allowance is exhausted. Your personal cooldown is active.");
    error.status = 429;
    error.code = "NOVA_DAILY_CREDITS_EXHAUSTED";
    error.creditStatus = reservation;
    error.resetsAt = reservation.resetsAt || reservation.cooldownUntil || null;
    throw error;
  }
  try {
    const result = await run();
    const outputText = typeof result?.response === "string" ? result.response :
      typeof result?.choices?.[0]?.message?.content === "string" ? result.choices[0].message.content : "";
    const actualCredits = Math.min(
      reservedCredits,
      estimateNovaActualCredits({ messages, result, outputText })
    );
    await rpc({
      env, authorization, fetchImpl,
      name: "astra_settle_nova_credits",
      body: { p_reservation_id: reservationId, p_actual_credits: actualCredits }
    });
    return result;
  } catch (error) {
    await rpc({
      env, authorization, fetchImpl,
      name: "astra_settle_nova_credits",
      body: { p_reservation_id: reservationId, p_actual_credits: 0 }
    }).catch(() => {});
    throw error;
  }
}

export const NOVA_CREDIT_POLICY = Object.freeze({
  freeDailyCredits: 5000,
  paidDailyCredits: 10000,
  estimatedTokensPerCredit: CREDITS_PER_ESTIMATED_TOKENS,
  resetTimezone: "UTC"
});


/**
 * Local inference still consumes a per-account Stars allowance. The model runs
 * on the user's device; these endpoints meter the app's normal client flow.
 * Client-side inference cannot be made tamper-proof because users control the
 * browser, so this is account-level product metering, not anti-cheat billing.
 */
export async function reserveNovaLocalCredits({ env, authorization, messages, maxTokens = 700, fetchImpl = fetch, reservationId = crypto.randomUUID() }) {
  const reservedCredits = estimateNovaCredits(messages, maxTokens);
  const reservation = await rpc({
    env, authorization, fetchImpl,
    name: "astra_reserve_nova_credits",
    body: { p_reservation_id: reservationId, p_credits: reservedCredits }
  });
  if (!reservation?.allowed) {
    const error = new Error("Your Nova Stars allowance is exhausted. Your personal cooldown is active.");
    error.status = 429;
    error.code = "NOVA_DAILY_CREDITS_EXHAUSTED";
    error.creditStatus = reservation;
    error.resetsAt = reservation.resetsAt || reservation.cooldownUntil || null;
    throw error;
  }
  return { reservationId, reservedCredits, creditStatus: reservation };
}

export async function settleNovaLocalCredits({ env, authorization, reservationId, messages, outputText, fetchImpl = fetch }) {
  const actualCredits = outputText
    ? estimateNovaActualCredits({ messages, outputText })
    : 0;
  await rpc({
    env, authorization, fetchImpl,
    name: "astra_settle_nova_credits",
    body: { p_reservation_id: reservationId, p_actual_credits: actualCredits }
  });
  return { actualCredits };
}

export async function releaseNovaLocalCredits({ env, authorization, reservationId, fetchImpl = fetch }) {
  await rpc({
    env, authorization, fetchImpl,
    name: "astra_settle_nova_credits",
    body: { p_reservation_id: reservationId, p_actual_credits: 0 }
  });
  return { released: true };
}
