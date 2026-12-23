import { chooseBrowserModel, buildBrowserChatMessages } from "./astra-webllm-core.mjs";

(() => {
  const STORAGE_KEY = "astralore.nova.browser-inference.v1";
  const CDN_URL = "https://esm.run/@mlc-ai/web-llm@0.2.89";
  const state = { enabled: false, loading: false, ready: false, busy: false, engine: null, model: null, error: null, progress: "Not initialized" };
  let enginePromise = null;
  const listeners = new Set();

  function snapshot() {
    return { enabled: state.enabled, loading: state.loading, ready: state.ready, busy: state.busy, model: state.model, error: state.error, progress: state.progress };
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
  async function loadEngine() {
    if (state.engine) return state.engine;
    if (enginePromise) return enginePromise;
    if (!isSupported()) throw new Error("This browser does not expose WebGPU. Use a supported, updated browser/device or turn off Browser AI.");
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
      try { localStorage.removeItem(STORAGE_KEY); } catch {}
      notify();
      throw error;
    }
  }
  function disable() {
    state.enabled = false;
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    setStatus(state.ready ? "Model remains cached in this browser; Browser AI is off." : "Browser AI is off.");
    notify();
    return snapshot();
  }
  async function chat({ question, history = [], onToken, signal } = {}) {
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
          { role: "system", content: "You are Nova, ASTRA's browser-based coding assistant. Help users understand software, design solutions, and write code. This browser-chat prototype cannot inspect a repository, change workspace files, or run build/test commands. Never claim to have performed those actions. If asked to modify an existing repository, explain this limitation and provide a clearly labeled proposed patch or next step instead." },
          ...buildBrowserChatMessages(history, question)
        ],
        temperature: 0.35,
        top_p: 0.9,
        max_tokens: 700,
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
  try { state.enabled = localStorage.getItem(STORAGE_KEY) === "true"; } catch {}
  window.ASTRAWebLLM = { enable, disable, chat, subscribe, getStatus: snapshot, isEnabled: () => state.enabled, isSupported };

  const toggle = document.getElementById("astraWebllmToggle");
  const statusNode = document.getElementById("astraWebllmStatus");
  function syncControls(value = snapshot()) {
    if (statusNode) {
      statusNode.textContent = value.loading ? value.progress :
        value.error ? "Unavailable · " + value.error :
        !isSupported() ? "WebGPU unavailable in this browser" :
        value.enabled && value.ready ? "Ready · " + String(value.model || "WebLLM") :
        value.enabled ? "Enabled · model loads on first message" :
        value.ready ? "Model cached · Browser AI off" : "Available · not enabled";
    }
    if (toggle) {
      toggle.disabled = !isSupported() && !value.enabled;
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
})();
