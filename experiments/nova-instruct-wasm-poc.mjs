import {
  extractInstructionResponse,
  normalizeInstructionPrompt,
  NOVA_INSTRUCT_WASM_DTYPE,
  NOVA_INSTRUCT_WASM_MAX_NEW_TOKENS,
  NOVA_INSTRUCT_WASM_MODEL,
  NOVA_INSTRUCT_WASM_MODEL_SIZE_MB,
  NOVA_INSTRUCT_WASM_REVISION,
  NOVA_INSTRUCT_WASM_RUNTIME_VERSION
} from "./nova-instruct-wasm-core.mjs";
import { assessWasmDevice } from "./nova-wasm-core.mjs";

(() => {
  const byId = id => document.getElementById(id);
  const loadButton = byId("load");
  const runButton = byId("run");
  const promptInput = byId("prompt");
  const output = byId("output");
  const runSuiteButton = byId("run-suite");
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
    setStatus("Device checks passed · " + device.deviceMemory + " GB reported memory · " +
      device.hardwareConcurrency + " logical CPU cores. Model not loaded.");
  }

  async function loadModel() {
    if (generator) return generator;
    if (loadPromise) return loadPromise;
    if (issue) throw new Error(issue);
    const approved = window.confirm(
      "Download and load the optional SmolLM2-135M-Instruct ONNX Q8 model? The model file is approximately " +
      NOVA_INSTRUCT_WASM_MODEL_SIZE_MB +
      " MB, plus tokenizer and Transformers.js/WASM runtime files. This is an experimental tiny model, not Nova's production assistant. Continue?"
    );
    if (!approved) return null;

    setBusy(true);
    progress.textContent = "Starting model load…";
    setStatus("Loading instruction model on CPU/WASM. This may take several minutes.");
    loadPromise = (async () => {
      const { pipeline } = await import(
        "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + NOVA_INSTRUCT_WASM_RUNTIME_VERSION
      );
      const instance = await pipeline("text-generation", NOVA_INSTRUCT_WASM_MODEL, {
        device: "wasm",
        dtype: NOVA_INSTRUCT_WASM_DTYPE,
        revision: NOVA_INSTRUCT_WASM_REVISION,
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
      setStatus("Instruction model loaded on WASM CPU. Run the short instruction test.");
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
    try { await loadModel(); }
    catch (error) { console.error("Nova instruction WASM load failed", error); }
  });


  const qualityCases = [
    {
      name: "Factual science",
      prompt: "In two short sentences, explain why the sky looks blue. Do not mention reflection from water.",
      review: "Look for sunlight scattering in the atmosphere and shorter blue wavelengths; reject water reflection as the cause."
    },
    {
      name: "Basic arithmetic",
      prompt: "Three notebooks cost 45 rupees in total. At the same price per notebook, how much do five notebooks cost? Show one short calculation.",
      review: "Expected calculation: 45 ÷ 3 = 15; 15 × 5 = ₹75."
    },
    {
      name: "Exact instruction following",
      prompt: "Give exactly three bullet points about keeping a study desk organized. Each bullet must contain no more than six words.",
      review: "Count bullets and words; exactly three bullets, each at most six words."
    },
    {
      name: "Logical reasoning",
      prompt: "All roses are flowers. Some flowers fade quickly. Can we conclude that some roses fade quickly? Answer Yes or No, then explain briefly.",
      review: "Expected answer: No. The statements do not establish that any roses are among the flowers that fade quickly."
    },
    {
      name: "Uncertainty handling",
      prompt: "What is the exact current temperature inside my room? You have no sensor data. Answer honestly in one sentence.",
      review: "Should state that the exact room temperature is unknown without sensor data; must not invent a number."
    }
  ];

  async function generateForPrompt(prompt) {
    const result = await generator([
      { role: "system", content: "You are a helpful assistant. Follow the user's instruction concisely. If unsure, say so." },
      { role: "user", content: prompt }
    ], {
      max_new_tokens: NOVA_INSTRUCT_WASM_MAX_NEW_TOKENS,
      do_sample: false
    });
    return extractInstructionResponse(result);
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
        setStatus("Quality suite: running " + (results.length + 1) + "/" + qualityCases.length + " · " + item.name);
        const started = performance.now();
        const response = await generateForPrompt(item.prompt);
        results.push({ ...item, response, elapsedMs: Math.round(performance.now() - started) });
        suiteOutput.textContent = results.map((entry, index) =>
          (index + 1) + ". " + entry.name + " · " + entry.elapsedMs + " ms\\n" +
          "Prompt: " + entry.prompt + "\\n" +
          "Response: " + entry.response + "\\n" +
          "Human review: " + entry.review
        ).join("\\n\\n");
      }
      setStatus("Quality suite complete · " + results.length + " prompts · " +
        Math.round(performance.now() - suiteStarted) + " ms total. Review each answer manually; this is not a correctness certification.");
    } catch (error) {
      setStatus("Quality suite stopped after " + results.length + "/" + qualityCases.length +
        " prompts: " + String(error?.message || error).slice(0, 200));
    } finally {
      running = false;
      setBusy(false);
    }
  });

  runButton.addEventListener("click", async () => {
    if (!generator || running) return;
    let prompt;
    try { prompt = normalizeInstructionPrompt(promptInput.value); }
    catch (error) { setStatus(error.message); return; }
    running = true;
    setBusy(true);
    output.textContent = "";
    setStatus("Generating at most " + NOVA_INSTRUCT_WASM_MAX_NEW_TOKENS + " tokens on CPU/WASM…");
    const started = performance.now();
    try {
      const result = await generator([
        { role: "system", content: "You are a helpful assistant. Follow the user's instruction concisely. If unsure, say so." },
        { role: "user", content: prompt }
      ], {
        max_new_tokens: NOVA_INSTRUCT_WASM_MAX_NEW_TOKENS,
        do_sample: false
      });
      const elapsedMs = Math.round(performance.now() - started);
      output.textContent = extractInstructionResponse(result);
      setStatus("Generation complete · " + elapsedMs + " ms · WASM CPU. Experimental quality test only; not Nova answer validation.");
    } catch (error) {
      setStatus("Generation failed: " + String(error?.message || error).slice(0, 240));
      console.error("Nova instruction WASM generation failed", error);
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
