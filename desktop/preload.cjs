const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("astraDesktop", Object.freeze({
  getVersion: () => ipcRenderer.invoke("astra:version"),
  checkForUpdates: () => ipcRenderer.invoke("astra:check-updates"),
  onUpdateStatus: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("astra:update-status", listener);
    return () => ipcRenderer.removeListener("astra:update-status", listener);
  }
}));
