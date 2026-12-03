const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("astraDesktop", Object.freeze({
  expand: () => ipcRenderer.send("astra-orb:expand"),
  collapse: () => ipcRenderer.send("astra-orb:collapse"),
  close: () => ipcRenderer.send("astra-orb:close")
}));
