const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("astraDesktop", Object.freeze({
  dragStart: point => ipcRenderer.send("astra-orb:drag-start", point),
  dragMove: point => ipcRenderer.send("astra-orb:drag-move", point),
  dragEnd: () => ipcRenderer.send("astra-orb:drag-end"),
  setMousePassthrough: ignore => ipcRenderer.send("astra-orb:set-ignore", Boolean(ignore)),
  expand: () => ipcRenderer.send("astra-orb:expand"),
  collapse: () => ipcRenderer.send("astra-orb:collapse"),
  status: () => ipcRenderer.invoke("astra:status"),
  load: () => ipcRenderer.invoke("astra:load"),
  signIn: credentials => ipcRenderer.invoke("astra:signin", credentials),
  signOut: () => ipcRenderer.invoke("astra:signout"),
  send: message => ipcRenderer.invoke("astra:send", message),
  transcribe: (bytes, mimeType) => ipcRenderer.invoke("astra:transcribe", { bytes, mimeType }),
  cancel: () => ipcRenderer.send("astra:cancel"),
  resumeWake: () => ipcRenderer.send("astra-wake:resume"),
  onWakeDetected: callback => ipcRenderer.on("astra-wake:detected", () => callback()),
  onWakeIdle: callback => ipcRenderer.on("astra-wake:idle", () => callback())
}));
