export const NOVA_WASM_RUNTIME_VERSION = "4.3.2";
export const NOVA_WASM_TEST_MODEL = "onnx-community/TinyStories-33M-ONNX";
export const NOVA_WASM_TEST_MODEL_REVISION = "a32f19d";
export const NOVA_WASM_TEST_MODEL_DTYPE = "q8";
export const NOVA_WASM_MAX_NEW_TOKENS = 48;
export const NOVA_WASM_MAX_PROMPT_CHARS = 400;

export function assessWasmDevice({
  secureContext,
  webAssemblyAvailable,
  deviceMemory,
  hardwareConcurrency
} = {}) {
  if (secureContext !== true) {
    return "A secure context (HTTPS or localhost) is required. No model was loaded.";
  }
  if (webAssemblyAvailable !== true) {
    return "WebAssembly is unavailable in this browser. No model was loaded.";
  }
  if (!Number.isFinite(deviceMemory) || deviceMemory < 4) {
    return "The browser does not report at least 4 GB of device memory. This conservative test is disabled; no model was loaded.";
  }
  if (!Number.isFinite(hardwareConcurrency) || hardwareConcurrency < 4) {
    return "The browser does not report at least 4 logical CPU cores. This conservative test is disabled; no model was loaded.";
  }
  return null;
}

export function normalizeWasmPrompt(value) {
  const prompt = String(value ?? "").trim().slice(0, NOVA_WASM_MAX_PROMPT_CHARS);
  if (!prompt) throw new Error("Enter a short story prompt before generating.");
  return prompt;
}

export function extractGeneratedText(result, prompt) {
  const generated = Array.isArray(result) ? result[0]?.generated_text : result?.generated_text;
  if (typeof generated !== "string" || !generated.trim()) {
    throw new Error("The WASM test model returned no generated text.");
  }
  return generated.startsWith(prompt) ? generated.slice(prompt.length).trim() || generated : generated.trim();
}
