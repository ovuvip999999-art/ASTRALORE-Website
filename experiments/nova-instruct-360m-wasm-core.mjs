export const NOVA_360M_RUNTIME_VERSION = "4.3.2";
export const NOVA_360M_MODEL = "HuggingFaceTB/SmolLM2-360M-Instruct";
export const NOVA_360M_REVISION = "6849e9f43f1a64e4604f0ef9d23adc8af4b4508f";
export const NOVA_360M_DTYPE = "q4f16";
export const NOVA_360M_MODEL_SIZE_MB = 273;
export const NOVA_360M_DEFAULT_NEW_TOKENS = 32;
export const NOVA_360M_MAX_NEW_TOKENS = 80;
export const NOVA_360M_MAX_PROMPT_CHARS = 500;

export function normalize360mTokenLimit(value, fallback = NOVA_360M_DEFAULT_NEW_TOKENS) {
  if (!Number.isInteger(value)) return fallback;
  return Math.max(1, Math.min(NOVA_360M_MAX_NEW_TOKENS, value));
}

export function normalize360mPrompt(value) {
  const prompt = String(value ?? "").trim().slice(0, NOVA_360M_MAX_PROMPT_CHARS);
  if (!prompt) throw new Error("Enter an instruction before generating.");
  return prompt;
}

export function extract360mResponse(result) {
  const generated = Array.isArray(result) ? result[0]?.generated_text : result?.generated_text;
  let response = "";
  if (Array.isArray(generated)) {
    const assistant = [...generated].reverse().find(message =>
      message && message.role === "assistant" && typeof message.content === "string"
    );
    response = assistant?.content ?? "";
  } else if (typeof generated === "string") {
    response = generated;
  }
  if (!response.trim()) throw new Error("The 360M model returned no assistant response.");
  return response.trim();
}

export function readHeapSnapshot(performanceObject = globalThis.performance) {
  const memory = performanceObject?.memory;
  if (!memory || !Number.isFinite(memory.usedJSHeapSize)) return null;
  return Math.round(memory.usedJSHeapSize / (1024 * 1024) * 10) / 10;
}
