const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

const WINDOW_SIZE = 112;
let orbWindow = null;
let dragOrigin = null;

function createOrbWindow() {
  orbWindow = new BrowserWindow({
    width: WINDOW_SIZE,
    height: WINDOW_SIZE,
    minWidth: WINDOW_SIZE,
    minHeight: WINDOW_SIZE,
    maxWidth: WINDOW_SIZE,
    maxHeight: WINDOW_SIZE,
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

ipcMain.on("astra-orb:drag-start", (_event, point) => {
  if (!orbWindow || !point) return;
  const [x, y] = orbWindow.getPosition();
  dragOrigin = { windowX: x, windowY: y, pointerX: point.x, pointerY: point.y };
});

ipcMain.on("astra-orb:drag-move", (_event, point) => {
  if (!orbWindow || !dragOrigin || !point) return;
  orbWindow.setPosition(
    Math.round(dragOrigin.windowX + point.x - dragOrigin.pointerX),
    Math.round(dragOrigin.windowY + point.y - dragOrigin.pointerY)
  );
});

ipcMain.on("astra-orb:drag-end", () => { dragOrigin = null; });

app.whenReady().then(createOrbWindow);
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createOrbWindow();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
