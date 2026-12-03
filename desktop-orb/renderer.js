const orb = document.getElementById("orbButton");
const shell = document.getElementById("shell");
const authView = document.getElementById("authView");
const chatView = document.getElementById("chatView");
const authForm = document.getElementById("authForm");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const authStatus = document.getElementById("authStatus");
const chatForm = document.getElementById("chatForm");
const cancelButton = document.getElementById("cancelResponse");
const sendButton = chatForm.querySelector("button[type=submit]");
const messageInput = document.getElementById("message");
const messages = document.getElementById("messages");
const connectionLabel = document.getElementById("connectionLabel");
const voiceButton = document.getElementById("voiceButton");
const voiceStatus = document.getElementById("voiceStatus");
const voiceToggle = document.getElementById("voiceToggle");
let mediaRecorder = null, voiceStream = null, voiceChunks = [], voiceTimeout = null;
let voiceOutputEnabled = true;
let autoVoiceTurn = false;
let resumeWakeAfterReply = false;
let silenceInterval = null;
let moveMode = false, pressTimer = null, dragging = false, pointerDown = false, startPoint = null;
let suppressNextClick = false, busy = false, clickTimer = null;

function sendPoint(event, channel) { window.astraDesktop?.[channel]({ x: event.screenX, y: event.screenY }); }
function beginDrag(event) {
  if (!pointerDown || dragging) return;
  dragging = true; suppressNextClick = true; orb.classList.add("dragging");
  sendPoint(event, "dragStart");
}
orb.addEventListener("mouseenter", () => window.astraDesktop?.setMousePassthrough(false));
orb.addEventListener("mouseleave", () => {
  if (!pointerDown) window.astraDesktop?.setMousePassthrough(true);
});
orb.addEventListener("pointerdown", event => {
  if (event.button !== 0) return;
  pointerDown = true; window.astraDesktop?.setMousePassthrough(false);
  startPoint = { x: event.screenX, y: event.screenY }; orb.setPointerCapture(event.pointerId);
  if (moveMode) { beginDrag(event); return; }
  pressTimer = setTimeout(() => beginDrag(event), 380);
});
orb.addEventListener("pointermove", event => {
  if (!pointerDown) return;
  if (dragging) { sendPoint(event, "dragMove"); return; }
  if (startPoint && (Math.abs(event.screenX-startPoint.x)>8 || Math.abs(event.screenY-startPoint.y)>8)) { clearTimeout(pressTimer); pressTimer=null; }
});
function endPointer() {
  pointerDown=false; clearTimeout(pressTimer); pressTimer=null;
  if(dragging) window.astraDesktop?.dragEnd();
  dragging=false; startPoint=null; orb.classList.remove("dragging");
  if (!orb.matches(":hover")) window.astraDesktop?.setMousePassthrough(true);
}
orb.addEventListener("pointerup", endPointer);
orb.addEventListener("pointercancel", endPointer);
orb.addEventListener("lostpointercapture", endPointer);
orb.addEventListener("click", () => {
  if (suppressNextClick) { suppressNextClick=false; return; }
  clearTimeout(clickTimer);
  clickTimer = setTimeout(async () => {
    shell.hidden=false; orb.hidden=true; window.astraDesktop?.expand();
    await refreshStatus();
    if (authView.hidden) messageInput.focus(); else emailInput.focus();
  }, 260);
});
orb.addEventListener("dblclick", event => {
  event.preventDefault(); clearTimeout(clickTimer); clickTimer=null;
  moveMode=!moveMode; orb.classList.toggle("move-mode",moveMode);
});
function setVoiceStatus(message, listening = false) {
  voiceStatus.hidden = !message;
  voiceStatus.textContent = message || "";
  voiceButton.disabled = false;
  voiceButton.textContent = listening ? "STOP" : "MIC";
  voiceButton.classList.toggle("recording", listening);
  voiceButton.setAttribute("aria-label", listening ? "Stop recording" : "Start voice input");
}
function stopVoiceCapture() {
  if (voiceTimeout) clearTimeout(voiceTimeout);
  if (silenceInterval) clearInterval(silenceInterval);
  silenceInterval = null;
  voiceTimeout = null;
  if (mediaRecorder && mediaRecorder.state === "recording") {
    voiceButton.disabled = true;
    mediaRecorder.stop();
  }
}
async function startVoiceCapture(autoMode = false) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("Microphone recording is not available on this system.");
  }
  autoVoiceTurn = Boolean(autoMode);
  voiceStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false
  });
  const supported = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]
    .find(type => MediaRecorder.isTypeSupported(type));
  mediaRecorder = supported ? new MediaRecorder(voiceStream, { mimeType: supported }) : new MediaRecorder(voiceStream);
  voiceChunks = [];
  mediaRecorder.addEventListener("dataavailable", event => {
    if (event.data?.size) voiceChunks.push(event.data);
  });
  mediaRecorder.addEventListener("stop", async () => {
    const recorder = mediaRecorder;
    mediaRecorder = null;
    if (silenceInterval) clearInterval(silenceInterval);
    silenceInterval = null;
    if (voiceStream) voiceStream.getTracks().forEach(track => track.stop());
    voiceStream = null;
    voiceButton.disabled = false;
    setVoiceStatus("Transcribing your recording…");
    try {
      const blob = new Blob(voiceChunks, { type: recorder?.mimeType || "audio/webm" });
      voiceChunks = [];
      if (blob.size < 500) throw new Error("The recording was too short. Please try again.");
      if (blob.size > 2 * 1024 * 1024) throw new Error("That recording was too large. Please try a shorter one.");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const result = await window.astraDesktop.transcribe(bytes, blob.type || "audio/webm");
      messageInput.value = result.text;
      if (autoVoiceTurn) {
        autoVoiceTurn = false;
        resumeWakeAfterReply = true;
        setVoiceStatus("I heard you. ASTRA is thinking…");
        chatForm.requestSubmit();
      } else {
        messageInput.focus();
        setVoiceStatus("Transcript ready — review it, then press Send.");
      }
    } catch (error) {
      const wasAuto = autoVoiceTurn;
      autoVoiceTurn = false;
      setVoiceStatus(error.message || "Voice transcription failed. Please try again.");
      if (wasAuto) window.astraDesktop?.resumeWake();
    }
  }, { once: true });
  mediaRecorder.start(250);
  if (autoMode) {
    const audioContext = new AudioContext();
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 512;
    const source = audioContext.createMediaStreamSource(voiceStream);
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let speechDetected = false;
    let lastVoiceAt = Date.now();
    silenceInterval = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (const sample of samples) energy += sample * sample;
      const rms = Math.sqrt(energy / samples.length);
      if (rms > 0.018) { speechDetected = true; lastVoiceAt = Date.now(); }
      if (speechDetected && Date.now() - lastVoiceAt > 1350) stopVoiceCapture();
    }, 140);
    setVoiceStatus("ASTRA IS LISTENING · SPEAK NOW", true);
    voiceTimeout = setTimeout(stopVoiceCapture, 15000);
    mediaRecorder.addEventListener("stop", () => audioContext.close().catch(() => {}), { once: true });
  } else {
    setVoiceStatus("Listening — tap STOP when finished (20 sec max). Audio is sent to Cloudflare for transcription after you stop.", true);
    voiceTimeout = setTimeout(stopVoiceCapture, 20000);
  }
}
function speakReply(text, resumeWake = false) {
  const resume = () => { if (resumeWake) window.astraDesktop?.resumeWake(); };
  if (!voiceOutputEnabled || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") { resume(); return; }
  window.speechSynthesis.cancel();
  const spoken = String(text || "").replaceAll("`", "").replaceAll("*", "").replaceAll("_", "").replaceAll("#", "").replaceAll(">", " ").slice(0, 3500);
  if (!spoken.trim()) { resume(); return; }
  const utterance = new SpeechSynthesisUtterance(spoken);
  utterance.onend = resume;
  utterance.onerror = resume;
  const hasHindi = Array.from(spoken).some(character => {
    const code = character.codePointAt(0);
    return code >= 0x0900 && code <= 0x097F;
  });
  utterance.lang = hasHindi ? "hi-IN" : "en-IN";
  const voices = window.speechSynthesis.getVoices();
  const preferred = voices.find(voice => voice.lang.toLowerCase() === utterance.lang.toLowerCase()) ||
    voices.find(voice => voice.lang.toLowerCase().startsWith(utterance.lang.slice(0, 2))) ||
    voices.find(voice => voice.lang.toLowerCase().startsWith("en"));
  if (preferred) utterance.voice = preferred;
  utterance.rate = 1;
  utterance.pitch = 1;
  window.speechSynthesis.speak(utterance);
}
voiceButton.addEventListener("click", async () => {
  if (busy) return;
  if (mediaRecorder?.state === "recording") {
    stopVoiceCapture();
    return;
  }
  voiceButton.disabled = true;
  try {
    await startVoiceCapture();
  } catch (error) {
    if (voiceStream) voiceStream.getTracks().forEach(track => track.stop());
    voiceStream = null;
    voiceButton.disabled = false;
    setVoiceStatus(error.message || "Microphone access was not available.");
  }
});
voiceToggle.addEventListener("click", () => {
  voiceOutputEnabled = !voiceOutputEnabled;
  voiceToggle.textContent = voiceOutputEnabled ? "VOICE ON" : "VOICE OFF";
  voiceToggle.setAttribute("aria-pressed", String(voiceOutputEnabled));
  if (!voiceOutputEnabled) window.speechSynthesis?.cancel();
});
function addMessage(text, who) {
  const item=document.createElement("div"); item.className="message "+who;
  const label=document.createElement("small"); label.textContent=who==="user"?"YOU":"ASTRA";
  const content=document.createElement("div"); content.textContent=text;
  item.append(label,content); messages.append(item); messages.scrollTop=messages.scrollHeight;
}
function setConnected(connected,email="") {
  authView.hidden=connected; chatView.hidden=!connected;
  document.getElementById("signOut").hidden=!connected;
  connectionLabel.textContent=connected ? "CONNECTED · "+email : "ACCOUNT CONNECTION";
}
async function refreshStatus() {
  try {
    const status=await window.astraDesktop.status();
    setConnected(status.connected,status.email);
    messages.replaceChildren();
    if (status.connected) {
      const restored=await window.astraDesktop.load();
      for (const item of restored.messages || []) addMessage(item.content,item.role==="user"?"user":"bot");
    }
  } catch { setConnected(false); }
}
document.getElementById("collapse").addEventListener("click",()=>{
  if (mediaRecorder?.state === "recording") stopVoiceCapture();
  window.speechSynthesis?.cancel();
  shell.hidden=true; orb.hidden=false; window.astraDesktop?.collapse();
});
document.getElementById("signOut").addEventListener("click",async()=>{
  window.speechSynthesis?.cancel();
  await window.astraDesktop.signOut(); messages.replaceChildren(); setConnected(false); authStatus.textContent="Signed out.";
});
authForm.addEventListener("submit",async event=>{
  event.preventDefault(); authStatus.textContent="Connecting securely…";
  const button=authForm.querySelector("button"); button.disabled=true;
  try {
    const result=await window.astraDesktop.signIn({email:emailInput.value,password:passwordInput.value});
    passwordInput.value=""; setConnected(true,result.email);
    messages.replaceChildren();
    const restored=await window.astraDesktop.load();
    for (const item of restored.messages || []) addMessage(item.content,item.role==="user"?"user":"bot");
    messageInput.focus();
  } catch(error) { authStatus.textContent=error.message||"Sign-in failed."; }
  finally { button.disabled=false; }
});
chatForm.addEventListener("submit",async event=>{
  event.preventDefault(); const text=messageInput.value.trim(); if(!text||busy)return;
  window.speechSynthesis?.cancel();
  busy=true; cancelButton.hidden=false; sendButton.disabled=true; messageInput.value=""; addMessage(text,"user");
  const waiting=document.createElement("div"); waiting.className="message bot"; waiting.textContent="ASTRA is thinking…"; messages.append(waiting);
  const wakeTurn = resumeWakeAfterReply;
  resumeWakeAfterReply = false;
  try { const result=await window.astraDesktop.send(text); waiting.remove(); addMessage(result.reply,"bot"); speakReply(result.reply, wakeTurn); }
  catch(error) { waiting.remove(); addMessage(error.message||"Connection interrupted.","bot"); if (wakeTurn) window.astraDesktop?.resumeWake(); }
  finally { busy=false; cancelButton.hidden=true; cancelButton.disabled=false; cancelButton.textContent="Cancel"; sendButton.disabled=false; if (!wakeTurn) messageInput.focus(); }
});


cancelButton.addEventListener("click", () => {
  if (!busy) return;
  window.speechSynthesis?.cancel();
  cancelButton.disabled = true;
  cancelButton.textContent = "Cancelling…";
  window.astraDesktop?.cancel();
});


window.astraDesktop?.onWakeDetected?.(async () => {
  shell.hidden = false;
  orb.hidden = true;
  await refreshStatus();
  if (!authView.hidden) {
    setVoiceStatus("CONNECT YOUR ASTRA ACCOUNT TO START VOICE CHAT");
    return;
  }
  try { await startVoiceCapture(true); }
  catch (error) {
    autoVoiceTurn = false;
    setVoiceStatus(error.message || "ASTRA COULD NOT START THE MICROPHONE");
    window.astraDesktop?.resumeWake();
  }
});

window.astraDesktop?.onWakeIdle?.(() => {
  shell.hidden = true;
  orb.hidden = false;
});
