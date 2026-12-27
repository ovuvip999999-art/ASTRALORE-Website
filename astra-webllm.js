import { assessBrowserDevice, chooseBrowserModel, buildBrowserChatMessages, PINNED_BROWSER_MODEL_ID, PINNED_MODEL_REPOSITORY_SIZE_MB, PINNED_MODEL_VRAM_ESTIMATE_MB } from "./astra-webllm-core.mjs?v=3.1";

(() => {
  const STORAGE_KEY = "astralore.nova.browser-inference.v3";
  const CDN_URL = "https://esm.run/@mlc-ai/web-llm@0.2.89";
  const PINNED_MODEL_REVISION = "7f69110badafbd6d8f6adda31d35f3b255df5041";
  const state = { enabled: false, loading: false, checking: false, ready: false, busy: false, engine: null, model: null, error: null, progress: "Not initialized", adapterAvailable: null };
  let enginePromise = null;
  let adapterProbePromise = null;
  const listeners = new Set();

  function snapshot() {
    return { enabled: state.enabled, loading: state.loading, checking: state.checking, ready: state.ready, busy: state.busy, model: state.model, error: state.error, progress: state.progress, adapterAvailable: state.adapterAvailable };
  }
  function notify() {
    const value = snapshot();
    listeners.forEach(listener => { try { listener(value); } catch {} });
    document.dispatchEvent(new CustomEvent("astra:webllm-status", { detail: value }));
  }
  function setStatus(message) {
    state.progress = String(message || "").slice(0, 180);
    notify();
  }
  function isSupported() {
    return typeof navigator !== "undefined" && !!navigator.gpu &&
      typeof WebAssembly !== "undefined" && typeof Worker !== "undefined";
  }
  async function probeAdapter() {
    if (state.adapterAvailable !== null) return state.adapterAvailable;
    if (adapterProbePromise) return adapterProbePromise;
    adapterProbePromise = (async () => {
      if (!isSupported()) {
        state.adapterAvailable = false;
        state.error = "WebGPU is not exposed by this browser. Browser AI is unavailable; no hosted AI fallback is enabled.";
        return false;
      }
      try {
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) throw new Error("The browser returned no WebGPU adapter.");
        const capabilityIssue = assessBrowserDevice({
          deviceMemory: navigator.deviceMemory,
          hardwareConcurrency: navigator.hardwareConcurrency,
          maxBufferSize: adapter.limits?.maxBufferSize,
          maxStorageBufferBindingSize: adapter.limits?.maxStorageBufferBindingSize
        });
        if (capabilityIssue) throw new Error(capabilityIssue);
        state.adapterAvailable = true;
        state.error = null;
        return true;
      } catch (error) {
        state.adapterAvailable = false;
        state.enabled = false;
        state.ready = false;
        state.error = String(error?.message || "No usable WebGPU adapter is available on this browser/device.") + " Browser AI stays off; no hosted AI fallback is enabled.";
        try { localStorage.removeItem(STORAGE_KEY); } catch {}
        return false;
      } finally {
        state.progress = state.error || (state.adapterAvailable ? "WebGPU adapter ready" : "Browser AI unavailable");
        notify();
      }
    })().finally(() => { adapterProbePromise = null; });
    return adapterProbePromise;
  }
  async function checkCompatibility() {
    if (state.checking) return snapshot();
    state.checking = true;
    state.error = null;
    state.adapterAvailable = null;
    setStatus("Checking WebGPU device compatibility only · no model download…");
    try {
      await probeAdapter();
      if (state.adapterAvailable) {
        state.error = null;
        state.progress = "Compatible · pinned model files about " + PINNED_MODEL_REPOSITORY_SIZE_MB + " MB; estimated VRAM " + PINNED_MODEL_VRAM_ESTIMATE_MB + " MB. Runtime assets are additional.";
      }
      return snapshot();
    } finally {
      state.checking = false;
      notify();
    }
  }
  async function loadEngine() {
    if (state.engine) return state.engine;
    if (enginePromise) return enginePromise;
    if (!isSupported()) throw new Error("This browser does not expose WebGPU. Browser AI is unavailable; No hosted AI fallback is enabled.");
    if (!(await probeAdapter())) throw new Error(state.error || "No usable WebGPU adapter is available. Browser AI is unavailable.");
    state.loading = true;
    state.error = null;
    setStatus("Loading WebLLM runtime…");
    enginePromise = (async () => {
      const webllm = await import(CDN_URL);
      const model = chooseBrowserModel(webllm.prebuiltAppConfig?.model_list);
      state.model = model;
      const originalRecord = webllm.prebuiltAppConfig.model_list.find(item => item.model_id === model);
      const pinnedRecord = {
        ...originalRecord,
        model: "https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC/resolve/" + PINNED_MODEL_REVISION
      };
      const pinnedConfig = { ...webllm.prebuiltAppConfig, model_list: [pinnedRecord], cacheBackend: "cache" };
      setStatus("Downloading pinned " + model + " · model files about " + PINNED_MODEL_REPOSITORY_SIZE_MB + " MB; runtime assets additional.");
      const engine = await webllm.CreateMLCEngine(model, {
        appConfig: pinnedConfig,
        initProgressCallback: report => {
          const text = report?.text || report?.progress || "Loading model…";
          setStatus(String(text));
        }
      });
      state.engine = engine;
      state.ready = true;
      state.loading = false;
      state.error = null;
      setStatus("Ready · " + model);
      return engine;
    })().catch(error => {
      state.loading = false;
      state.ready = false;
      state.engine = null;
      state.error = String(error?.message || error).slice(0, 300);
      state.progress = state.error;
      notify();
      throw error;
    }).finally(() => { enginePromise = null; });
    return enginePromise;
  }
  async function enable() {
    if (state.adapterAvailable !== true) {
      throw new Error("Run CHECK DEVICE COMPATIBILITY first. No model has been downloaded.");
    }
    if (!window.confirm("Download and initialize the pinned Qwen2.5 0.5B model now? Model repository size is about 290 MB; additional WebLLM runtime assets may download. Estimated GPU-memory requirement is about 945 MB, and actual memory use can be higher. This may still slow or freeze this device. Continue only if you are comfortable with that risk.")) {
      return snapshot();
    }
    state.enabled = true;
    try { localStorage.setItem(STORAGE_KEY, "true"); } catch {}
    notify();
    try {
      await loadEngine();
      return snapshot();
    } catch (error) {
      state.enabled = false;
      try { localStorage.setItem(STORAGE_KEY, "false"); } catch {}
      notify();
      throw error;
    }
  }
  function disable() {
    state.enabled = false;
    try { localStorage.setItem(STORAGE_KEY, "false"); } catch {}
    setStatus(state.ready ? "Model remains cached in this browser; Browser AI is off." : "Browser AI is off.");
    notify();
    return snapshot();
  }
  async function chat({ question, history = [], onToken, signal, systemPrompt, maxTokens = 700, temperature = 0.35 } = {}) {
    if (!state.enabled) throw new Error("Enable Nova Browser AI in Settings first.");
    if (state.busy) throw new Error("Nova Browser AI is already generating a response.");
    if (signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
    state.busy = true;
    notify();
    let reply = "";
    let engine = null;
    const abort = () => { try { engine?.interruptGenerate?.(); } catch {} };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      engine = await loadEngine();
      if (signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
      const stream = await engine.chat.completions.create({
        messages: [
          { role: "system", content: typeof systemPrompt === "string" && systemPrompt.trim() ? systemPrompt.slice(0, 12000) : "You are Nova, ASTRA browser coding assistant. Help users understand software, design solutions, and write code." },
          ...buildBrowserChatMessages(history, question)
        ],
        temperature: Math.max(0, Math.min(1, Number(temperature) || 0.35)),
        top_p: 0.9,
        max_tokens: Math.max(64, Math.min(512, Math.floor(Number(maxTokens) || 256))),
        stream: true
      });
      for await (const chunk of stream) {
        if (signal?.aborted) throw new DOMException("The request was cancelled.", "AbortError");
        const token = chunk.choices?.[0]?.delta?.content || "";
        if (token) {
          reply += token;
          if (typeof onToken === "function") onToken(reply);
        }
      }
      if (!reply.trim()) throw new Error("The browser model returned an empty response.");
      return { reply, provider: "webllm-browser", model: state.model };
    } finally {
      signal?.removeEventListener("abort", abort);
      state.busy = false;
      notify();
    }
  }
  function subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    listeners.add(listener);
    listener(snapshot());
    return () => listeners.delete(listener);
  }
  // Browser AI is session-opt-in: a previous setting never triggers model loading
  // or allows a chat message to initialize the model after a fresh page load.
  state.enabled = false;
  try { localStorage.setItem(STORAGE_KEY, "false"); } catch {}
  window.ASTRAWebLLM = { checkCompatibility, enable, disable, chat, subscribe, getStatus: snapshot, isEnabled: () => state.enabled, isSupported, isAvailable: () => state.adapterAvailable !== false };

  const toggle = document.getElementById("astraWebllmToggle");
  const checkButton = document.getElementById("astraWebllmCheck");
  const statusNode = document.getElementById("astraWebllmStatus");
  const detailNode = document.getElementById("astraWebllmDetails");
  function syncControls(value = snapshot()) {
    if (statusNode) {
      statusNode.textContent = value.loading ? value.progress :
        value.error ? "Unavailable · " + value.error :
        value.adapterAvailable === null ? (value.checking ? "Checking device compatibility…" : "Off · device not checked") :
        value.adapterAvailable === false ? "Device check failed · Browser AI off" :
        value.enabled && value.ready ? "Ready · " + String(value.model || "WebLLM") :
        value.enabled ? "Enabled · model loading" :
        value.ready ? "Model cached · Browser AI off" : "Compatible · model not downloaded";
    }
    if (detailNode) {
      detailNode.textContent = value.adapterAvailable === true
        ? "Pinned model: " + PINNED_BROWSER_MODEL_ID + " · about " + PINNED_MODEL_REPOSITORY_SIZE_MB + " MB model files; runtime assets additional · estimated VRAM " + PINNED_MODEL_VRAM_ESTIMATE_MB + " MB. Compatibility checks do not guarantee stable performance."
        : value.adapterAvailable === false
          ? (value.error || "This device did not pass the WebGPU capability check. No model was downloaded.")
          : "Compatibility check uses WebGPU only. It does not download the model.";
    }
    if (checkButton) {
      checkButton.disabled = value.checking || value.loading;
      checkButton.textContent = value.checking ? "CHECKING DEVICE…" : "CHECK DEVICE COMPATIBILITY";
    }
    if (toggle) {
      toggle.disabled = value.loading || value.checking || value.adapterAvailable !== true;
      toggle.textContent = value.loading ? "LOADING BROWSER MODEL…" :
        value.enabled ? "TURN OFF BROWSER AI" : "DOWNLOAD ~290 MB MODEL & ENABLE";
    }
  }
  checkButton?.addEventListener("click", async () => {
    try {
      await checkCompatibility();
    } catch (error) {
      if (statusNode) statusNode.textContent = "Device check failed · " + String(error?.message || error).slice(0, 180);
    } finally {
      syncControls();
    }
  });
  toggle?.addEventListener("click", async () => {
    try {
      if (state.enabled) disable();
      else await enable();
    } catch (error) {
      if (statusNode) statusNode.textContent = "Could not enable Browser AI · " + String(error?.message || error).slice(0, 180);
    } finally {
      syncControls();
    }
  });
  subscribe(syncControls);
  window.addEventListener("astra:webllm-status", event => syncControls(event.detail));
  syncControls();
  notify();
  // GPU probing is deferred until the user explicitly runs the compatibility check.
  // Model download requires a separate confirmation; no larger catalog fallback exists.
})();
