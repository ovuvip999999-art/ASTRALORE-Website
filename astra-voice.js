/* ASTRA Voice V2 — user-started, hands-free turn-taking conversation. */
(() => {
  const micButton = document.getElementById("astraVoiceMic");
  const status = document.getElementById("astraVoiceStatus");
  const assistantRoleButton = document.getElementById("astraSetDefaultAssistant");
  const assistantCloseButton = document.getElementById("astraAssistantClose");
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

  function setStatus(message) {
    if (status) status.textContent = message;
    if (voiceConversation && /^VOICE READY|^ASTRA FINISHED SPEAKING/i.test(message)) {
      restartListening();
    }
  }

  function setButton(label, active = false) {
    micButton.classList.toggle("is-listening", active);
    micButton.classList.toggle("is-conversation-active", voiceConversation);
    micButton.setAttribute("aria-pressed", voiceConversation ? "true" : "false");
    micButton.setAttribute("aria-label", voiceConversation
      ? "End voice conversation" : "Start voice conversation");
    micButton.title = voiceConversation
      ? "Voice conversation active · tap to end"
      : "Start voice conversation";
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
      window.AstraNativeVoice.speak(spoken.slice(0, 12000));
      return;
    }
    if (!("speechSynthesis" in window) || typeof window.SpeechSynthesisUtterance !== "function") {
      setStatus("SPOKEN REPLIES ARE NOT AVAILABLE");
      return;
    }
    stopSpeaking();
    const utterance = new SpeechSynthesisUtterance(spoken.slice(0, 12000));
    utterance.lang = "en-IN";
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

  if (assistantRoleButton && nativeAvailable) {
    assistantRoleButton.hidden = false;
    assistantRoleButton.textContent = window.AstraNativeVoice.isAssistantRole()
      ? "ASTRA IS DEFAULT ASSISTANT" : "SET ASTRA AS DEFAULT ASSISTANT";
    assistantRoleButton.addEventListener("click", () => window.AstraNativeVoice.requestAssistantRole());
    document.addEventListener("astra:assistant-role-result", event => {
      if (typeof event.detail?.message === "string") setStatus(event.detail.message);
      assistantRoleButton.textContent = event.detail?.granted
        ? "ASTRA IS DEFAULT ASSISTANT" : "SET ASTRA AS DEFAULT ASSISTANT";
    });
  }

  if (assistantCloseButton && nativeAvailable) {
    assistantCloseButton.addEventListener("click", () => stopConversation("ASTRA CLOSED"));
    assistantCloseButton.addEventListener("click", () => window.AstraNativeVoice.closeAssistant());
  }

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
})();
