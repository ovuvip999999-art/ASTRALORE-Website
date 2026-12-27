const { app, BrowserWindow, dialog, ipcMain, shell, session } = require("electron");
const { autoUpdater } = require("electron-updater");
const { APP_ORIGIN, isAllowedAppUrl, isSafeExternalUrl } = require("./security-policy.cjs");

const START_URL = process.env.ASTRA_DESKTOP_URL || APP_ORIGIN + "/astra.html";
let mainWindow;
let updatePromptOpen = false;

function publishUpdateStatus(status, detail = "") {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("astra:update-status", { status, detail });
  }
}

function openExternal(value) {
  if (isSafeExternalUrl(value)) void shell.openExternal(value);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 640,
    show: false,
    backgroundColor: "#080914",
    autoHideMenuBar: true,
    webPreferences: {
      preload: require("node:path").join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedAppUrl(url)) {
      event.preventDefault();
      openExternal(url);
    }
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => { mainWindow = null; });
  void mainWindow.loadURL(START_URL);
}

function configurePermissions() {
  const allowedOrigin = new URL(START_URL).origin;
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details?.requestingUrl ? new URL(details.requestingUrl).origin : "";
    callback(permission === "media" && origin === allowedOrigin);
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
    return permission === "media" && requestingOrigin === allowedOrigin;
  });
}

function configureUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => publishUpdateStatus("checking"));
  autoUpdater.on("update-available", info => publishUpdateStatus("available", info.version));
  autoUpdater.on("update-not-available", () => publishUpdateStatus("current"));
  autoUpdater.on("error", error => publishUpdateStatus("error", String(error?.message || "Update check failed").slice(0, 240)));
  autoUpdater.on("download-progress", progress => publishUpdateStatus("downloading", Math.round(progress.percent) + "%"));
  autoUpdater.on("update-downloaded", async info => {
    publishUpdateStatus("downloaded", info.version);
    if (updatePromptOpen) return;
    updatePromptOpen = true;
    try {
      const choice = await dialog.showMessageBox(mainWindow, {
        type: "info",
        title: "ASTRALORE update ready",
        message: "Version " + info.version + " is ready to install.",
        detail: "ASTRALORE will restart to finish updating.",
        buttons: ["Restart and install", "Later"],
        defaultId: 0,
        cancelId: 1
      });
      if (choice.response === 0) autoUpdater.quitAndInstall();
    } finally {
      updatePromptOpen = false;
    }
  });
}

app.whenReady().then(() => {
  configurePermissions();
  ipcMain.handle("astra:version", () => app.getVersion());
  ipcMain.handle("astra:check-updates", async () => {
    if (!app.isPackaged) return { status: "development-build" };
    try {
      const result = await autoUpdater.checkForUpdates();
      return { status: result?.updateInfo ? "checked" : "checking" };
    } catch (error) {
      return { status: "error", detail: String(error?.message || "Update check failed").slice(0, 240) };
    }
  });
  configureUpdater();
  createWindow();
  if (app.isPackaged && process.env.ASTRA_DISABLE_AUTO_UPDATE !== "1") {
    setTimeout(() => autoUpdater.checkForUpdates().catch(() => {}), 8000);
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
