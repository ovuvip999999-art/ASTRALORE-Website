import { assessBrowserDevice, chooseBrowserModel, buildBrowserChatMessages } from "./astra-webllm-core.mjs?v=3.0";

(() => {
  const STORAGE_KEY = "astralore.nova.browser-inference.v3";
  const CDN_URL = "https://esm.run/@mlc-ai/web-llm@0.2.89";
  const state = { enabled: false, loading: false, ready: false, busy: false, engine: null, model: null, error: null, progress: "Not initialized", adapterAvailable: null };
  let enginePromise = null;
  let adapterProbePromise = null;
  const listeners = new Set();

  function snapshot() {
    return { enabled: state.enabled, loading: state.loading, ready: state.ready, busy: state.busy, model: state.model, error: state.error, progress: state.progress, adapterAvailable: state.adapterAvailable };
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
      setStatus("Downloading " + model + " for this browser. The first download may take several minutes.");
      const engine = await webllm.CreateMLCEngine(model, {
        appConfig: { ...webllm.prebuiltAppConfig, cacheBackend: "cache" },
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
  try { state.enabled = localStorage.getItem(STORAGE_KEY) === "true"; } catch { state.enabled = false; }
  window.ASTRAWebLLM = { enable, disable, chat, subscribe, getStatus: snapshot, isEnabled: () => state.enabled, isSupported, isAvailable: () => state.adapterAvailable !== false };

  const toggle = document.getElementById("astraWebllmToggle");
  const statusNode = document.getElementById("astraWebllmStatus");
  function syncControls(value = snapshot()) {
    if (statusNode) {
      statusNode.textContent = value.loading ? value.progress :
        value.error ? "Unavailable · " + value.error :
        value.adapterAvailable === null ? (value.enabled ? "Checking device compatibility…" : "Off · device not checked") :
        value.adapterAvailable === false ? "No usable WebGPU adapter · Browser AI off" :
        value.enabled && value.ready ? "Ready · " + String(value.model || "WebLLM") :
        value.enabled ? "Enabled · model loads on first message" :
        value.ready ? "Model cached · Browser AI off" : "Available · not enabled";
    }
    if (toggle) {
      toggle.disabled = value.loading;
      toggle.textContent = value.loading ? "LOADING BROWSER MODEL…" :
        value.enabled ? "TURN OFF BROWSER AI" : "ENABLE BROWSER AI";
    }
  }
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
  // GPU probing is deferred until explicit Settings opt-in. The v3 key prevents
  // stale v2 preferences from silently enabling a heavy local model.
})();
