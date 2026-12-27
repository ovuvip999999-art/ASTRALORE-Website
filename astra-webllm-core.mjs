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
  const records = Array.isArray(modelList) ? modelList.filter(item =>
    item && typeof item.model_id === "string" && item.model_id.trim()
  ) : [];
  const compact = records.filter(item =>
    /(?:instruct|chat)/i.test(item.model_id) &&
    /(?:0\.5|1\.0|1\.1|1\.5)B/i.test(item.model_id)
  );
  if (!compact.length) throw new Error("WebLLM has no supported model at or below 1.5B parameters; no larger model was loaded.");
  const size = id => {
    const match = id.match(/(0\.5|1\.0|1\.1|1\.5)B/i);
    return match ? Number(match[1]) : Number.POSITIVE_INFINITY;
  };
  const score = item => size(item.model_id) * 100 +
    (/(?:q4f16|q4f32)/i.test(item.model_id) ? 0 : 10) +
    (/(?:Qwen2\.5-Coder)/i.test(item.model_id) ? 1 : 0);
  return [...compact].sort((a, b) => score(a) - score(b))[0].model_id;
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
