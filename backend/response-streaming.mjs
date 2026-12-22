export const ASTRA_RESPONSE_COMPLETION_MARKER = "[[ASTRA_INTERNAL_COMPLETE_7D31A9]]";
export const ASTRA_STREAM_IDLE_TIMEOUT_MS = 300_000;
export const ASTRA_STREAM_HEARTBEAT_INTERVAL_MS = 15_000;
export const ASTRA_STANDARD_RESPONSE_PASSES = 3;
export const ASTRA_LONG_RESPONSE_PASSES = 8;
export const ASTRA_CODE_RESPONSE_PASSES = 20;
export const ASTRA_STANDARD_RESPONSE_MAX_CHARS = 80_000;
export const ASTRA_CODE_RESPONSE_MAX_CHARS = 200_000;

export function isAstraCodeGenerationRequest(value) {
  const message = String(value || "");
  const asksForCode = /\b(?:write|generate|create|build|make|implement|produce|code)\b/i.test(message);
  const namesCode = /\b(?:code|source|files?|scripts?|html|css|javascript|typescript|python|java|sql|website|web\s*app|web\s?page|application|app|program|function|component|project|dashboard|game|calculator|portfolio|landing\s?page|api|bot|tool|editor|interface|ui|site|extension)\b/i.test(message);
  const fileSet = /\b(?:\d+|multiple|all)\s+(?:separate\s+)?files?\b/i.test(message);
  return asksForCode && (namesCode || fileSet);
}

export function getAstraResponsePassLimit(longResponseRequested, codeGenerationRequested = false) {
  if (codeGenerationRequested) return ASTRA_CODE_RESPONSE_PASSES;
  return longResponseRequested ? ASTRA_LONG_RESPONSE_PASSES : ASTRA_STANDARD_RESPONSE_PASSES;
}

export function buildAstraResponseBaseMessages(messages, {
  longResponseRequested = false,
  codeGenerationRequested = false,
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
  const codeContract = codeGenerationRequested
    ? " COMPLETE CODE-GENERATION MODE: Treat every requested file, function, component, and behavior as mandatory. For multiple files, output each file separately with its exact filename and a complete fenced code block. Finish one file before starting the next. Never replace code with ellipses, summaries, TODO placeholders, omitted-function comments, or phrases such as 'rest of code'. Preserve imports and cross-file references. If the response budget for one pass is reached, stop at a clean file or code boundary; the server will continue from the exact stopping point. Do not claim completion until every requested file and code section has been emitted."
    : "";
  return (Array.isArray(messages) ? messages : []).map((item, index) => index === 0
    ? { ...item, content: String(item?.content || "") + "\n\n" + completionContract + longContract + codeContract }
    : item);
}

export function buildAstraResponseContinuationMessages(baseMessages, reply, marker = ASTRA_RESPONSE_COMPLETION_MARKER) {
  return [
    ...(Array.isArray(baseMessages) ? baseMessages : []),
    { role: "assistant", content: String(reply || "") },
    { role: "user", content: "Continue exactly where you stopped. Do not repeat any existing text. Finish all remaining requested parts and append this exact marker on its own final line: " + marker }
  ];
}

export function parseAstraResponsePass(value, marker = ASTRA_RESPONSE_COMPLETION_MARKER, finishReason = "stop", {
  requireMarker = false
} = {}) {
  const text = String(value || "");
  const markerIndex = text.lastIndexOf(marker);
  if (markerIndex >= 0 && text.slice(markerIndex + marker.length).trim() === "") {
    return { content: text.slice(0, markerIndex).trimEnd(), complete: true, reason: "marker" };
  }
  const truncated = finishReason === "length" || finishReason === "max_tokens" || finishReason === "max_token";
  if (requireMarker && !truncated) return { content: text, complete: false, reason: "completion_marker_missing" };
  return { content: text, complete: !truncated, reason: truncated ? "token_limit" : "provider_stop" };
}
