const { app, BrowserWindow, ipcMain, safeStorage, session: electronSession } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const { Tray, Menu, nativeImage } = require("electron");

const WINDOW_SIZE = 112;
const PANEL_WIDTH = 520;
const PANEL_HEIGHT = 720;
const API_URL = "https://astralore-astra-api-preview.astralore.workers.dev";
const SUPABASE_URL = "https://zsmryvlnhjsrneuppsle.supabase.co";
const SUPABASE_KEY = "sb_publishable_m0h-9tkb8Y-lABu34mZJbQ_5MA1wEx8";
const APP_ORIGIN = "https://feature-astra-emotion-v2-glo.astralore-aeb.pages.dev";

let orbWindow = null;
let dragOrigin = null;
let savedOrbPosition = null;
let session = null;
let conversationId = null;
let sequenceNo = 0;
let activeChatController = null;
let tray = null;
let voiceAssistantEnabled = false;
let wakeRecorder = null;
let wakeEngine = null;
let wakeLoopActive = false;
let wakeStatus = "WAKE WORD NOT CONFIGURED";

const settingsPath = () => path.join(app.getPath("userData"), "astra-settings.json");
const sessionPath = () => path.join(app.getPath("userData"), "astra-session.bin");

async function loadAssistantSettings() {
  try {
    const saved = JSON.parse(await fs.readFile(settingsPath(), "utf8"));
    voiceAssistantEnabled = saved.voiceAssistantEnabled === true;
  } catch {
    voiceAssistantEnabled = false;
  }
  app.setLoginItemSettings({
    openAtLogin: voiceAssistantEnabled,
    path: process.execPath,
    args: app.isPackaged ? [] : [app.getAppPath()]
  });
}

async function stopWakeWordService() {
  wakeLoopActive = false;
  const recorder = wakeRecorder;
  const engine = wakeEngine;
  wakeRecorder = null;
  wakeEngine = null;
  try { recorder?.stop(); } catch {}
  try { recorder?.release(); } catch {}
  try { engine?.release(); } catch {}
}

async function startWakeWordService() {
  if (!voiceAssistantEnabled || wakeLoopActive) return;
  await stopWakeWordService();
  const configFile = path.join(app.getPath("userData"), "wake-word.config.json");
  let config;
  try {
    config = JSON.parse(await fs.readFile(configFile, "utf8"));
  } catch {
    wakeStatus = "SETUP REQUIRED · ADD WAKE-WORD CONFIG";
    refreshTrayMenu();
    throw new Error("Wake-word setup is incomplete. Add wake-word.config.json and your Windows .ppn model in ASTRA's user-data folder.");
  }
  const accessKey = String(config.accessKey || "").trim();
  const keywordPath = path.resolve(String(config.keywordPath || ""));
  if (!accessKey || !keywordPath || !(await fs.stat(keywordPath).catch(() => null))) {
    wakeStatus = "SETUP REQUIRED · ACCESS KEY OR MODEL MISSING";
    refreshTrayMenu();
    throw new Error("ASTRA needs a valid Picovoice AccessKey and the Windows wake-word .ppn model.");
  }
  try {
    const { Porcupine } = require("@picovoice/porcupine-node");
    const { PvRecorder } = require("@picovoice/pvrecorder-node");
    const engine = new Porcupine(accessKey, [keywordPath], [0.58]);
    const recorder = new PvRecorder(engine.frameLength, -1);
    wakeEngine = engine;
    wakeRecorder = recorder;
    recorder.start();
    wakeLoopActive = true;
    wakeStatus = "LISTENING LOCALLY · MICROPHONE ACTIVE";
    refreshTrayMenu();
    (async () => {
      while (wakeLoopActive && wakeRecorder === recorder && wakeEngine === engine) {
        const frame = await recorder.read();
        if (!wakeLoopActive || wakeRecorder !== recorder) break;
        if (engine.process(frame) >= 0) {
          await stopWakeWordService();
          wakeStatus = "WAKE WORD DETECTED";
          refreshTrayMenu();
          if (orbWindow && !orbWindow.isDestroyed()) {
            expandWindow();
            orbWindow.webContents.send("astra-wake:detected");
          }
          break;
        }
      }
    })().catch(error => {
      if (wakeLoopActive) {
        wakeStatus = "MICROPHONE ERROR · " + String(error.message || error).slice(0, 90);
        console.error("ASTRA wake-word loop failed:", error);
        stopWakeWordService();
        refreshTrayMenu();
      }
    });
  } catch (error) {
    await stopWakeWordService();
    wakeStatus = "WAKE ENGINE ERROR · " + String(error.message || error).slice(0, 90);
    refreshTrayMenu();
    throw error;
  }
}

