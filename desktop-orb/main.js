const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

const ORB_SIZE = 112;
const PANEL_WIDTH = 520;
const PANEL_HEIGHT = 680;

let orbWindow = null;

function resizeOrb(expanded) {
  if (!orbWindow || orbWindow.isDestroyed()) return;
  if (expanded) {
    orbWindow.setResizable(true);
    orbWindow.setMinimumSize(420, 560);
    orbWindow.setSize(PANEL_WIDTH, PANEL_HEIGHT, true);
  } else {
    orbWindow.setSize(ORB_SIZE, ORB_SIZE, true);
    orbWindow.setMinimumSize(ORB_SIZE, ORB_SIZE);
    orbWindow.setResizable(false);
  }
}

function createOrbWindow() {
  orbWindow = new BrowserWindow({
    width: ORB_SIZE,
    height: ORB_SIZE,
    minWidth: ORB_SIZE,
    minHeight: ORB_SIZE,
    resizable: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    roundedCorners: false,
    show: false,
    autoHideMenuBar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  orbWindow.setAlwaysOnTop(true, "floating");
  orbWindow.setSkipTaskbar(true);
  orbWindow.on("ready-to-show", () => orbWindow.show());
  orbWindow.on("closed", () => { orbWindow = null; });
  orbWindow.loadFile(path.join(__dirname, "index.html"));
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
