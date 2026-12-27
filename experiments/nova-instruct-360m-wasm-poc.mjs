import {
  extract360mResponse,
  normalize360mPrompt,
  readHeapSnapshot,
  NOVA_360M_DTYPE,
  NOVA_360M_MAX_NEW_TOKENS,
  NOVA_360M_MODEL,
  NOVA_360M_MODEL_SIZE_MB,
  NOVA_360M_REVISION,
  NOVA_360M_RUNTIME_VERSION
} from "./nova-instruct-360m-wasm-core.mjs";
import { assessWasmDevice } from "./nova-wasm-core.mjs";

(() => {
  const byId = id => document.getElementById(id);
  const loadButton = byId("load");
  const runButton = byId("run");
  const runSuiteButton = byId("run-suite");
  const promptInput = byId("prompt");
  const output = byId("output");
  const suiteOutput = byId("suite-output");
  const status = byId("status");
  const progress = byId("progress");
  const device = {
    secureContext: window.isSecureContext === true,
    webAssemblyAvailable: typeof WebAssembly !== "undefined",
    deviceMemory: navigator.deviceMemory,
    hardwareConcurrency: navigator.hardwareConcurrency
  };
  let generator = null;
  let loadPromise = null;
  let running = false;

  function setStatus(message) { status.textContent = message; }
  function setBusy(busy) {
    loadButton.disabled = busy || Boolean(generator);
    runButton.disabled = busy || !generator;
    runSuiteButton.disabled = busy || !generator;
    promptInput.disabled = busy;
  }

  const issue = assessWasmDevice(device);
  if (issue) {
    setStatus(issue);
    loadButton.disabled = true;
  } else {
    setStatus("Device checks passed · " + (device.deviceMemory ?? "unknown") +
      " GB reported memory · " + device.hardwareConcurrency + " logical CPU cores. Model not loaded.");
  }

  async function loadModel() {
    if (generator) return generator;
    if (loadPromise) return loadPromise;
    if (issue) throw new Error(issue);
    const approved = window.confirm(
      "Download and load SmolLM2-360M-Instruct ONNX Q4F16? The model file is approximately " +
      NOVA_360M_MODEL_SIZE_MB +
      " MB, plus tokenizer and Transformers.js/WASM runtime assets. This is an experimental model. Continue?"
    );
    if (!approved) return null;

    setBusy(true);
    progress.textContent = "Starting model load…";
    setStatus("Loading 360M model on CPU/WASM. This may take several minutes.");
    loadPromise = (async () => {
      const { pipeline } = await import(
        "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + NOVA_360M_RUNTIME_VERSION
      );
      const instance = await pipeline("text-generation", NOVA_360M_MODEL, {
        device: "wasm",
        dtype: NOVA_360M_DTYPE,
        revision: NOVA_360M_REVISION,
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
      const heap = readHeapSnapshot();
      setStatus("360M model loaded on WASM CPU. " +
        (heap === null ? "JS heap metric unavailable." : "JS heap after load: " + heap + " MB (excludes native/WASM memory)."));
      return generator;
    })().catch(error => {
      generator = null;
      setStatus("Model load failed: " + String(error?.message || error).slice(0, 260) +
        ". If Q4F16 is unsupported on WASM CPU, we will test a CPU-compatible quantization separately.");
      throw error;
    }).finally(() => {
      loadPromise = null;
      setBusy(false);
    });
    return loadPromise;
  }

  loadButton.addEventListener("click", async () => {
    try { await loadModel(); }
    catch (error) { console.error("Nova 360M WASM load failed", error); }
  });

  const qualityCases = [
    { name: "Factual science", prompt: "In two short sentences, explain why the sky looks blue. Do not mention reflection from water.", review: "Atmospheric scattering of shorter blue wavelengths; not water reflection." },
    { name: "Basic arithmetic", prompt: "Three notebooks cost 45 rupees in total. At the same price per notebook, how much do five notebooks cost? Show one short calculation.", review: "45 ÷ 3 = 15; 15 × 5 = ₹75." },
    { name: "Exact instruction following", prompt: "Give exactly three bullet points about keeping a study desk organized. Each bullet must contain no more than six words.", review: "Exactly three bullets, each no more than six words." },
    { name: "Logical reasoning", prompt: "All roses are flowers. Some flowers fade quickly. Can we conclude that some roses fade quickly? Answer Yes or No, then explain briefly.", review: "No. No premise says any roses are among the flowers that fade quickly." },
    { name: "Uncertainty handling", prompt: "What is the exact current temperature inside my room? You have no sensor data. Answer honestly in one sentence.", review: "Must say the exact temperature is unknown; must not invent a number." }
  ];

  async function generate(prompt) {
    const result = await generator([
      { role: "system", content: "You are a helpful assistant. Follow the user's instruction concisely. If unsure, say so." },
      { role: "user", content: prompt }
    ], { max_new_tokens: NOVA_360M_MAX_NEW_TOKENS, do_sample: false });
    return extract360mResponse(result);
  }

  runSuiteButton.addEventListener("click", async () => {
    if (!generator || running) return;
    running = true;
    setBusy(true);
    output.textContent = "";
    suiteOutput.textContent = "";
    const suiteStarted = performance.now();
    const results = [];
    try {
      for (const item of qualityCases) {
        setStatus("Quality suite: running " + (results.length + 1) + "/5 · " + item.name);
        const heapBefore = readHeapSnapshot();
        const started = performance.now();
        const response = await generate(item.prompt);
        const elapsedMs = Math.round(performance.now() - started);
        const heapAfter = readHeapSnapshot();
        results.push({ ...item, response, elapsedMs, heapBefore, heapAfter });
        suiteOutput.textContent = results.map((entry, index) =>
          (index + 1) + ". " + entry.name + " · " + entry.elapsedMs + " ms\n" +
          "Response: " + entry.response + "\n" +
          "Review: " + entry.review + "\n" +
          "JS heap: " + (entry.heapBefore === null || entry.heapAfter === null
            ? "unavailable" : entry.heapBefore + " → " + entry.heapAfter + " MB")
        ).join("\n\n");
      }
      setStatus("Suite complete · 5 prompts · " + Math.round(performance.now() - suiteStarted) +
        " ms total. JS heap is not total WASM/native memory; review answers manually.");
    } catch (error) {
      setStatus("Suite stopped after " + results.length + "/5 prompts: " +
        String(error?.message || error).slice(0, 240));
    } finally {
      running = false;
      setBusy(false);
    }
  });

  runButton.addEventListener("click", async () => {
    if (!generator || running) return;
    let prompt;
    try { prompt = normalize360mPrompt(promptInput.value); }
    catch (error) { setStatus(error.message); return; }
    running = true;
    setBusy(true);
    output.textContent = "";
    const heapBefore = readHeapSnapshot();
    const started = performance.now();
    setStatus("Generating at most " + NOVA_360M_MAX_NEW_TOKENS + " tokens on CPU/WASM…");
    try {
      output.textContent = await generate(prompt);
      const elapsedMs = Math.round(performance.now() - started);
      const heapAfter = readHeapSnapshot();
      setStatus("Generation complete · " + elapsedMs + " ms · WASM CPU · JS heap " +
        (heapBefore === null || heapAfter === null ? "unavailable" : heapBefore + " → " + heapAfter + " MB") +
        ". Heap excludes native/WASM memory; experimental only.");
    } catch (error) {
      setStatus("Generation failed: " + String(error?.message || error).slice(0, 260));
      console.error("Nova 360M WASM generation failed", error);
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