async function resumeWakeWordService() {
  if (!voiceAssistantEnabled) return;
  if (orbWindow && !orbWindow.isDestroyed()) {
    orbWindow.webContents.send("astra-wake:idle");
    collapseWindow();
    orbWindow.hide();
  }
  try { await startWakeWordService(); }
  catch (error) {
    wakeStatus = "WAKE LISTENING PAUSED · " + String(error.message || error).slice(0, 70);
    refreshTrayMenu();
    console.error("ASTRA wake-word service is not ready:", error);
    if (orbWindow && !orbWindow.isDestroyed()) orbWindow.show();
  }
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "ASTRA VOICE ASSISTANT", type: "checkbox", checked: voiceAssistantEnabled,
      click: item => setVoiceAssistantEnabled(item.checked) },
    { type: "separator" },
    { label: wakeStatus, enabled: false },
    { type: "separator" },
    { label: "Show ASTRA Orb", click: () => {
      if (!orbWindow || orbWindow.isDestroyed()) return;
      orbWindow.show();
      orbWindow.setIgnoreMouseEvents(false);
    } },
    { type: "separator" },
    { label: "Quit ASTRA", click: () => app.quit() }
  ]));
}

function createTray() {
  if (tray) return;
  const iconPath = path.join(__dirname, "..", "astra-icon.svg");
  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip("ASTRALORE · ASTRA");
  tray.on("click", () => {
    if (!orbWindow || orbWindow.isDestroyed()) return;
    orbWindow.show();
    orbWindow.setIgnoreMouseEvents(false);
  });
  refreshTrayMenu();
}

async function setVoiceAssistantEnabled(enabled) {
  voiceAssistantEnabled = Boolean(enabled);
  await fs.writeFile(settingsPath(), JSON.stringify({ voiceAssistantEnabled }), "utf8");
  app.setLoginItemSettings({
    openAtLogin: voiceAssistantEnabled,
    path: process.execPath,
    args: app.isPackaged ? [] : [app.getAppPath()]
  });
  if (voiceAssistantEnabled) {
    try {
      await startWakeWordService();
      if (orbWindow && !orbWindow.isDestroyed()) orbWindow.hide();
    } catch (error) {
      wakeStatus = "SETUP NEEDED · " + String(error.message || error).slice(0, 72);
      if (orbWindow && !orbWindow.isDestroyed()) orbWindow.show();
      console.warn("ASTRA Voice Assistant enabled but wake-word setup is incomplete:", error.message);
    }
  } else {
    await stopWakeWordService();
    wakeStatus = "WAKE WORD OFF";
    if (orbWindow && !orbWindow.isDestroyed()) {
      orbWindow.show();
      orbWindow.setIgnoreMouseEvents(true, { forward: true });
    }
  }
  refreshTrayMenu();
}

function handleProtocolUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "astra:" || parsed.hostname !== "voice-assistant") return;
    const enabled = parsed.searchParams.get("enabled") === "1";
    setVoiceAssistantEnabled(enabled).catch(error => {
      console.error("Could not update ASTRA Voice Assistant setting:", error);
    });
  } catch (error) {
    console.error("Invalid ASTRA app link:", error);
  }
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine) => {
    const deepLink = commandLine.find(value => value.startsWith("astra://"));
    if (deepLink) handleProtocolUrl(deepLink);
    if (!voiceAssistantEnabled && orbWindow && !orbWindow.isDestroyed()) orbWindow.show();
  });
  app.on("open-url", (event, url) => {
    event.preventDefault();
    handleProtocolUrl(url);
  });
}

async function saveSession(refreshToken) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable. ASTRA will not save this session.");
  const encrypted = safeStorage.encryptString(refreshToken);
  await fs.writeFile(sessionPath(), encrypted, { mode: 0o600 });
}

async function clearSession() {
  session = null;
  conversationId = null;
  sequenceNo = 0;
  await fs.rm(sessionPath(), { force: true });
}

