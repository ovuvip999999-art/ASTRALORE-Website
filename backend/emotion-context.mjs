const EMOTION_SIGNALS = Object.freeze([
  { key: "frustration", pattern: /\b(frustrat(?:ed|ing)|annoy(?:ed|ing)|fed up|going in circles|stuck again)\b/i },
  { key: "exhaustion", pattern: /\b(exhaust(?:ed|ing)|drained|worn out|burnt out|tired|fatigued)\b/i },
  { key: "stress", pattern: /\b(stress(?:ed|ful)?|overwhelmed|under pressure|anxious|worried)\b/i },
  { key: "disappointment", pattern: /\b(disappoint(?:ed|ing)|let down|expected more)\b/i },
  { key: "sadness", pattern: /\b(sad|down|upset|low mood|feeling low)\b/i },
  { key: "excitement", pattern: /\b(excited|thrilled|can't wait|really proud|amazing news)\b/i },
  { key: "curiosity", pattern: /\b(curious|wonder|fascinat(?:ed|ing)|intrigu(?:ed|ing))\b/i },
  { key: "awe", pattern: /\b(awe|beautiful|breathtaking|mind.?blowing|universe is incredible)\b/i }
]);

const DECAY_PER_LATER_USER_TURN = 0.58;
const MIN_RELEVANT_WEIGHT = 0.28;
const MAX_TRACKED_SIGNALS = 2;

/**
 * Derive short-lived conversational tone signals from the active conversation.
 * This is deliberately computed per request and is never persisted.
 */
export function deriveEmotionalState(history) {
  if (!Array.isArray(history)) return [];

  const userMessages = history
    .filter(item => item && item.role === "user" && typeof item.content === "string")
    .slice(-12);

  const latestByEmotion = new Map();
  for (let index = 0; index < userMessages.length; index += 1) {
    const content = userMessages[index].content.slice(0, 2000);
    for (const signal of EMOTION_SIGNALS) {
      if (!signal.pattern.test(content)) continue;
      const laterUserTurns = userMessages.length - index - 1;
      const weight = Math.pow(DECAY_PER_LATER_USER_TURN, laterUserTurns);
      const previous = latestByEmotion.get(signal.key);
      if (!previous || weight > previous.weight) {
        latestByEmotion.set(signal.key, { emotion: signal.key, weight });
      }
    }
  }

  return [...latestByEmotion.values()]
    .filter(item => item.weight >= MIN_RELEVANT_WEIGHT)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MAX_TRACKED_SIGNALS)
    .map(item => ({ emotion: item.emotion, weight: Number(item.weight.toFixed(2)) }));
}

export function buildEmotionalContinuityContext(history) {
  const state = deriveEmotionalState(history);
  if (!state.length) return "";

  const signals = state
    .map(item => item.emotion + " (residual relevance " + item.weight.toFixed(2) + ")")
    .join(", ");

  return [
    "",
    "SHORT-LIVED CONVERSATIONAL TONE CONTEXT (derived only from this authenticated conversation's recent user messages; not saved to memory):",
    signals + ".",
    "Treat these as weak, uncertain context signals, not facts or diagnoses. The latest user message always takes priority.",
    "Let a signal influence tone only when it is relevant to the current topic. If the user clearly changes to an unrelated topic, drop the old tone naturally rather than forcing a bridge or mentioning the old emotion.",
    "These signals are recomputed from bounded conversation history on each request and must never be written into permanent user memory."
  ].join("\n");
}
