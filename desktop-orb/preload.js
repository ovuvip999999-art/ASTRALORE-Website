const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("astraDesktop", Object.freeze({
  dragStart: (point) => ipcRenderer.send("astra-orb:drag-start", point),
  dragMove: (point) => ipcRenderer.send("astra-orb:drag-move", point),
  dragEnd: () => ipcRenderer.send("astra-orb:drag-end")
}));