async function supabase(pathname, options = {}, token = session?.access_token) {
  const headers = {
    apikey: SUPABASE_KEY,
    "Content-Type": "application/json",
    ...(token ? { Authorization: "Bearer " + token } : {}),
    ...(options.headers || {})
  };
  const response = await fetch(SUPABASE_URL + pathname, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.msg || data.message || data.error_description || data.error || "Account request failed (" + response.status + ").");
  return data;
}

async function refreshSession(refreshToken) {
  const data = await supabase("/auth/v1/token?grant_type=refresh_token", {
    method: "POST",
    body: JSON.stringify({ refresh_token: refreshToken })
  }, null);
  if (!data.access_token || !data.refresh_token) throw new Error("ASTRA could not refresh the saved account session.");
  session = data;
  await saveSession(data.refresh_token);
  return { email: data.user?.email || "" };
}

async function restoreSession() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return null;
    const encrypted = await fs.readFile(sessionPath());
    const refreshToken = safeStorage.decryptString(encrypted);
    return await refreshSession(refreshToken);
  } catch {
    session = null;
    return null;
  }
}

async function requireSession() {
  if (!session?.access_token) throw new Error("Connect your ASTRA account first.");
  if (session.expires_at && Date.now() >= session.expires_at * 1000 - 60000) {
    await refreshSession(session.refresh_token);
  }
  await supabase("/auth/v1/user", { method: "GET" });
}

async function ensureConversation(firstMessage) {
  if (conversationId) return;
  const user = await supabase("/auth/v1/user", { method: "GET" });
  const rows = await supabase("/rest/v1/astra_conversations", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ user_id: user.id, title: String(firstMessage || "Desktop conversation").replace(/\s+/g, " ").slice(0, 64) })
  });
  if (!Array.isArray(rows) || !rows[0]?.id) throw new Error("ASTRA could not create a cloud conversation.");
  conversationId = rows[0].id;
  sequenceNo = 0;
}

async function saveMessage(role, content) {
  const user = await supabase("/auth/v1/user", { method: "GET" });
  const row = {
    conversation_id: conversationId,
    user_id: user.id,
    role,
    content: String(content || "").slice(0, 30000),
    sequence_no: sequenceNo++
  };
  await supabase("/rest/v1/astra_messages?on_conflict=conversation_id,sequence_no", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify([row])
  });
}

async function saveMemories(items) {
  if (!Array.isArray(items)) return;
  const user = await supabase("/auth/v1/user", { method: "GET" });
  const clean = [...new Set(items.slice(0, 3).map(v => String(v || "").trim().replace(/\s+/g, " ").replace(/[<>]/g, "").slice(0, 240)).filter(Boolean))];
  for (const text of clean) {
    const existing = await supabase("/rest/v1/astra_user_memories?select=id&user_id=eq." + encodeURIComponent(user.id) + "&text=eq." + encodeURIComponent(text) + "&limit=1", { method: "GET" });
    if (!existing.length) {
      await supabase("/rest/v1/astra_user_memories", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ user_id: user.id, text })
      });
    }
  }
}

async function createOrbWindow() {
  orbWindow = new BrowserWindow({
    width: WINDOW_SIZE, height: WINDOW_SIZE,
    minWidth: WINDOW_SIZE, minHeight: WINDOW_SIZE,
    resizable: false, frame: false, transparent: true,
    backgroundColor: "#00000000", alwaysOnTop: true,
    roundedCorners: false, show: false, autoHideMenuBar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  const isOrbContents = webContents => !!orbWindow && !orbWindow.isDestroyed() && webContents === orbWindow.webContents;
  electronSession.defaultSession.setPermissionCheckHandler((webContents, permission) =>
    permission === "media" && isOrbContents(webContents)
  );
  electronSession.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const mediaTypes = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
    const audioOnly = mediaTypes.includes("audio") && !mediaTypes.includes("video");
    callback(permission === "media" && audioOnly && isOrbContents(webContents));
  });
  orbWindow.setAlwaysOnTop(true, "floating");
  orbWindow.setSkipTaskbar(true);
  orbWindow.on("ready-to-show", () => {
    orbWindow.setIgnoreMouseEvents(true, { forward: true });
    if (!voiceAssistantEnabled) orbWindow.show();
  });
  orbWindow.on("closed", () => { orbWindow = null; });
  await orbWindow.loadFile(path.join(__dirname, "index.html"));
}

