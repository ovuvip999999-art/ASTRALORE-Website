const { app, BrowserWindow, ipcMain, safeStorage, session: electronSession } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");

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

const sessionPath = () => path.join(app.getPath("userData"), "astra-session.bin");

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
    orbWindow.show();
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
  await restoreSession();
  await createOrbWindow();
});
app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createOrbWindow(); });
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
