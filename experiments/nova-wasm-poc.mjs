import {
  assessWasmDevice,
  extractGeneratedText,
  normalizeWasmPrompt,
  NOVA_WASM_TEST_MODEL,
  NOVA_WASM_TEST_MODEL_REVISION,
  NOVA_WASM_TEST_MODEL_DTYPE,
  NOVA_WASM_MAX_NEW_TOKENS,
  NOVA_WASM_RUNTIME_VERSION
} from "./nova-wasm-core.mjs";

(() => {
  const byId = id => document.getElementById(id);
  const loadButton = byId("load-model");
  const runButton = byId("run-test");
  const promptInput = byId("test-prompt");
  const output = byId("test-output");
  const status = byId("test-status");
  const progress = byId("test-progress");
  const device = {
    secureContext: window.isSecureContext === true,
    webAssemblyAvailable: typeof WebAssembly !== "undefined",
    deviceMemory: navigator.deviceMemory,
    hardwareConcurrency: navigator.hardwareConcurrency
  };

  let generator = null;
  let loadPromise = null;
  let running = false;

  function setStatus(message) {
    status.textContent = message;
  }

  function setBusy(busy) {
    loadButton.disabled = busy || Boolean(generator);
    runButton.disabled = busy || !generator;
    promptInput.disabled = busy;
  }

  const issue = assessWasmDevice(device);
  if (issue) {
    setStatus(issue);
    loadButton.disabled = true;
  } else {
    setStatus(
      "Device checks passed · " + device.deviceMemory + " GB reported memory · " +
      device.hardwareConcurrency + " logical CPU cores. Model is not loaded."
    );
  }

  async function loadModel() {
    if (generator) return generator;
    if (loadPromise) return loadPromise;
    if (issue) throw new Error(issue);
    if (!window.confirm(
      "Load the experimental TinyStories 33M Q8 model? The selected ONNX model file is approximately 116 MB, plus the Transformers.js/WASM runtime. It is a story-generation test model, NOT Nova's assistant model. Downloading is optional and starts only after confirmation."
    )) return null;

    setBusy(true);
    progress.textContent = "Starting model load…";
    setStatus("Loading the experimental CPU/WASM model. This may take several minutes.");
    loadPromise = (async () => {
      const { pipeline } = await import(
        "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + NOVA_WASM_RUNTIME_VERSION
      );
      const instance = await pipeline("text-generation", NOVA_WASM_TEST_MODEL, {
        device: "wasm",
        dtype: NOVA_WASM_TEST_MODEL_DTYPE,
        revision: NOVA_WASM_TEST_MODEL_REVISION,
        progress_callback(info) {
          if (!info || typeof info !== "object") return;
          const file = typeof info.file === "string" ? info.file : "";
          if (info.status === "progress") {
            const percent = Number.isFinite(info.progress) ? " · " + info.progress.toFixed(1) + "%" : "";
            progress.textContent = (file || "Downloading model assets") + percent;
          } else if (info.status === "done") {
            progress.textContent = (file || "Model asset") + " · ready";
          } else if (info.status === "initiate") {
            progress.textContent = "Preparing " + (file || "model asset") + "…";
          }
        }
      });
      generator = instance;
      setStatus("WASM model loaded. You can run the short generation test.");
      return generator;
    })().catch(error => {
      generator = null;
      setStatus("Model load failed: " + String(error?.message || error).slice(0, 240));
      throw error;
    }).finally(() => {
      loadPromise = null;
      setBusy(false);
    });
    return loadPromise;
  }

  loadButton.addEventListener("click", async () => {
    try {
      await loadModel();
    } catch (error) {
      console.error("Nova WASM POC load failed", error);
    }
  });

  runButton.addEventListener("click", async () => {
    if (!generator || running) return;
    let prompt;
    try {
      prompt = normalizeWasmPrompt(promptInput.value);
    } catch (error) {
      setStatus(error.message);
      return;
    }
    running = true;
    setBusy(true);
    output.textContent = "";
    setStatus("Generating at most " + NOVA_WASM_MAX_NEW_TOKENS + " tokens on CPU/WASM…");
    const started = performance.now();
    try {
      const result = await generator(prompt, {
        max_new_tokens: NOVA_WASM_MAX_NEW_TOKENS,
        do_sample: false,
        return_full_text: true
      });
      const elapsedMs = Math.round(performance.now() - started);
      output.textContent = extractGeneratedText(result, prompt);
      setStatus("Generation complete · " + elapsedMs + " ms · WASM CPU. This measures runtime compatibility, not Nova answer quality.");
    } catch (error) {
      setStatus("Generation failed: " + String(error?.message || error).slice(0, 240));
      console.error("Nova WASM POC generation failed", error);
    } finally {
      running = false;
      setBusy(false);
    }
  });

  window.addEventListener("pagehide", () => {
    try { generator?.dispose?.(); } catch {}
    generator = null;
  }, { once: true });
})();
