import {
  acquireAstraAiInferenceSlot,
  renewAstraAiInferenceSlot,
  releaseAstraAiInferenceSlot
} from "./ai-inference-queue.mjs";

const HEARTBEAT_MS = 25_000;

/**
 * Runs one auxiliary Workers AI inference under the same durable global queue
 * used by primary chat generation. The primary chat path keeps its lease across
 * streaming and memory extraction and does not use this helper.
 */
export async function runAstraAiWithInferenceSlot({
  env,
  authorization,
  run,
  fetchImpl = fetch,
  setIntervalImpl = setInterval,
  clearIntervalImpl = clearInterval
}) {
  if (typeof run !== "function") throw new TypeError("An ASTRA inference callback is required.");

  const slot = await acquireAstraAiInferenceSlot({ env, authorization, fetchImpl });
  if (!slot.allowed) {
    const error = new Error(slot.error || "ASTRA inference queue is temporarily unavailable.");
    error.status = slot.status || 503;
    error.code = slot.code || "INFERENCE_QUEUE_UNAVAILABLE";
    error.retryAfterSeconds = slot.retryAfterSeconds || 5;
    throw error;
  }

  const heartbeat = setIntervalImpl(() => {
    renewAstraAiInferenceSlot({
      env,
      authorization,
      requestId: slot.requestId,
      leaseToken: slot.leaseToken,
      fetchImpl
    }).then(renewed => {
      if (!renewed) console.error("ASTRA auxiliary inference lease renewal was not confirmed");
    }).catch(() => console.error("ASTRA auxiliary inference lease renewal failed"));
  }, HEARTBEAT_MS);

  try {
    return await run();
  } finally {
    clearIntervalImpl(heartbeat);
    await releaseAstraAiInferenceSlot({
      env,
      authorization,
      requestId: slot.requestId,
      leaseToken: slot.leaseToken,
      fetchImpl
    }).catch(() => false);
  }
}
