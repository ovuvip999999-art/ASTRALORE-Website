/* ASTRA Storage Bank — explicit, device-local storage adapter.
 * Android uses the user-selected SAF tree. Supported desktop browsers may use
 * File System Access API. This adapter never uploads files or silently overwrites.
 */
(() => {
  "use strict";

  const MAX_FILE_BYTES = 70_000_000;
  const CHUNK_BYTES = 128 * 1024;
  let browserDirectory = null;
  const connectButton = document.getElementById("astraStorageBankConnect");
  const disconnectButton = document.getElementById("astraStorageBankDisconnect");
  const statusNode = document.getElementById("astraStorageBankStatus");
  const native = window.AstraNativeStorage || null;

  function setStatus(message, connected) {
    if (statusNode) statusNode.textContent = message;
    if (connectButton) connectButton.textContent = connected ? "STORAGE BANK CONNECTED" : "▣ CONNECT STORAGE BANK";
    if (disconnectButton) disconnectButton.hidden = !connected;
  }

  function readNativeState() {
    if (!native) return null;
    try { return JSON.parse(native.getState()); } catch (_) { return null; }
  }

  function safePath(path) {
    const parts = String(path || "").replace(/\\/g, "/").split("/").filter(Boolean);
    if (!parts.length || parts.some(part =>
      part === "." || part === ".." || part.length > 180 || /[\\:*?"<>|\x00-\x1f]/.test(part)
    )) throw new Error("Invalid file path.");
    const normalized = parts.join("/");
    if (normalized.length > 1024) throw new Error("File path is too long.");
    return normalized;
  }

  function toBase64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  async function connect() {
    if (native) {
      native.requestFolderAccess();
      setStatus("Waiting for Android folder selection…", false);
      return;
    }
    if (typeof window.showDirectoryPicker !== "function") {
      setStatus("Folder access is not supported in this browser. Use the ASTRA Android app or a supported desktop browser.", false);
      return;
    }
    try {
      browserDirectory = await window.showDirectoryPicker({ mode: "readwrite", id: "astra-storage-bank" });
      const permission = await browserDirectory.queryPermission({ mode: "readwrite" });
      if (permission !== "granted") {
        const requested = await browserDirectory.requestPermission({ mode: "readwrite" });
        if (requested !== "granted") throw new Error("Folder permission was not granted.");
      }
      setStatus("Connected to “" + browserDirectory.name + "”. Folder access may need to be selected again after reopening the browser.", true);
    } catch (error) {
      if (error && error.name === "AbortError") setStatus("Folder selection cancelled.", false);
      else setStatus(error.message || "Could not connect the folder.", false);
    }
  }

  async function getDirectoryForPath(path, create) {
    const parts = safePath(path).split("/");
    let directory = browserDirectory;
    for (const part of parts.slice(0, -1)) {
      directory = await directory.getDirectoryHandle(part, { create });
    }
    return { directory, name: parts[parts.length - 1] };
  }

  async function saveToBrowser(file, path) {
    const target = await getDirectoryForPath(path, true);
    try {
      await target.directory.getFileHandle(target.name, { create: false });
      throw new Error("A file with that name already exists. Rename it before saving; ASTRA will not overwrite it.");
    } catch (error) {
      if (error && error.message && error.message.startsWith("A file with that name")) throw error;
      if (error && error.name !== "NotFoundError") throw error;
    }
    const handle = await target.directory.getFileHandle(target.name, { create: true });
    const writable = await handle.createWritable({ keepExistingData: false });
    try {
      for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
        await writable.write(file.slice(offset, Math.min(file.size, offset + CHUNK_BYTES)));
      }
      await writable.close();
    } catch (error) {
      try { await writable.abort(); } catch (_) {}
      try { await target.directory.removeEntry(target.name); } catch (_) {}
      throw error;
    }
    return { name: target.name, size: file.size, local: true };
  }

  async function saveToAndroid(file, path) {
    if (!native || !native.beginWrite(path, file.type || "application/octet-stream")) {
      throw new Error("Could not create the file. Check folder permission and choose a new filename.");
    }
    try {
      for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
        const bytes = new Uint8Array(await file.slice(offset, Math.min(file.size, offset + CHUNK_BYTES)).arrayBuffer());
        if (!native.writeChunk(toBase64(bytes))) throw new Error("The device could not write this file. Partial data was cancelled.");
      }
      if (!native.finishWrite()) throw new Error("The device could not finish saving the file.");
    } catch (error) {
      try { native.cancelWrite(); } catch (_) {}
      throw error;
    }
    return { name: path.split("/").pop(), size: file.size, local: true };
  }

  async function saveFile(file, relativePath) {
    if (!(file instanceof Blob)) throw new TypeError("saveFile expects a File or Blob.");
    if (file.size > MAX_FILE_BYTES) throw new Error("This file exceeds ASTRA’s 70 MB per-file limit.");
    const path = safePath(relativePath || file.name || "upload.bin");
    if (native) {
      const state = readNativeState();
      if (!state || !state.available) throw new Error("Connect an ASTRA Storage Bank folder first.");
      return saveToAndroid(file, path);
    }
    if (!browserDirectory) throw new Error("Connect an ASTRA Storage Bank folder first.");
    return saveToBrowser(file, path);
  }

  function disconnect() {
    if (native) {
      native.revokeFolderAccess();
    } else {
      browserDirectory = null;
      setStatus("Storage Bank disconnected. Browser folder access is session-only.", false);
    }
  }

  if (connectButton) connectButton.addEventListener("click", connect);
  if (disconnectButton) disconnectButton.addEventListener("click", disconnect);

  document.addEventListener("astra:storage-bank-access", event => {
    const detail = event.detail || {};
    if (detail.connected) {
      const name = detail.state && detail.state.folderName ? "“" + detail.state.folderName + "”" : "selected folder";
      setStatus("Connected to " + name + ". Files saved here stay on this device.", true);
    } else {
      setStatus(detail.message || "Storage Bank is not connected.", false);
    }
  });

  const initial = readNativeState();
  if (initial && initial.available) {
    setStatus("Connected to “" + (initial.folderName || "selected folder") + "”. Files saved here stay on this device.", true);
  } else if (!native) {
    setStatus("Choose a folder on this device for local ASTRA files. Nothing is uploaded.", false);
  }

  window.ASTRAStorageBank = Object.freeze({
    connect,
    disconnect,
    getState: () => native ? readNativeState() : { available: !!browserDirectory, platform: "file-system-access" },
    saveFile,
    maxFileBytes: MAX_FILE_BYTES
  });
})();
