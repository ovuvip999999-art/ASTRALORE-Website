const { app, BrowserWindow, ipcMain, session, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");

const ASTRA_URL = "https://feature-astra-emotion-v2-glo.astralore-aeb.pages.dev/astra.html";
const ASTRA_HOST_SUFFIX = ".astralore-aeb.pages.dev";
const SUPABASE_HOST = "zsmryvlnhjsrneuppsle.supabase.co";

const ORB_SIZE = 168;
const CHAT_WIDTH = 560;
const CHAT_HEIGHT = 760;

let orbWindow = null;
let expanded = false;

function isTrustedAppUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" &&
      (url.hostname.endsWith(ASTRA_HOST_SUFFIX) || url.hostname === SUPABASE_HOST);
  } catch {
    return false;
  }
}

function resizeOrb(nextExpanded) {
  if (!orbWindow || orbWindow.isDestroyed()) return;
  expanded = Boolean(nextExpanded);
  if (expanded) {
    orbWindow.setResizable(true);
    orbWindow.setMinimumSize(460, 560);
    orbWindow.setSize(CHAT_WIDTH, CHAT_HEIGHT, true);
  } else {
    orbWindow.setSize(ORB_SIZE, ORB_SIZE, true);
    orbWindow.setMinimumSize(ORB_SIZE, ORB_SIZE);
    orbWindow.setResizable(false);
  }
}

function injectOrbInterface() {
  if (!orbWindow || orbWindow.isDestroyed()) return;
  const scriptPath = path.join(__dirname, "orb-inject.js");
  const source = fs.readFileSync(scriptPath, "utf8");
  orbWindow.webContents.executeJavaScript(source).catch((error) => {
    console.error("ASTRA Orb UI injection failed:", error);
  });
}

function createOrbWindow() {
  const appSession = session.fromPartition("persist:astra-desktop-orb");

  appSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details?.requestingUrl || webContents?.getURL() || "";
    const isAudioRequest = permission === "media" &&
      (!details?.mediaTypes || details.mediaTypes.includes("audio"));
    callback(isAudioRequest && isTrustedAppUrl(origin));
  });

  appSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    return permission === "media" && isTrustedAppUrl(requestingOrigin);
  });

  orbWindow = new BrowserWindow({
    width: ORB_SIZE,
    height: ORB_SIZE,
    minWidth: ORB_SIZE,
    minHeight: ORB_SIZE,
    resizable: false,
    frame: false,
    transparent: false,
    backgroundColor: "#080914",
    alwaysOnTop: true,
    roundedCorners: true,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: "persist:astra-desktop-orb"
    }
  });

  orbWindow.setAlwaysOnTop(true, "floating");
  orbWindow.setSkipTaskbar(false);
  orbWindow.on("ready-to-show", () => orbWindow.show());

  orbWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });

  orbWindow.webContents.on("will-navigate", (event, url) => {
    if (!isTrustedAppUrl(url)) {
      event.preventDefault();
      if (url.startsWith("https://")) shell.openExternal(url);
    }
  });

  orbWindow.webContents.on("did-finish-load", injectOrbInterface);
  orbWindow.on("closed", () => {
    orbWindow = null;
    expanded = false;
  });

  orbWindow.loadURL(ASTRA_URL);
}

ipcMain.on("astra-orb:expand", () => resizeOrb(true));
ipcMain.on("astra-orb:collapse", () => resizeOrb(false));
ipcMain.on("astra-orb:close", () => orbWindow?.close());

app.whenReady().then(createOrbWindow);

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createOrbWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
