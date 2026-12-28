export const NOVA_QWEN3_RUNTIME_VERSION = "4.3.2";
export const NOVA_QWEN3_MODEL = "onnx-community/Qwen3-0.6B-ONNX";
export const NOVA_QWEN3_REVISION = "79346d370dfae34801d26993fda9ae2372900fd0";
export const NOVA_QWEN3_DTYPE = "q4f16";
export const NOVA_QWEN3_MODEL_SIZE_MB = 570;
export const NOVA_QWEN3_DEFAULT_NEW_TOKENS = 64;
export const NOVA_QWEN3_MAX_NEW_TOKENS = 96;
export const NOVA_QWEN3_MAX_PROMPT_CHARS = 500;

export function normalizeQwen3TokenLimit(value, fallback = NOVA_QWEN3_DEFAULT_NEW_TOKENS) {
  if (!Number.isInteger(value)) return fallback;
  return Math.max(1, Math.min(NOVA_QWEN3_MAX_NEW_TOKENS, value));
}

export function normalizeQwen3Prompt(value) {
  const prompt = String(value ?? "").trim().slice(0, NOVA_QWEN3_MAX_PROMPT_CHARS);
  if (!prompt) throw new Error("Enter an instruction before generating.");
  return prompt;
}

export function extractQwen3Response(result) {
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
  if (!response.trim()) throw new Error("The Qwen3 0.6B model returned no assistant response.");
  return response.trim();
}

export function readQwen3HeapSnapshot(performanceObject = globalThis.performance) {
  const memory = performanceObject?.memory;
  if (!memory || !Number.isFinite(memory.usedJSHeapSize)) return null;
  return Math.round(memory.usedJSHeapSize / (1024 * 1024) * 10) / 10;
}
