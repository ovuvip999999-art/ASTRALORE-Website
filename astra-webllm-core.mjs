export const PINNED_BROWSER_MODEL_ID = "Qwen2.5-0.5B-Instruct-q4f16_1-MLC";
export const PINNED_MODEL_REPOSITORY_SIZE_MB = 290;
export const PINNED_MODEL_VRAM_ESTIMATE_MB = 945;
export const MAX_HISTORY_MESSAGES = 6;
export const MAX_MESSAGE_CHARS = 3000;

export function assessBrowserDevice({ deviceMemory, hardwareConcurrency, maxBufferSize, maxStorageBufferBindingSize } = {}) {
  if (!Number.isFinite(deviceMemory) || deviceMemory < 8) return "On-device AI requires a browser-reported device memory of at least 8 GB. This device is not eligible; no model was loaded.";
  if (!Number.isFinite(hardwareConcurrency) || hardwareConcurrency < 6) return "On-device AI requires at least 6 logical CPU cores. This device is not eligible; no model was loaded.";
  if (!Number.isFinite(maxBufferSize) || maxBufferSize < 256 * 1024 * 1024 ||
      !Number.isFinite(maxStorageBufferBindingSize) || maxStorageBufferBindingSize < 128 * 1024 * 1024) {
    return "This GPU does not report the minimum WebGPU buffer limits for safe local inference. No model was loaded.";
  }
  return null;
}

export function chooseBrowserModel(modelList = []) {
  const records = Array.isArray(modelList) ? modelList : [];
  const pinned = records.find(item => item && item.model_id === PINNED_BROWSER_MODEL_ID);
  if (!pinned) throw new Error("The pinned low-resource browser model is not present in this WebLLM runtime; no alternative or larger model will be loaded.");
  return PINNED_BROWSER_MODEL_ID;
}

export function buildBrowserChatMessages(history, question) {
  const prior = Array.isArray(history) ? history.slice(-MAX_HISTORY_MESSAGES) : [];
  let remaining = 6000;
  const selected = [];
  for (const item of prior.filter(entry => entry && (entry.role === "user" || entry.role === "assistant")).reverse()) {
    if (remaining <= 0) break;
    const content = String(item.content || "").slice(-Math.min(MAX_MESSAGE_CHARS, remaining));
    if (!content.trim()) continue;
    selected.push({ role: item.role, content });
    remaining -= content.length;
  }
  selected.reverse();
  selected.push({ role: "user", content: String(question || "").slice(0, MAX_MESSAGE_CHARS) });
  return selected;
}
