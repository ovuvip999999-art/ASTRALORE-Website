import {
  normalize360mPrompt,
  readHeapSnapshot,
  NOVA_360M_MODEL_SIZE_MB,
  NOVA_360M_DEFAULT_NEW_TOKENS,
  NOVA_360M_MAX_NEW_TOKENS
} from "./nova-instruct-360m-wasm-core.mjs";

(() => {
  const byId = id => document.getElementById(id);
  const loadButton = byId("load");
  const runButton = byId("run");
  const runSuiteButton = byId("run-suite");
  const compareSpeedButton = byId("compare-speed");
  const speedResults = byId("speed-results");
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

  let worker = null;
  let pending = null;
  let loaded = false;
  let loading = false;
  let running = false;
  let wasmThreads = null;

  function setStatus(message) { status.textContent = message; }
  function setBusy(busy) {
    loadButton.disabled = busy || loaded || Boolean(issue);
    runButton.disabled = busy || !loaded;
    runSuiteButton.disabled = busy || !loaded;
    compareSpeedButton.disabled = busy || !loaded;
    promptInput.disabled = busy;
  }

  const issue = !device.secureContext
    ? "HTTPS is required. No model was loaded."
    : !device.webAssemblyAvailable
      ? "WebAssembly is unavailable. No model was loaded."
      : !Number.isFinite(device.deviceMemory) || device.deviceMemory < 8
        ? "This 360M CPU experiment requires the browser to report at least 8 GB device memory. No model was loaded."
        : !Number.isFinite(device.hardwareConcurrency) || device.hardwareConcurrency < 4
          ? "At least 4 logical CPU cores are required. No model was loaded."
          : null;

  if (issue) {
    setStatus(issue);
    loadButton.disabled = true;
  } else {
    setStatus("Device checks passed · " + device.deviceMemory +
      " GB reported memory · " + device.hardwareConcurrency +
      " logical CPU cores. Inference will run in a background worker with 2 WASM threads.");
  }

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(new URL("./nova-instruct-360m-wasm-worker.mjs", import.meta.url), { type: "module" });
    worker.onmessage = event => {
      const message = event.data || {};
      if (message.type === "progress") {
        const info = message.info || {};
        const file = info.file || "Model asset";
        const percent = Number.isFinite(info.progress) ? " · " + info.progress.toFixed(1) + "%" : "";
        if (info.status === "done") progress.textContent = file + " · ready";
        else if (info.status === "progress") progress.textContent = file + percent;
        else if (info.status === "initiate") progress.textContent = "Preparing " + file + "…";
        return;
      }
      if (message.type === "status") {
        progress.textContent = message.message || "";
        return;
      }
      if (message.type === "token") {
        output.textContent += message.text || "";
        return;
      }
      if (message.type === "generation-started") {
        setStatus("Generating · " + message.maxNewTokens + " token cap · " + message.wasmThreads + " WASM thread(s) · streaming output…");
        return;
      }
      if (!pending) return;
      if (message.type === "error") {
        const reject = pending.reject;
        pending = null;
        reject(new Error(message.message || "Background worker failed."));
      } else if (message.type === pending.expected) {
        const resolve = pending.resolve;
        pending = null;
        resolve(message);
      }
    };
    worker.onerror = event => {
      if (pending) {
        const reject = pending.reject;
        pending = null;
        reject(new Error(event.message || "Background worker crashed."));
      }
      setStatus("Background worker stopped unexpectedly. Reload the page before trying again.");
    };
    return worker;
  }

  function requestWorker(message, expected) {
    const activeWorker = ensureWorker();
    if (pending) return Promise.reject(new Error("Another worker request is already active."));
    return new Promise((resolve, reject) => {
      pending = { expected, resolve, reject };
      activeWorker.postMessage(message);
    });
  }

  async function loadModel() {
    if (loaded) return true;
    if (loading) return false;
    if (issue) throw new Error(issue);
    const approved = window.confirm(
      "Download and load SmolLM2-360M-Instruct ONNX Q4F16? The model file is approximately " +
      NOVA_360M_MODEL_SIZE_MB +
      " MB, plus tokenizer and runtime assets. It will run in a background worker using at most 2 WASM threads. Continue?"
    );
    if (!approved) return false;

    loading = true;
    setBusy(true);
    progress.textContent = "Starting background worker…";
    setStatus("Loading model in a background worker. The page should remain responsive; loading may take several minutes.");
    try {
      const loadResult = await requestWorker({ type: "load" }, "loaded");
      loaded = true;
      wasmThreads = loadResult.wasmThreads;
      const heap = readHeapSnapshot();
      setStatus("360M model loaded · " + wasmThreads + " WASM thread(s) active" + (loadResult.crossOriginIsolated ? " · cross-origin isolated." : " · isolation unavailable; using one thread.") + " " +
        (heap === null ? "JS heap metric unavailable." : "Page JS heap: " + heap + " MB; excludes worker and WASM memory."));
      return true;
    } catch (error) {
      setStatus("Model load failed: " + String(error?.message || error).slice(0, 300) +
        ". No automatic quantization or provider fallback was attempted.");
      throw error;
    } finally {
      loading = false;
      setBusy(false);
    }
  }

  loadButton.addEventListener("click", async () => {
    try { await loadModel(); }
    catch (error) { console.error("Nova 360M worker load failed", error); }
  });

  const qualityCases = [
    { name: "Factual science", prompt: "In two short sentences, explain why the sky looks blue. Do not mention reflection from water.", review: "Atmospheric scattering of shorter blue wavelengths; not water reflection." },
    { name: "Basic arithmetic", prompt: "Three notebooks cost 45 rupees in total. At the same price per notebook, how much do five notebooks cost? Show one short calculation.", review: "45 ÷ 3 = 15; 15 × 5 = ₹75." },
    { name: "Exact instruction following", prompt: "Give exactly three bullet points about keeping a study desk organized. Each bullet must contain no more than six words.", review: "Exactly three bullets, each no more than six words." },
    { name: "Logical reasoning", prompt: "All roses are flowers. Some flowers fade quickly. Can we conclude that some roses fade quickly? Answer Yes or No, then explain briefly.", review: "No. No premise says any roses are among the flowers that fade quickly." },
    { name: "Uncertainty handling", prompt: "What is the exact current temperature inside my room? You have no sensor data. Answer honestly in one sentence.", review: "Must say the exact temperature is unknown; must not invent a number." }
  ];

  async function generate(prompt, maxNewTokens = NOVA_360M_DEFAULT_NEW_TOKENS) {
    const result = await requestWorker({ type: "generate", prompt, maxNewTokens }, "generated");
    return result.response;
  }

  compareSpeedButton.addEventListener("click", async () => {
    if (!loaded || running) return;
    let prompt;
    try { prompt = normalize360mPrompt(promptInput.value); }
    catch (error) { setStatus(error.message); return; }
    running = true;
    setBusy(true);
    speedResults.textContent = "Running sequential 32-token and 80-token comparisons…";
    const timings = [];
    try {
      for (const limit of [32, 80]) {
        output.textContent = "";
        setStatus("Benchmarking " + limit + "-token cap · " + wasmThreads + " WASM thread(s) · streaming…");
        const started = performance.now();
        await generate(prompt, limit);
        timings.push({ limit, elapsed: Math.round(performance.now() - started) });
      }
      speedResults.textContent = timings.map(item => item.limit + "-token cap: " + (item.elapsed / 1000).toFixed(1) + " s").join(" · ");
      setStatus("32-vs-80 comparison complete · " + wasmThreads + " WASM thread(s). Timings include prompt processing and generation.");
    } catch (error) {
      setStatus("Speed comparison stopped: " + String(error?.message || error).slice(0, 260));
    } finally {
      running = false;
      setBusy(false);
    }
  });

  runSuiteButton.addEventListener("click", async () => {
    if (!loaded || running) return;
    running = true;
    setBusy(true);
    output.textContent = "";
    suiteOutput.textContent = "";
    const suiteStarted = performance.now();
    const results = [];
    try {
      for (const item of qualityCases) {
        setStatus("Quality suite: running " + (results.length + 1) + "/5 · " + item.name + " (background worker)");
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
          "Page JS heap: " + (entry.heapBefore === null || entry.heapAfter === null
            ? "unavailable" : entry.heapBefore + " → " + entry.heapAfter + " MB")
        ).join("\n\n");
      }
      setStatus("Suite complete · 5 prompts · " + Math.round(performance.now() - suiteStarted) +
        " ms total. Page JS heap excludes worker/WASM memory; review answers manually.");
    } catch (error) {
      setStatus("Suite stopped after " + results.length + "/5 prompts: " +
        String(error?.message || error).slice(0, 260));
    } finally {
      running = false;
      setBusy(false);
    }
  });

  runButton.addEventListener("click", async () => {
    if (!loaded || running) return;
    let prompt;
    try { prompt = normalize360mPrompt(promptInput.value); }
    catch (error) { setStatus(error.message); return; }
    running = true;
    setBusy(true);
    output.textContent = "";
    const heapBefore = readHeapSnapshot();
    const started = performance.now();
    setStatus("Generating at most " + NOVA_360M_DEFAULT_NEW_TOKENS + " tokens in background worker (" + wasmThreads + " WASM thread(s))…");
    try {
      const response = await generate(prompt, NOVA_360M_DEFAULT_NEW_TOKENS);
      if (!output.textContent) output.textContent = response;
      const elapsedMs = Math.round(performance.now() - started);
      const heapAfter = readHeapSnapshot();
      setStatus("Generation complete · " + elapsedMs + " ms · " + wasmThreads + " WASM thread(s) · " + NOVA_360M_DEFAULT_NEW_TOKENS + "-token cap · page JS heap " +
        (heapBefore === null || heapAfter === null ? "unavailable" : heapBefore + " → " + heapAfter + " MB") +
        ". Heap excludes worker/native WASM memory.");
    } catch (error) {
      setStatus("Generation failed: " + String(error?.message || error).slice(0, 300));
      console.error("Nova 360M WASM generation failed", error);
    } finally {
      running = false;
      setBusy(false);
    }
  });

  window.addEventListener("pagehide", () => {
    try { worker?.terminate(); } catch {}
    worker = null;
    pending = null;
  }, { once: true });
})();
