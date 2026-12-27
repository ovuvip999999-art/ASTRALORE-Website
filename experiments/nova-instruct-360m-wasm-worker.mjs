import {
  NOVA_360M_DTYPE,
  NOVA_360M_MAX_NEW_TOKENS,
  NOVA_360M_MODEL,
  NOVA_360M_REVISION,
  NOVA_360M_RUNTIME_VERSION,
  extract360mResponse
} from "./nova-instruct-360m-wasm-core.mjs";

let generator = null;
let busy = false;

self.onmessage = async event => {
  const message = event.data || {};
  if (message.type === "load") {
    if (busy || generator) return;
    busy = true;
    try {
      self.postMessage({ type: "status", message: "Starting model load in background worker…" });
      const { env, pipeline } = await import(
        "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + NOVA_360M_RUNTIME_VERSION
      );
      // Keep CPU contention bounded. Running in a worker keeps the page UI responsive.
      env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? 2 : 1;
      env.backends.onnx.wasm.proxy = false;
      generator = await pipeline("text-generation", NOVA_360M_MODEL, {
        device: "wasm",
        dtype: NOVA_360M_DTYPE,
        revision: NOVA_360M_REVISION,
        progress_callback(info) {
          if (!info || typeof info !== "object") return;
          self.postMessage({ type: "progress", info: {
            status: info.status,
            file: typeof info.file === "string" ? info.file : "",
            progress: Number.isFinite(info.progress) ? info.progress : null
          }});
        }
      });
      self.postMessage({ type: "loaded" });
    } catch (error) {
      generator = null;
      self.postMessage({ type: "error", operation: "load", message: String(error?.message || error).slice(0, 500) });
    } finally {
      busy = false;
    }
    return;
  }
  if (message.type === "generate") {
    if (!generator || busy) {
      self.postMessage({ type: "error", operation: "generate", message: "Model is not ready or another operation is running." });
      return;
    }
    busy = true;
    try {
      const result = await generator([
        { role: "system", content: "You are a helpful assistant. Follow the user's instruction concisely. If unsure, say so." },
        { role: "user", content: String(message.prompt || "") }
      ], { max_new_tokens: NOVA_360M_MAX_NEW_TOKENS, do_sample: false });
      self.postMessage({ type: "generated", response: extract360mResponse(result) });
    } catch (error) {
      self.postMessage({ type: "error", operation: "generate", message: String(error?.message || error).slice(0, 500) });
    } finally {
      busy = false;
    }
  }
};
