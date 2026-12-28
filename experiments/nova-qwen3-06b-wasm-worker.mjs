import {
  NOVA_QWEN3_DTYPE,
  NOVA_QWEN3_MODEL,
  NOVA_QWEN3_REVISION,
  NOVA_QWEN3_RUNTIME_VERSION,
  extractQwen3Response,
  normalizeQwen3TokenLimit,
  NOVA_QWEN3_DEFAULT_NEW_TOKENS
} from "./nova-qwen3-06b-wasm-core.mjs";

let generator = null;
let TextStreamerClass = null;
let busy = false;
let wasmThreads = 1;

self.onmessage = async event => {
  const message = event.data || {};
  if (message.type === "load") {
    if (busy || generator) return;
    busy = true;
    try {
      self.postMessage({ type: "status", message: "Starting Qwen3 model load in background worker…" });
      const { env, pipeline, TextStreamer: ImportedTextStreamer } = await import(
        "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + NOVA_QWEN3_RUNTIME_VERSION
      );
      if (typeof ImportedTextStreamer !== "function") {
        throw new Error("This Transformers.js build does not export TextStreamer.");
      }
      TextStreamerClass = ImportedTextStreamer;
      wasmThreads = self.crossOriginIsolated ? 2 : 1;
      env.backends.onnx.wasm.numThreads = wasmThreads;
      env.backends.onnx.wasm.proxy = false;
      generator = await pipeline("text-generation", NOVA_QWEN3_MODEL, {
        device: "wasm",
        dtype: NOVA_QWEN3_DTYPE,
        revision: NOVA_QWEN3_REVISION,
        progress_callback(info) {
          if (!info || typeof info !== "object") return;
          self.postMessage({ type: "progress", info: {
            status: info.status,
            file: typeof info.file === "string" ? info.file : "",
            progress: Number.isFinite(info.progress) ? info.progress : null
          }});
        }
      });
      self.postMessage({ type: "loaded", wasmThreads, crossOriginIsolated: self.crossOriginIsolated === true });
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
      const maxNewTokens = normalizeQwen3TokenLimit(message.maxNewTokens, NOVA_QWEN3_DEFAULT_NEW_TOKENS);
      if (typeof TextStreamerClass !== "function") {
        throw new Error("TextStreamer is unavailable. Reload the page and load the model again.");
      }
      const streamer = new TextStreamerClass(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function(text) {
          if (text) self.postMessage({ type: "token", text });
        }
      });
      const prompt = String(message.prompt || "").trim() + "\n/no_think";
      self.postMessage({ type: "generation-started", maxNewTokens, wasmThreads });
      const result = await generator([
        { role: "system", content: "You are a helpful assistant. Follow the user's instruction exactly. Answer directly and concisely. If information is unavailable, say so." },
        { role: "user", content: prompt }
      ], { max_new_tokens: maxNewTokens, do_sample: false, streamer });
      self.postMessage({ type: "generated", response: extractQwen3Response(result), maxNewTokens, wasmThreads });
    } catch (error) {
      self.postMessage({ type: "error", operation: "generate", message: String(error?.message || error).slice(0, 500) });
    } finally {
      busy = false;
    }
  }
};
