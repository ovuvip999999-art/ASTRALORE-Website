export const NOVA_INSTRUCT_WASM_RUNTIME_VERSION = "4.3.2";
export const NOVA_INSTRUCT_WASM_MODEL = "HuggingFaceTB/SmolLM2-135M-Instruct";
export const NOVA_INSTRUCT_WASM_REVISION = "a91318be21aeaf0879874faa161dcb40c68847e9";
export const NOVA_INSTRUCT_WASM_DTYPE = "q8";
export const NOVA_INSTRUCT_WASM_MODEL_SIZE_MB = 137;
export const NOVA_INSTRUCT_WASM_MAX_NEW_TOKENS = 64;
export const NOVA_INSTRUCT_WASM_MAX_PROMPT_CHARS = 400;

export function normalizeInstructionPrompt(value) {
  const prompt = String(value ?? "").trim().slice(0, NOVA_INSTRUCT_WASM_MAX_PROMPT_CHARS);
  if (!prompt) throw new Error("Enter an instruction before generating.");
  return prompt;
}

export function extractInstructionResponse(result) {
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
  if (!response.trim()) {
    throw new Error("The instruction model returned no assistant response.");
  }
  return response.trim();
}