function expandWindow() {
  if (!orbWindow || orbWindow.isDestroyed()) return;
  orbWindow.setIgnoreMouseEvents(false);
  if (!savedOrbPosition) {
    const [x, y] = orbWindow.getPosition();
    savedOrbPosition = { x, y };
  }
  const { x, y } = savedOrbPosition;
  const { workArea } = require("electron").screen.getDisplayMatching({ x, y, width: WINDOW_SIZE, height: WINDOW_SIZE });
  const panelX = Math.max(workArea.x, Math.min(x - PANEL_WIDTH + WINDOW_SIZE, workArea.x + workArea.width - PANEL_WIDTH));
  const panelY = Math.max(workArea.y, Math.min(y - PANEL_HEIGHT + WINDOW_SIZE, workArea.y + workArea.height - PANEL_HEIGHT));
  orbWindow.setResizable(true);
  orbWindow.setMinimumSize(460, 600);
  orbWindow.setSize(PANEL_WIDTH, PANEL_HEIGHT, true);
  orbWindow.setPosition(panelX, panelY);
  orbWindow.setAlwaysOnTop(true, "floating");
  orbWindow.show();
}
function collapseWindow() {
  if (!orbWindow || orbWindow.isDestroyed()) return;
  const restore = savedOrbPosition;
  orbWindow.setSize(WINDOW_SIZE, WINDOW_SIZE, true);
  orbWindow.setMinimumSize(WINDOW_SIZE, WINDOW_SIZE);
  orbWindow.setResizable(false);
  if (restore) orbWindow.setPosition(restore.x, restore.y);
  savedOrbPosition = null;
  orbWindow.setAlwaysOnTop(true, "floating");
  orbWindow.show();
  orbWindow.setIgnoreMouseEvents(true, { forward: true });
}

ipcMain.on("astra-orb:drag-start", (_event, point) => {
  if (!orbWindow || !point) return;
  const [x, y] = orbWindow.getPosition();
  dragOrigin = { windowX: x, windowY: y, pointerX: point.x, pointerY: point.y };
});
ipcMain.on("astra-orb:drag-move", (_event, point) => {
  if (!orbWindow || !dragOrigin || !point) return;
  orbWindow.setPosition(Math.round(dragOrigin.windowX + point.x - dragOrigin.pointerX), Math.round(dragOrigin.windowY + point.y - dragOrigin.pointerY));
});
ipcMain.on("astra-orb:drag-end", () => { dragOrigin = null; });
ipcMain.on("astra-orb:set-ignore", (event, ignore) => {
  if (!orbWindow || orbWindow.isDestroyed() || event.sender !== orbWindow.webContents) return;
  const [width, height] = orbWindow.getSize();
  if (ignore && (width > WINDOW_SIZE || height > WINDOW_SIZE)) return;
  orbWindow.setIgnoreMouseEvents(Boolean(ignore), ignore ? { forward: true } : undefined);
});
ipcMain.on("astra-orb:expand", expandWindow);
ipcMain.on("astra-orb:collapse", collapseWindow);
ipcMain.on("astra:cancel", () => { activeChatController?.abort(); });
ipcMain.on("astra-wake:resume", () => { resumeWakeWordService(); });

