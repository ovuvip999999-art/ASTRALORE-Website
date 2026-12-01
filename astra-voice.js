/* ASTRA Voice V1 — browser-native speech, explicitly user-controlled. */
(() => {
  const modeButton = document.getElementById("astraVoiceMode");
  const micButton = document.getElementById("astraVoiceMic");
  const status = document.getElementById("astraVoiceStatus");
  const assistantRoleButton = document.getElementById("astraSetDefaultAssistant");
  const assistantCloseButton = document.getElementById("astraAssistantClose");
  if (!modeButton || !micButton) return;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const nativeAvailable = Boolean(window.AstraNativeVoice && typeof window.AstraNativeVoice.isAvailable === "function" && window.AstraNativeVoice.isAvailable());
  const supported = nativeAvailable || typeof Recognition === "function";
  let voiceMode = false;
  let recognition = null;
  let listening = false;
  function setStatus(message) { if (status) status.textContent = message; }
  if (new URLSearchParams(window.location.search).get("assistant") === "1") document.body.classList.add("astra-assistant-mode");
  function stopSpeaking() {
    if (nativeAvailable) { try { window.AstraNativeVoice.stopSpeaking(); } catch {} }
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }
  function setListening(value) {
    listening = value;
    micButton.classList.toggle("is-listening", value);
    micButton.setAttribute("aria-pressed", value ? "true" : "false");
    micButton.textContent = value ? "STOP" : "MIC";
    micButton.title = value ? "Stop listening" : "Tap to speak";
  }
  function setVoiceMode(value) {
    voiceMode = Boolean(value);
    modeButton.setAttribute("aria-pressed", voiceMode ? "true" : "false");
    modeButton.textContent = voiceMode ? "VOICE ON" : "VOICE";
    modeButton.title = voiceMode ? "Turn spoken replies off" : "Turn spoken replies on";
    if (!voiceMode) stopSpeaking();
    setStatus(voiceMode ? "SPOKEN REPLIES ON · MICROPHONE ONLY LISTENS WHEN YOU TAP IT"
      : "VOICE REPLIES OFF · TAP VOICE TO ENABLE");
  }
  function startListening() {
    if (!supported) {
      setStatus("VOICE INPUT IS NOT SUPPORTED IN THIS BROWSER · TRY CHROME ON ANDROID");
      return;
    }
    if (!voiceMode) setVoiceMode(true);
    if (nativeAvailable) {
      if (listening) {
        try { window.AstraNativeVoice.stopListening(); } catch {}
        setListening(false);
        setStatus("MICROPHONE STOPPED");
        return;
      }
      setListening(true);
      setStatus("LISTENING · SPEAK NOW");
      window.AstraNativeVoice.startListening();
      return;
    }
    if (listening) {
      try { recognition && recognition.stop(); } catch {}
      setListening(false);
      setStatus("MICROPHONE STOPPED");
      return;
    }
    stopSpeaking();
    try {
      recognition = new Recognition();
      recognition.lang = "en-IN";
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onstart = () => { setListening(true); setStatus("LISTENING · SPEAK NOW"); };
      recognition.onresult = event => {
        const result = event.results && event.results[0] && event.results[0][0];
        const transcript = result ? result.transcript : "";
        if (typeof transcript === "string" && transcript.trim()) {
          setStatus("VOICE INPUT RECEIVED · ASTRA IS RESPONDING");
          document.dispatchEvent(new CustomEvent("astra:voice-transcript", {
            detail: { transcript: transcript.trim() }
          }));
        }
      };
      recognition.onerror = event => {
        const error = event.error || "unknown error";
        const message = error === "not-allowed"
          ? "MICROPHONE PERMISSION DENIED · ALLOW IT IN YOUR BROWSER SETTINGS"
          : error === "no-speech"
            ? "NO SPEECH DETECTED · TAP THE MIC AND TRY AGAIN"
            : "VOICE INPUT INTERRUPTED · " + String(error).toUpperCase();
        setStatus(message);
      };
      recognition.onend = () => { setListening(false); recognition = null; };
      recognition.start();
    } catch (error) {
      setListening(false);
      setStatus("COULD NOT START MICROPHONE · " + (error.message || "TRY AGAIN"));
    }
  }
  function speak(text) {
    if (!voiceMode || (!nativeAvailable && (!("speechSynthesis" in window) ||
        typeof window.SpeechSynthesisUtterance !== "function"))) return;
    const fence = String.fromCharCode(96).repeat(3);
    const spoken = String(text || "")
      .split(fence).filter((part, index) => index % 2 === 0).join(" Code block omitted. ")
      .replace(/\[\[ASTRA_IMAGE_JOB:[^\]]+\]\]/g, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[#*_|>]/g, " ")
      .replace(/\s+/g, " ").trim();
    if (!spoken) return;
    if (nativeAvailable) {
      window.AstraNativeVoice.speak(spoken.slice(0, 12000));
      setStatus("ASTRA IS SPEAKING");
      return;
    }
    stopSpeaking();
    const utterance = new SpeechSynthesisUtterance(spoken.slice(0, 12000));
    utterance.lang = "en-IN";
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.onstart = () => setStatus("ASTRA IS SPEAKING");
    utterance.onend = () => setStatus("VOICE READY · TAP MIC TO SPEAK AGAIN");
    utterance.onerror = () => setStatus("SPEECH PLAYBACK INTERRUPTED");
    window.speechSynthesis.speak(utterance);
  }
  document.addEventListener("astra:native-voice-activated", () => {
    document.body.classList.add("astra-assistant-mode");
    setVoiceMode(true);
  });
  document.addEventListener("astra:native-voice-transcript", event => {
    const transcript = typeof event.detail?.transcript === "string" ? event.detail.transcript.trim() : "";
    setListening(false);
    if (transcript) document.dispatchEvent(new CustomEvent("astra:voice-transcript", { detail: { transcript } }));
  });
  document.addEventListener("astra:native-voice-status", event => {
    if (typeof event.detail?.message === "string") setStatus(event.detail.message);
    if (event.detail?.message && !/LISTENING/i.test(event.detail.message)) setListening(false);
  });
  if (assistantRoleButton && nativeAvailable) {
    assistantRoleButton.hidden = false;
    assistantRoleButton.textContent = window.AstraNativeVoice.isAssistantRole() ? "ASTRA IS DEFAULT ASSISTANT" : "SET AS DEFAULT ASSISTANT";
    assistantRoleButton.addEventListener("click", () => window.AstraNativeVoice.requestAssistantRole());
    document.addEventListener("astra:assistant-role-result", event => {
      if (typeof event.detail?.message === "string") setStatus(event.detail.message);
      assistantRoleButton.textContent = event.detail?.granted ? "ASTRA IS DEFAULT ASSISTANT" : "SET AS DEFAULT ASSISTANT";
    });
  }
  if (assistantCloseButton && nativeAvailable) assistantCloseButton.addEventListener("click", () => window.AstraNativeVoice.closeAssistant());
  modeButton.addEventListener("click", () => setVoiceMode(!voiceMode));
  micButton.addEventListener("click", startListening);
  micButton.disabled = !supported;
  if (!supported) micButton.title = "Speech recognition is not supported in this browser";
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      try { recognition && recognition.stop(); } catch {}
      setListening(false);
      stopSpeaking();
    }
  });
  window.addEventListener("pagehide", () => {
    try { recognition && recognition.stop(); } catch {}
    stopSpeaking();
  });
  window.ASTRAVoice = { speak, stopSpeaking, isSupported: supported };
  setVoiceMode(false);
})();