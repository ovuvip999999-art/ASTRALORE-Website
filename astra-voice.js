/* ASTRA Voice V2 — user-started, hands-free turn-taking conversation. */
(() => {
  const micButton = document.getElementById("astraVoiceMic");
  const status = document.getElementById("astraVoiceStatus");
  if (!micButton) return;

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const nativeAvailable = Boolean(window.AstraNativeVoice &&
    typeof window.AstraNativeVoice.isAvailable === "function" &&
    window.AstraNativeVoice.isAvailable());
  const supported = nativeAvailable || typeof Recognition === "function";

  let recognition = null;
  let listening = false;
  let voiceConversation = false;
  let restartPending = false;
  let voiceState = "idle";

  // A dedicated voice stage, inspired by the luminous multi-colour orb
  // in the supplied reference. Built in CSS so it stays crisp on all screens.
  const voiceStage = document.createElement("section");
  voiceStage.className = "astra-voice-stage";
  voiceStage.hidden = true;
  voiceStage.setAttribute("role", "dialog");
  voiceStage.setAttribute("aria-modal", "true");
  voiceStage.setAttribute("aria-label", "ASTRA voice conversation");
  voiceStage.innerHTML = `
    <button class="astra-voice-stage-close" type="button" aria-label="End voice conversation">×</button>
    <div class="astra-voice-stage-content">
      <div class="astra-voice-orb" aria-hidden="true">
        <span class="astra-orb-energy-ring"></span>
        <img class="astra-orb-logo" src="astra-orb-mark.svg" alt="">
        <span class="astra-orb-spark"></span>
      </div>
      <div class="astra-voice-stage-brand">ASTRA <span>AI</span></div>
      <p class="astra-voice-stage-status" aria-live="polite">READY</p>
      <div class="astra-voice-presets" role="group" aria-label="Preview ASTRA voice styles">
        <button type="button" data-voice-style="natural" aria-pressed="true">NATURAL</button>
        <button type="button" data-voice-style="warm" aria-pressed="false">WARM</button>
        <button type="button" data-voice-style="cinematic" aria-pressed="false">CINEMATIC</button>
      </div>
      <div class="astra-voice-picker">
        <label for="astraVoiceChoice">SPOKEN VOICE</label>
        <select id="astraVoiceChoice" aria-label="Choose ASTRA's spoken voice" disabled>
          <option value="">Loading available voices…</option>
        </select>
        <p id="astraVoicePickerHint">Indian English voices are listed first when available.</p>
      </div>
      <p class="astra-voice-stage-hint">PREVIEW A STYLE · CLOSE TO END</p>
    </div>`;
  document.body.appendChild(voiceStage);
  const stageStatus = voiceStage.querySelector(".astra-voice-stage-status");
  const stageClose = voiceStage.querySelector(".astra-voice-stage-close");
  const voicePresetButtons = [...voiceStage.querySelectorAll("[data-voice-style]")];
  const voiceSelect = voiceStage.querySelector("#astraVoiceChoice");
  const voicePickerHint = voiceStage.querySelector("#astraVoicePickerHint");
  let selectedVoiceStyle = "natural";
  let selectedBrowserVoice = null;
  let browserVoiceById = new Map();
  const browserVoiceStorageKey = "astra-voice-browser-selection";
  voicePresetButtons.forEach(button => button.addEventListener("click", () => {
    selectedVoiceStyle = button.dataset.voiceStyle || "natural";
    voicePresetButtons.forEach(item => {
      const selected = item === button;
      item.classList.toggle("is-selected", selected);
      item.setAttribute("aria-pressed", selected ? "true" : "false");
    });
    if (nativeAvailable && typeof window.AstraNativeVoice.previewVoice === "function") {
      window.AstraNativeVoice.previewVoice(selectedVoiceStyle);
    } else if ("speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function") {
      window.speechSynthesis.cancel();
      const sample = new SpeechSynthesisUtterance("Hello. I'm ASTRA. Let's explore something extraordinary together.");
      sample.lang = selectedBrowserVoice?.lang || "en-IN";
      if (selectedBrowserVoice) sample.voice = selectedBrowserVoice;
      sample.pitch = selectedVoiceStyle === "warm" ? 0.94 : selectedVoiceStyle === "cinematic" ? 0.90 : 1;
      sample.rate = selectedVoiceStyle === "warm" ? 0.92 : selectedVoiceStyle === "cinematic" ? 0.96 : 0.98;
      window.speechSynthesis.speak(sample);
    }
  }));

  function renderVoiceOptions(options, selectedId, emptyMessage) {
    if (!voiceSelect) return;
    voiceSelect.replaceChildren();
    if (!Array.isArray(options) || options.length === 0) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = emptyMessage || "No English voices are available";
      voiceSelect.appendChild(option);
      voiceSelect.disabled = true;
      if (voicePickerHint) voicePickerHint.textContent = emptyMessage || "Install an English speech voice in your device settings.";
      return;
    }
    for (const item of options) {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = item.label;
      voiceSelect.appendChild(option);
    }
    const selected = options.find(item => item.id === selectedId) || options[0];
    voiceSelect.value = selected.id;
    voiceSelect.disabled = false;
  }

  function loadNativeVoiceOptions(payload) {
    const options = Array.isArray(payload?.voices) ? payload.voices
      .filter(item => typeof item?.id === "string" && typeof item?.label === "string")
      : [];
    renderVoiceOptions(options, typeof payload?.selected === "string" ? payload.selected : "", "No installed English voices found");
    if (voicePickerHint && options.length) {
      voicePickerHint.textContent = "Installed device voices · Indian English options appear first when available.";
    }
  }

  function refreshBrowserVoiceOptions() {
    if (!("speechSynthesis" in window) || typeof window.speechSynthesis.getVoices !== "function") {
      renderVoiceOptions([], "", "Device voice selection is not supported");
      return;
    }
    const allVoices = window.speechSynthesis.getVoices();
    const englishVoices = allVoices.filter(voice => /^en(?:[-_]|$)/i.test(voice.lang || ""));
    englishVoices.sort((a, b) => {
      const aIndia = /^en[-_]IN$/i.test(a.lang || "") ? 0 : 1;
      const bIndia = /^en[-_]IN$/i.test(b.lang || "") ? 0 : 1;
      if (aIndia !== bIndia) return aIndia - bIndia;
      if (Boolean(a.default) !== Boolean(b.default)) return a.default ? -1 : 1;
      if (Boolean(a.localService) !== Boolean(b.localService)) return a.localService ? -1 : 1;
      return String(a.name).localeCompare(String(b.name));
    });
    browserVoiceById = new Map();
    const options = englishVoices.map((voice, index) => {
      const id = (voice.voiceURI || voice.name || "english-voice") + "::" + index;
      browserVoiceById.set(id, voice);
      return { id, label: (voice.lang || "English") + " · " + voice.name };
    });
    let savedId = "";
    try { savedId = localStorage.getItem(browserVoiceStorageKey) || ""; } catch {}
    let selected = options.find(item => item.id === savedId);
    if (!selected) {
      const india = englishVoices.find(voice => /^en[-_]IN$/i.test(voice.lang || ""));
      const preferred = india || englishVoices.find(voice => voice.default) || englishVoices[0];
      selected = options.find(item => browserVoiceById.get(item.id) === preferred);
    }
    selectedBrowserVoice = selected ? browserVoiceById.get(selected.id) : null;
    renderVoiceOptions(options, selected?.id || "", "No English voices found on this device");
    if (voicePickerHint && options.length) {
      voicePickerHint.textContent = "Browser voices · Indian English options appear first when available. Your choice is saved in this browser.";
    }
  }

  function previewBrowserVoice() {
    if (!("speechSynthesis" in window) || typeof window.SpeechSynthesisUtterance !== "function") return;
    window.speechSynthesis.cancel();
    const sample = new SpeechSynthesisUtterance("Hello. I'm ASTRA. Let's explore something extraordinary together.");
    sample.lang = selectedBrowserVoice?.lang || "en-IN";
    if (selectedBrowserVoice) sample.voice = selectedBrowserVoice;
    sample.pitch = selectedVoiceStyle === "warm" ? 0.94 : selectedVoiceStyle === "cinematic" ? 0.90 : 1;
    sample.rate = selectedVoiceStyle === "warm" ? 0.92 : selectedVoiceStyle === "cinematic" ? 0.96 : 0.98;
    sample.onstart = () => setStatus("PREVIEWING SELECTED VOICE");
    sample.onend = () => {
      if (voiceConversation) setStatus("VOICE READY · SPEAK AGAIN");
    };
    sample.onerror = () => setStatus("VOICE PREVIEW INTERRUPTED");
    window.speechSynthesis.speak(sample);
  }

  if (voiceSelect) {
    voiceSelect.addEventListener("change", () => {
      const voiceId = voiceSelect.value;
      if (!voiceId) return;
      if (nativeAvailable && typeof window.AstraNativeVoice.setVoice === "function") {
        try {
          window.AstraNativeVoice.setVoice(voiceId);
          if (typeof window.AstraNativeVoice.previewVoice === "function") {
            window.AstraNativeVoice.previewVoice(selectedVoiceStyle);
          }
        } catch {
          setStatus("COULD NOT CHANGE DEVICE VOICE");
        }
        return;
      }
      selectedBrowserVoice = browserVoiceById.get(voiceId) || null;
      if (!selectedBrowserVoice) return;
      try { localStorage.setItem(browserVoiceStorageKey, voiceId); } catch {}
      previewBrowserVoice();
    });
  }

  if (nativeAvailable && typeof window.AstraNativeVoice.getVoiceOptions === "function") {
    document.addEventListener("astra:native-voice-options", event => loadNativeVoiceOptions(event.detail));
    try {
      loadNativeVoiceOptions(JSON.parse(window.AstraNativeVoice.getVoiceOptions() || "{}"));
    } catch {
      renderVoiceOptions([], "", "Could not load device voices");
    }
  } else if (!nativeAvailable && "speechSynthesis" in window) {
    refreshBrowserVoiceOptions();
    if (typeof window.speechSynthesis.addEventListener === "function") {
      window.speechSynthesis.addEventListener("voiceschanged", refreshBrowserVoiceOptions);
    } else {
      window.speechSynthesis.onvoiceschanged = refreshBrowserVoiceOptions;
    }
  } else {
    renderVoiceOptions([], "", "Voice selection is not supported on this device");
  }

  function showVoiceStage(state = "listening") {
    voiceStage.hidden = false;
    voiceStage.dataset.state = state;
    document.body.classList.add("astra-voice-stage-open");
  }
  function hideVoiceStage() {
    voiceStage.hidden = true;
    document.body.classList.remove("astra-voice-stage-open");
  }
  stageClose.addEventListener("click", () => stopConversation("VOICE CONVERSATION ENDED"));
  voiceStage.addEventListener("click", event => {
    if (event.target === voiceStage) stopConversation("VOICE CONVERSATION ENDED");
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && voiceConversation) stopConversation("VOICE CONVERSATION ENDED");
  });

  function setStatus(message) {
    if (status) status.textContent = message;
    if (stageStatus) stageStatus.textContent = String(message || "ASTRA").replace(/^LISTENING\s*[·:]?\s*/i, "LISTENING · ").slice(0, 72);
    if (voiceStage && !voiceStage.hidden) {
      const value = String(message || "").toLowerCase();
      voiceStage.dataset.state = /speak|talk|reply/.test(value) ? "speaking"
        : /think|process|connect/.test(value) ? "thinking"
        : /listen|ready|speak now/.test(value) ? "listening" : "idle";
    }
    if (voiceConversation && /^VOICE READY|^ASTRA FINISHED SPEAKING/i.test(message)) {
      restartListening();
    }
  }

  function setButton(label, active = false) {
    const value = String(label || "").toLowerCase();
    voiceState = /speak|talk/.test(value) ? "speaking" : /think|process|connect|interrupt/.test(value) ? "thinking" : /listen|ready/.test(value) ? "listening" : (voiceConversation ? "listening" : "idle");
    micButton.dataset.voiceState = voiceState;
    micButton.classList.toggle("is-listening", voiceState === "listening" && voiceConversation);
    micButton.classList.toggle("is-speaking", voiceState === "speaking");
    micButton.classList.toggle("is-thinking", voiceState === "thinking");
    micButton.classList.toggle("is-conversation-active", voiceConversation);
    micButton.setAttribute("aria-pressed", voiceConversation ? "true" : "false");
    micButton.setAttribute("aria-label", voiceConversation ? "End voice conversation" : "Start voice conversation");
    micButton.title = voiceConversation ? "Voice conversation active · tap to end" : "Start voice conversation";
    const icons = {
      idle: '<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v4m-4 0h8"/>',
      listening: '<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v4m-4 0h8"/><path d="M2 9v4m20-4v4"/>',
      speaking: '<path d="M4 10v4h4l5 4V6l-5 4H4Z"/><path d="M17 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12"/>',
      thinking: '<path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1"/>'
    };
    const svg = micButton.querySelector("svg");
    if (svg) svg.innerHTML = icons[voiceState];
  }

  function stopSpeaking() {
    if (nativeAvailable) {
      try { window.AstraNativeVoice.stopSpeaking(); } catch {}
    }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }

  function stopListening() {
    restartPending = false;
    if (nativeAvailable) {
      try { window.AstraNativeVoice.stopListening(); } catch {}
    } else {
      try { recognition && recognition.stop(); } catch {}
    }
    listening = false;
    setButton("CALL ASTRA");
  }

  function stopConversation(message = "VOICE CONVERSATION PAUSED") {
    voiceConversation = false;
    stopListening();
    stopSpeaking();
    setButton("CALL ASTRA");
    setStatus(message);
    hideVoiceStage();
  }

  function restartListening() {
    if (!voiceConversation || listening || restartPending) return;
    restartPending = true;
    window.setTimeout(() => {
      restartPending = false;
      if (voiceConversation && !listening) beginListening();
    }, 650);
  }

  function beginListening() {
    if (!supported || listening || !voiceConversation) return;
    stopSpeaking();
    if (nativeAvailable) {
      listening = true;
      setButton("IN CALL · LISTENING", true);
      setStatus("LISTENING · SPEAK TO ASTRA");
      try {
        window.AstraNativeVoice.startListening();
      } catch {
        listening = false;
        setStatus("MICROPHONE COULD NOT START");
      }
      return;
    }

    try {
      recognition = new Recognition();
      recognition.lang = "en-IN";
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onstart = () => {
        listening = true;
        setButton("IN CALL · LISTENING", true);
        setStatus("LISTENING · SPEAK TO ASTRA");
      };
      recognition.onresult = event => {
        const result = event.results && event.results[0] && event.results[0][0];
        const transcript = result ? result.transcript : "";
        if (typeof transcript === "string" && transcript.trim()) {
          listening = false;
          setButton("ASTRA IS THINKING", true);
          setStatus("ASTRA IS THINKING");
          document.dispatchEvent(new CustomEvent("astra:voice-transcript", {
            detail: { transcript: transcript.trim() }
          }));
        }
      };
      recognition.onerror = event => {
        listening = false;
        const error = event.error || "unknown";
        setButton("CALL ASTRA", false);
        setStatus(error === "not-allowed"
          ? "MICROPHONE PERMISSION DENIED · ENABLE IT IN APP SETTINGS"
          : error === "no-speech"
            ? "I DIDN'T HEAR THAT · TAP TO TRY AGAIN"
            : "VOICE INPUT INTERRUPTED · " + String(error).toUpperCase());
      };
      recognition.onend = () => {
        listening = false;
        recognition = null;
        if (voiceConversation && !restartPending) setButton("ASTRA IS THINKING", true);
      };
      recognition.start();
    } catch (error) {
      listening = false;
      setButton("CALL ASTRA");
      setStatus("COULD NOT START MICROPHONE · " + (error.message || "TRY AGAIN"));
    }
  }

  function toggleConversation() {
    if (!supported) {
      setStatus("VOICE INPUT IS NOT SUPPORTED ON THIS DEVICE");
      return;
    }
    if (voiceConversation) {
      stopConversation();
      return;
    }
    voiceConversation = true;
    showVoiceStage("speaking");
    setButton("ASTRA IS SPEAKING", true);
    setStatus("ASTRA IS CONNECTING");
    // Give the user an audible greeting first; the native TTS completion event
    // starts the first listening turn automatically.
    speak("Hello! ASTRA is here. What would you like to talk about?");
  }

  function speak(text) {
    if (!voiceConversation) return;
    const fence = String.fromCharCode(96).repeat(3);
    const spoken = String(text || "")
      .split(fence).filter((part, index) => index % 2 === 0).join(" Code block omitted. ")
      .replace(/\[\[ASTRA_IMAGE_JOB:[^\]]+\]\]/g, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[#*_|>]/g, " ")
      .replace(/\s+/g, " ").trim();
    if (!spoken) {
      restartListening();
      return;
    }
    if (nativeAvailable) {
      setButton("ASTRA IS SPEAKING", true);
      setStatus("ASTRA IS SPEAKING");
      if (typeof window.AstraNativeVoice.setVoiceStyle === "function") {
        window.AstraNativeVoice.setVoiceStyle(selectedVoiceStyle);
      }
      window.AstraNativeVoice.speak(spoken.slice(0, 12000));
      return;
    }
    if (!("speechSynthesis" in window) || typeof window.SpeechSynthesisUtterance !== "function") {
      setStatus("SPOKEN REPLIES ARE NOT AVAILABLE");
      return;
    }
    stopSpeaking();
    const utterance = new SpeechSynthesisUtterance(spoken.slice(0, 12000));
    utterance.lang = selectedBrowserVoice?.lang || "en-IN";
    if (selectedBrowserVoice) utterance.voice = selectedBrowserVoice;
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.onstart = () => {
      setButton("ASTRA IS SPEAKING", true);
      setStatus("ASTRA IS SPEAKING");
    };
    utterance.onend = () => {
      setStatus("VOICE READY · SPEAK AGAIN");
      restartListening();
    };
    utterance.onerror = () => setStatus("SPEECH PLAYBACK INTERRUPTED");
    window.speechSynthesis.speak(utterance);
  }

  document.addEventListener("astra:native-voice-activated", () => {
    document.body.classList.add("astra-assistant-mode");
    voiceConversation = true;
    showVoiceStage("listening");
    setButton("IN CALL · LISTENING", true);
  });

  document.addEventListener("astra:native-voice-transcript", event => {
    const transcript = typeof event.detail?.transcript === "string"
      ? event.detail.transcript.trim() : "";
    listening = false;
    if (transcript) {
      setButton("ASTRA IS THINKING", true);
      document.dispatchEvent(new CustomEvent("astra:voice-transcript", { detail: { transcript } }));
    } else if (voiceConversation) {
      restartListening();
    }
  });

  document.addEventListener("astra:native-voice-level", event => {
    const level = Math.max(0, Math.min(1, Number(event.detail?.level) || 0));
    const orb = voiceStage.querySelector(".astra-voice-orb");
    if (orb && !voiceStage.hidden) {
      const energy = Math.max(level, 0.035);
      orb.style.scale = (1 + energy * 0.48).toFixed(3);
      orb.style.filter = "brightness(" + (1 + energy * 1.35).toFixed(2) + ") saturate(" + (1 + energy * 0.8).toFixed(2) + ")";
      orb.style.setProperty("--voice-energy", energy.toFixed(3));
      orb.style.boxShadow = "0 0 " + (24 + energy * 95).toFixed(0) + "px #9b77f8, 0 0 " + (55 + energy * 140).toFixed(0) + "px #4edce9aa, inset 0 0 " + (24 + energy * 55).toFixed(0) + "px #ffffff88";
    }
  });

  document.addEventListener("astra:native-voice-status", event => {
    const message = typeof event.detail?.message === "string" ? event.detail.message : "";
    // Clear listening state before scheduling the next call turn.
    if (/VOICE READY|ASTRA FINISHED SPEAKING/i.test(message)) {
      listening = false;
      setButton("ASTRA IS THINKING", true);
      setStatus(message || "VOICE READY");
      return;
    }
    if (/LISTENING/i.test(message)) {
      listening = true;
      setButton("IN CALL · LISTENING", true);
      setStatus(message);
    } else if (/ASTRA IS SPEAKING/i.test(message)) {
      listening = false;
      setButton("ASTRA IS SPEAKING", true);
      setStatus(message);
    } else if (/NO SPEECH DETECTED|NO SPEECH|INTERRUPTED/i.test(message)) {
      listening = false;
      setButton("CALL ASTRA", false);
      setStatus(message);
      restartListening();
    } else if (/DENIED|COULD NOT|NOT AVAILABLE|ERROR/i.test(message)) {
      listening = false;
      setButton("CALL ASTRA");
      setStatus(message);
    } else {
      setStatus(message);
    }
  });

  micButton.addEventListener("click", toggleConversation);
  micButton.disabled = !supported;
  setButton(supported ? "CALL ASTRA" : "VOICE NOT AVAILABLE");
  if (!supported) setStatus("VOICE INPUT IS NOT SUPPORTED IN THIS BROWSER");

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopConversation("VOICE CONVERSATION PAUSED");
  });
  window.addEventListener("pagehide", () => stopConversation("VOICE CONVERSATION PAUSED"));

  window.ASTRAVoice = {
    speak,
    stopSpeaking,
    isSupported: supported,
    isConversationActive: () => voiceConversation
  };
  // Persistent Windows desktop assistant control. The desktop app handles the
  // custom protocol and stores the setting outside the browser session.
  const desktopToggle = document.getElementById("astraDesktopVoiceToggle");
  const desktopStatus = document.getElementById("astraDesktopVoiceStatus");
  if (desktopToggle) {
    let desktopEnabled = localStorage.getItem("astra-desktop-voice-enabled") === "true";
    const paintDesktopToggle = () => {
      desktopToggle.classList.toggle("is-enabled", desktopEnabled);
      desktopToggle.setAttribute("aria-pressed", String(desktopEnabled));
      desktopToggle.querySelector("span").textContent = desktopEnabled ? "ON" : "OFF";
    };
    paintDesktopToggle();
    desktopToggle.addEventListener("click", () => {
      desktopEnabled = !desktopEnabled;
      localStorage.setItem("astra-desktop-voice-enabled", String(desktopEnabled));
      paintDesktopToggle();
      if (desktopStatus) {
        desktopStatus.textContent = desktopEnabled
          ? "SENDING ENABLE REQUEST TO ASTRA DESKTOP…"
          : "SENDING DISABLE REQUEST TO ASTRA DESKTOP…";
      }
      const enabled = desktopEnabled ? "1" : "0";
      window.location.href = "astra://voice-assistant?enabled=" + enabled;
      window.setTimeout(() => {
        if (desktopStatus) desktopStatus.textContent = desktopEnabled
          ? "REQUEST SENT · ASTRA DESKTOP SHOULD BE RUNNING IN THE BACKGROUND"
          : "REQUEST SENT · ASTRA VOICE ASSISTANT IS BEING DISABLED";
      }, 1200);
    });
  }
})();