ipcMain.handle("astra:status", async () => ({ connected: !!session?.access_token, email: session?.user?.email || "" }));
ipcMain.handle("astra:load", async () => {
  await requireSession();
  const user = await supabase("/auth/v1/user", { method: "GET" });
  const conversations = await supabase("/rest/v1/astra_conversations?select=id,title&user_id=eq." +
    encodeURIComponent(user.id) + "&order=updated_at.desc&limit=1", { method: "GET" });
  if (!Array.isArray(conversations) || !conversations[0]?.id) {
    conversationId = null; sequenceNo = 0; return { messages: [] };
  }
  conversationId = conversations[0].id;
  const rows = await supabase("/rest/v1/astra_messages?select=role,content,sequence_no&conversation_id=eq." +
    encodeURIComponent(conversationId) + "&user_id=eq." + encodeURIComponent(user.id) +
    "&order=sequence_no.asc&limit=100", { method: "GET" });
  sequenceNo = rows.length ? Math.max(...rows.map(row => Number(row.sequence_no) || 0)) + 1 : 0;
  return { messages: rows.filter(row => ["user", "assistant"].includes(row.role)).map(row => ({ role: row.role, content: row.content })) };
});
ipcMain.handle("astra:signin", async (_event, credentials) => {
  const email = String(credentials?.email || "").trim();
  const password = String(credentials?.password || "");
  if (!email || !password) throw new Error("Enter your email and password.");
  const data = await supabase("/auth/v1/token?grant_type=password", {
    method: "POST", body: JSON.stringify({ email, password })
  }, null);
  if (!data.access_token || !data.refresh_token || !data.user) throw new Error("Sign-in did not return a valid ASTRA session.");
  session = data;
  await saveSession(data.refresh_token);
  conversationId = null;
  sequenceNo = 0;
  return { connected: true, email: data.user.email || "" };
});
ipcMain.handle("astra:signout", async () => { await clearSession(); return { connected: false }; });
ipcMain.handle("astra:transcribe", async (_event, payload) => {
  const supplied = payload?.bytes;
  if (!(supplied instanceof ArrayBuffer) && !ArrayBuffer.isView(supplied)) {
    throw new Error("ASTRA did not receive a valid audio recording.");
  }
  const bytes = supplied instanceof ArrayBuffer
    ? Buffer.from(supplied)
    : Buffer.from(supplied.buffer, supplied.byteOffset, supplied.byteLength);
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) {
    throw new Error("Voice recordings must be under 2 MB. Please try a shorter recording.");
  }
  const mimeType = String(payload?.mimeType || "audio/webm").split(";")[0].toLowerCase();
  if (!/^audio\/(webm|ogg|wav|mp4|mpeg|x-m4a)$/.test(mimeType)) {
    throw new Error("This microphone audio format is not supported.");
  }
  await requireSession();
  const sendRequest = () => fetch(API_URL + "/voice/transcribe", {
    method: "POST",
    headers: {
      "Content-Type": mimeType,
      Authorization: "Bearer " + session.access_token,
      Origin: APP_ORIGIN
    },
    body: bytes
  });
  let response = await sendRequest();
  if (response.status === 401 && session?.refresh_token) {
    await refreshSession(session.refresh_token);
    response = await sendRequest();
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "ASTRA could not transcribe this recording.");
  if (typeof data.text !== "string" || !data.text.trim()) {
    throw new Error("I couldn't make out any speech. Please try again.");
  }
  return { text: data.text.trim().slice(0, 800) };
});

ipcMain.handle("astra:send", async (_event, message) => {
  const clean = String(message || "").trim().slice(0, 800);
  if (!clean) throw new Error("Type a message first.");
  if (activeChatController) throw new Error("A response is already running.");
  activeChatController = new AbortController();
  const controller = activeChatController;
  try {
    await requireSession();
    await ensureConversation(clean);
    await saveMessage("user", clean);
    const requestBody = JSON.stringify({ message: clean, conversationId, history: [] });
    const sendRequest = () => fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token, Origin: APP_ORIGIN },
      body: requestBody,
      signal: controller.signal
    });
    let response = await sendRequest();
    if (response.status === 401 && session?.refresh_token && !controller.signal.aborted) {
      await refreshSession(session.refresh_token);
      response = await sendRequest();
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "ASTRA could not respond (" + response.status + ").");
    if (typeof data.reply !== "string" || !data.reply.trim()) throw new Error("ASTRA returned an empty response.");
    await saveMessage("assistant", data.reply);
    await saveMemories(data.memoryUpdates);
    return { reply: data.reply };
  } finally {
    if (activeChatController === controller) activeChatController = null;
  }
});

app.whenReady().then(async () => {
  if (process.platform === "win32" || process.platform === "linux") {
    if (app.isPackaged) app.setAsDefaultProtocolClient("astra");
    else app.setAsDefaultProtocolClient("astra", process.execPath, [app.getAppPath()]);
  }
  await loadAssistantSettings();
  console.log("ASTRA user data folder:", app.getPath("userData"));
  createTray();
  await restoreSession();
  await createOrbWindow();
  if (voiceAssistantEnabled) {
    try { await startWakeWordService(); if (orbWindow && !orbWindow.isDestroyed()) orbWindow.hide(); }
    catch (error) { console.warn("ASTRA wake-word setup is incomplete:", error.message); if (orbWindow && !orbWindow.isDestroyed()) orbWindow.show(); }
  }
  const initialDeepLink = process.argv.find(value => value.startsWith("astra://"));
  if (initialDeepLink) handleProtocolUrl(initialDeepLink);
});
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createOrbWindow(); });
app.on("before-quit", () => { stopWakeWordService(); });
app.on("window-all-closed", () => { if (process.platform !== "darwin" && !voiceAssistantEnabled) app.quit(); });
