/* ASTRA Voice V1 — browser-native speech, explicitly user-controlled. */
(() => {
  const modeButton = document.getElementById("astraVoiceMode");
  const micButton = document.getElementById("astraVoiceMic");
  const status = document.getElementById("astraVoiceStatus");
  if (!modeButton || !micButton) return;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const supported = typeof Recognition === "function";
  let voiceMode = false;
  let recognition = null;
  let listening = false;
  function setStatus(message) { if (status) status.textContent = message; }
  function stopSpeaking() {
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
    if (!voiceMode || !("speechSynthesis" in window) ||
        typeof window.SpeechSynthesisUtterance !== "function") return;
    const fence = String.fromCharCode(96).repeat(3);
    const spoken = String(text || "")
      .split(fence).filter((part, index) => index % 2 === 0).join(" Code block omitted. ")
      .replace(/\[\[ASTRA_IMAGE_JOB:[^\]]+\]\]/g, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[#*_|>]/g, " ")
      .replace(/\s+/g, " ").trim();
    if (!spoken) return;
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