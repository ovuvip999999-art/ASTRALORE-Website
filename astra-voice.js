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
      <div class="astra-voice-spectrum" role="img" aria-label="Blue audio spectrum responding to voice">
        <div class="astra-spectrum-bars" aria-hidden="true"></div>
        <span class="astra-spectrum-glow" aria-hidden="true"></span>
      </div>
      <div class="astra-voice-stage-brand">ASTRA <span>AI</span></div>
      <p class="astra-voice-stage-status" aria-live="polite">READY</p>
      <div class="astra-voice-presets" role="group" aria-label="Preview ASTRA voice styles">
        <button type="button" data-voice-style="natural" aria-pressed="true">NATURAL</button>
        <button type="button" data-voice-style="warm" aria-pressed="false">WARM</button>
        <button type="button" data-voice-style="cinematic" aria-pressed="false">CINEMATIC</button>
      </div>
      <p class="astra-voice-stage-hint">PREVIEW A STYLE · CLOSE TO END</p>
    </div>`;
  document.body.appendChild(voiceStage);
  const stageStatus = voiceStage.querySelector(".astra-voice-stage-status");
  const stageClose = voiceStage.querySelector(".astra-voice-stage-close");
  const voicePresetButtons = [...voiceStage.querySelectorAll("[data-voice-style]")];
  const spectrumBars = voiceStage.querySelector(".astra-spectrum-bars");
  const spectrumBarCount = 56;
  const spectrumBarNodes = Array.from({length:spectrumBarCount},(_,index)=>{
    const bar=document.createElement("i");
    bar.style.setProperty("--bar-index",String(index));
    spectrumBars.appendChild(bar);
    return bar;
  });
  let spectrumAudioContext=null, spectrumAnalyser=null, spectrumStream=null, spectrumFrame=0;
  const spectrumData=new Uint8Array(128);
  function paintSpectrum(values,energy=0.08){
    const count=spectrumBarNodes.length;
    spectrumBarNodes.forEach((bar,index)=>{
      let value;
      if(values && values.length){
        const sourceIndex=Math.floor(index/(count-1)*(values.length-1));
        value=Math.max(0,Math.min(1,(Number(values[sourceIndex])||0)/255));
      }else{
        const position=index/(count-1);
        const center=Math.abs(position-.5)*2;
        const harmonic=(Math.sin(index*.71+energy*9)+Math.sin(index*.29+energy*17))*.12+.5;
        value=Math.max(.035,(1-center*.78)*harmonic*Math.max(.12,energy*1.8));
      }
      bar.style.setProperty("--bar-level",String(Math.max(.035,Math.min(1,value))));
    });
  }
  function stopSpectrumCapture(){
    if(spectrumFrame) cancelAnimationFrame(spectrumFrame);
    spectrumFrame=0;
    if(spectrumStream){spectrumStream.getTracks().forEach(track=>track.stop());spectrumStream=null;}
    if(spectrumAudioContext){spectrumAudioContext.close().catch(()=>{});spectrumAudioContext=null;}
    spectrumAnalyser=null;
  }
  async function startSpectrumCapture(){
    if(nativeAvailable || !navigator.mediaDevices?.getUserMedia || spectrumStream) return;
    try{
      spectrumStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      const AudioContextClass=window.AudioContext||window.webkitAudioContext;
      if(!AudioContextClass) return;
      spectrumAudioContext=new AudioContextClass();
      await spectrumAudioContext.resume();
      spectrumAnalyser=spectrumAudioContext.createAnalyser();
      spectrumAnalyser.fftSize=256;
      spectrumAnalyser.smoothingTimeConstant=.78;
      spectrumAudioContext.createMediaStreamSource(spectrumStream).connect(spectrumAnalyser);
      const draw=()=>{
        if(!spectrumAnalyser || voiceStage.hidden) return;
        spectrumAnalyser.getByteFrequencyData(spectrumData);
        paintSpectrum(spectrumData);
        spectrumFrame=requestAnimationFrame(draw);
      };
      draw();
    }catch(error){
      // Speech recognition remains usable if a separate spectrum stream is unavailable.
      stopSpectrumCapture();
    }
  }
  paintSpectrum(null,.12);


  const BUNTY_PREF_KEY = "astra-bunty-voice-preferences-v1";
  const buntyPrefs = (() => {
    try { return JSON.parse(localStorage.getItem(BUNTY_PREF_KEY) || "{}"); } catch { return {}; }
  })();
  const RESPONSE_LANGUAGE_KEY = "astra-response-language-v1";
  let responseLanguage = (() => {
    try { return localStorage.getItem(RESPONSE_LANGUAGE_KEY) || "hinglish"; } catch { return "hinglish"; }
  })();
  if (!["hindi", "english", "hinglish"].includes(responseLanguage)) responseLanguage = "hinglish";
  const buntySettings = document.createElement("div");
  buntySettings.className = "astra-bunty-voice-settings";
  buntySettings.innerHTML = "<label>Reply language <select id='astraResponseLanguage'><option value='hindi'>Hindi</option><option value='english'>English</option><option value='hinglish'>Hinglish</option></select></label><label>Hindi voice <select id='astraHindiVoice'><option value=''>Automatic Hindi voice</option></select></label><label>English voice <select id='astraEnglishVoice'><option value=''>Automatic English voice</option></select></label><small>ASTRA will reply and speak in your selected language.</small>";
  voiceStage.querySelector(".astra-voice-stage-content").insertBefore(buntySettings, voiceStage.querySelector(".astra-voice-stage-hint"));
  function refreshBuntyVoiceChoices() {
    if (!window.speechSynthesis) return;
    const voices = window.speechSynthesis.getVoices();
    [["astraHindiVoice", /^hi/i], ["astraEnglishVoice", /^en/i]].forEach(([id, pattern]) => {
      const select = document.getElementById(id);
      const saved = buntyPrefs[id] || "";
      select.replaceChildren(new Option("Automatic", ""));
      voices.filter(v => pattern.test(v.lang || "")).forEach(v => select.add(new Option(v.name + " · " + v.lang, v.name)));
      select.value = [...select.options].some(o => o.value === saved) ? saved : "";
    });
  }
  const responseLanguageSelect = buntySettings.querySelector("#astraResponseLanguage");
  responseLanguageSelect.value = responseLanguage;
  responseLanguageSelect.addEventListener("change", () => {
    responseLanguage = ["hindi", "english", "hinglish"].includes(responseLanguageSelect.value) ? responseLanguageSelect.value : "hinglish";
    try { localStorage.setItem(RESPONSE_LANGUAGE_KEY, responseLanguage); } catch {}
    applyResponseLanguage();
  });
  buntySettings.querySelectorAll("select:not(#astraResponseLanguage)").forEach(select => select.addEventListener("change", () => {
    buntyPrefs[select.id] = select.value;
    try { localStorage.setItem(BUNTY_PREF_KEY, JSON.stringify(buntyPrefs)); } catch {}
  }));
  if (window.speechSynthesis) {
    refreshBuntyVoiceChoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", refreshBuntyVoiceChoices);
  }
  function responseLocale() { return responseLanguage === "english" ? "en-IN" : "hi-IN"; }
  function applyResponseLanguage() {
    if (nativeAvailable && typeof window.AstraNativeVoice.setResponseLanguage === "function") {
      window.AstraNativeVoice.setResponseLanguage(responseLanguage);
    }
    if (recognition) recognition.lang = responseLocale();
  }
  function getBuntyVoice() {
    if (!window.speechSynthesis) return null;
    const hindi = responseLanguage !== "english";
    const id = hindi ? "astraHindiVoice" : "astraEnglishVoice";
    const selected = buntyPrefs[id] || "";
    const voices = window.speechSynthesis.getVoices();
    return voices.find(v => v.name === selected) ||
      voices.find(v => (v.lang || "").toLowerCase() === responseLocale().toLowerCase()) ||
      voices.find(v => hindi ? /^hi/i.test(v.lang || "") : /^en/i.test(v.lang || "")) || null;
  }

  let selectedVoiceStyle = "natural";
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
      sample.lang = "en-IN";
      sample.pitch = selectedVoiceStyle === "warm" ? 0.94 : selectedVoiceStyle === "cinematic" ? 0.90 : 1;
      sample.rate = selectedVoiceStyle === "warm" ? 0.92 : selectedVoiceStyle === "cinematic" ? 0.96 : 0.98;
      window.speechSynthesis.speak(sample);
    }
  }));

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
    stopSpectrumCapture();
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
      recognition.lang = responseLocale();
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
      startSpectrumCapture();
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
    // Give the user an audible greeting in the selected language first.
    const greeting = responseLanguage === "hindi"
      ? "नमस्ते! मैं ASTRA हूँ। आप किस बारे में बात करना चाहेंगे?"
      : responseLanguage === "english"
        ? "Hello! ASTRA is here. What would you like to talk about?"
        : "Hey! Main ASTRA hoon. Aaj kis baare mein baat karein?";
    speak(greeting);
  }

  function speakWithBrowser(spoken, speechPreferences) {
    if (!("speechSynthesis" in window) || typeof window.SpeechSynthesisUtterance !== "function") {
      setStatus("SPOKEN REPLIES ARE NOT AVAILABLE");
      restartListening();
      return;
    }
    const synthesis = window.speechSynthesis;
    // Avoid cancelling an empty speech queue: Chrome can drop the first utterance
    // when cancel() and speak() are called back-to-back during voice startup.
    if (synthesis.speaking || synthesis.pending) synthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spoken.slice(0, 12000));
    let started = false;
    utterance.lang = responseLocale();
    utterance.voice = getBuntyVoice();
    utterance.rate = Math.max(0.8, Math.min(1.2, Number(speechPreferences.speechRate) || 0.97));
    utterance.pitch = Math.max(0.8, Math.min(1.2, Number(speechPreferences.speechPitch) || 0.94));
    utterance.onstart = () => {
      started = true;
      setButton("ASTRA IS SPEAKING", true);
      setStatus("ASTRA IS SPEAKING");
    };
    utterance.onend = () => {
      setStatus("VOICE READY · SPEAK AGAIN");
      restartListening();
    };
    utterance.onerror = () => {
      setStatus("SPEECH PLAYBACK INTERRUPTED · CHECK DEVICE AUDIO");
      restartListening();
    };
    // Update the visible state before playback so it cannot remain stuck on CONNECTING.
    setButton("ASTRA IS SPEAKING", true);
    setStatus("ASTRA IS SPEAKING");
    synthesis.resume?.();
    synthesis.speak(utterance);
    window.setTimeout(() => {
      if (voiceConversation && !started && !synthesis.speaking) {
        setStatus("VOICE OUTPUT DID NOT START · CHECK DEVICE AUDIO");
        restartListening();
      }
    }, 4000);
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
    const speechPreferences = window.ASTRAPersonality?.getSettings?.() || {};
    if (nativeAvailable && typeof window.AstraNativeVoice.speak === "function") {
      try {
        let nativeAudioConfirmed = false;
        const fallbackToBrowser = () => {
          if (nativeAudioConfirmed || !voiceConversation) return;
          nativeAudioConfirmed = true;
          speakWithBrowser(spoken, speechPreferences);
        };
        setButton("ASTRA IS SPEAKING", true);
        setStatus("ASTRA IS CONNECTING");
        if (typeof window.AstraNativeVoice.setSpeechParameters === "function") {
          window.AstraNativeVoice.setSpeechParameters(speechPreferences.speechRate ?? 0.97, speechPreferences.speechPitch ?? 0.94);
        }
        if (typeof window.AstraNativeVoice.setVoiceStyle === "function") {
          window.AstraNativeVoice.setVoiceStyle(selectedVoiceStyle);
        }
        applyResponseLanguage();
        // A UI status such as "ASTRA IS SPEAKING" is not proof that audio
        // reached the device speakers. Suppress fallback only on explicit audio confirmation.
        const confirmNativePlayback = event => {
          if (event.detail?.audioStarted === true) {
            nativeAudioConfirmed = true;
            document.removeEventListener("astra:native-voice-status", confirmNativePlayback);
          }
        };
        document.addEventListener("astra:native-voice-status", confirmNativePlayback);
        const nativeResult = window.AstraNativeVoice.speak(spoken.slice(0, 12000));
        if (nativeResult && typeof nativeResult.then === "function") {
          nativeResult.then(result => {
            if (result === true || result?.audioStarted === true) nativeAudioConfirmed = true;
          }).catch(fallbackToBrowser);
        } else if (nativeResult === true) {
          nativeAudioConfirmed = true;
        }
        // If the bridge only updates the visible status, browser TTS takes over.
        window.setTimeout(fallbackToBrowser, 1800);
        window.setTimeout(() => document.removeEventListener("astra:native-voice-status", confirmNativePlayback), 5000);
        return;
      } catch (error) {
        console.warn("ASTRA native speech failed; using browser speech", error);
      }
    }
    speakWithBrowser(spoken, speechPreferences);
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
    if(voiceStage.hidden) return;
    const frequencies=event.detail?.frequencies || event.detail?.frequencyData || event.detail?.spectrum;
    const level=Math.max(0,Math.min(1,Number(event.detail?.level)||0));
    paintSpectrum(Array.isArray(frequencies)||ArrayBuffer.isView(frequencies)?frequencies:null,Math.max(level,.035));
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

  micButton.addEventListener("click", () => {
    if (voiceConversation && (voiceState === "speaking" || voiceState === "thinking")) {
      document.dispatchEvent(new CustomEvent("astra:interrupt"));
      stopSpeaking();
      if (nativeAvailable) { try { window.AstraNativeVoice.stopListening(); } catch {} }
      listening = false;
      setStatus("INTERRUPTED · LISTENING");
      restartListening();
      return;
    }
    toggleConversation();
  });
  micButton.disabled = !supported;
  applyResponseLanguage();
  setButton(supported ? "CALL ASTRA" : "VOICE NOT AVAILABLE");
  if (!supported) setStatus("VOICE INPUT IS NOT SUPPORTED IN THIS BROWSER");

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopConversation("VOICE CONVERSATION PAUSED");
  });
  window.addEventListener("pagehide", () => stopConversation("VOICE CONVERSATION PAUSED"));

  window.ASTRAVoice = {
    speak,
    getResponseLanguage: () => responseLanguage,
    stopSpeaking,
    isSupported: supported,
    isConversationActive: () => voiceConversation
  };
})();
