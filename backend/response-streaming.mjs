export const ASTRA_RESPONSE_COMPLETION_MARKER = "[[ASTRA_INTERNAL_COMPLETE_7D31A9]]";
export const ASTRA_STREAM_IDLE_TIMEOUT_MS = 90_000;
export const ASTRA_STREAM_HEARTBEAT_INTERVAL_MS = 15_000;
export const ASTRA_STANDARD_RESPONSE_PASSES = 3;
export const ASTRA_LONG_RESPONSE_PASSES = 8;

export function getAstraResponsePassLimit(longResponseRequested) {
  return longResponseRequested ? ASTRA_LONG_RESPONSE_PASSES : ASTRA_STANDARD_RESPONSE_PASSES;
}

export function buildAstraResponseBaseMessages(messages, {
  longResponseRequested = false,
  marker = ASTRA_RESPONSE_COMPLETION_MARKER
} = {}) {
  const completionContract = [
    "RESPONSE COMPLETION CONTRACT:",
    "Answer the user's complete request. Do not stop after an opening section or an arbitrary token limit.",
    "If the answer is not finished, stop at a natural boundary; the server will provide your previous answer and ask you to continue.",
    "Do not repeat existing answer text when continuing.",
    "Only after every requested part is complete, append this exact marker on its own final line: " + marker,
    "Never show or explain this internal marker."
  ].join(" ");
  const longContract = longResponseRequested
    ? " LONG RESPONSE MODE: Produce a thorough, continuous answer in non-repeating chunks. Do not compress away requested sections merely to fit one pass."
    : "";
  return (Array.isArray(messages) ? messages : []).map((item, index) => index === 0
    ? { ...item, content: String(item?.content || "") + "\n\n" + completionContract + longContract }
    : item);
}

export function buildAstraResponseContinuationMessages(baseMessages, reply, marker = ASTRA_RESPONSE_COMPLETION_MARKER) {
  return [
    ...(Array.isArray(baseMessages) ? baseMessages : []),
    { role: "assistant", content: String(reply || "") },
    { role: "user", content: "Continue exactly where you stopped. Do not repeat any existing text. Finish all remaining requested parts and append this exact marker on its own final line: " + marker }
  ];
}

export function parseAstraResponsePass(value, marker = ASTRA_RESPONSE_COMPLETION_MARKER, finishReason = "stop") {
  const text = String(value || "");
  const markerIndex = text.lastIndexOf(marker);
  if (markerIndex >= 0 && text.slice(markerIndex + marker.length).trim() === "") {
    return { content: text.slice(0, markerIndex).trimEnd(), complete: true, reason: "marker" };
  }
  // A successfully closed provider response is complete unless the provider
  // explicitly reports a token-limit stop. The marker is a hint, not a gate.
  const truncated = finishReason === "length" || finishReason === "max_tokens" || finishReason === "max_token";
  return { content: text, complete: !truncated, reason: truncated ? "token_limit" : "provider_stop" };
}
