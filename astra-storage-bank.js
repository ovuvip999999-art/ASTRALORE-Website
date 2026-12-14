/* ASTRA Storage Bank — explicit, device-local storage adapter.
 * Android uses the user-selected SAF tree. Supported desktop browsers may use
 * File System Access API. This adapter never uploads files or silently overwrites.
 */
(() => {
  "use strict";

  const MAX_FILE_BYTES = 70_000_000;
  const QUOTA_BYTES = 2_000_000_000;
  const MAX_INDEXED_FILES = 1000;
  const CHUNK_BYTES = 128 * 1024;
  let browserDirectory = null;
  let saveQueue = Promise.resolve();
  const connectButton = document.getElementById("astraStorageBankConnect");
  const disconnectButton = document.getElementById("astraStorageBankDisconnect");
  const statusNode = document.getElementById("astraStorageBankStatus");
  const filesNode = document.getElementById("astraStorageBankFiles");
  const quotaNode = document.getElementById("astraStorageBankQuota");
  const refreshButton = document.getElementById("astraStorageBankRefresh");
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
      const selectedDirectory = await window.showDirectoryPicker({ mode: "readwrite", id: "astra-storage-bank" });
      const permission = await selectedDirectory.queryPermission({ mode: "readwrite" });
      if (permission !== "granted") {
        const requested = await selectedDirectory.requestPermission({ mode: "readwrite" });
        if (requested !== "granted") throw new Error("Folder permission was not granted.");
      }
      browserDirectory = await selectedDirectory.getDirectoryHandle("ASTRA Storage Bank", { create: true });
      setStatus("Connected to ASTRA Storage Bank inside “" + selectedDirectory.name + "”.", true);
      await refreshView();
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

  async function listBrowserFiles(directory, prefix, output) {
    for await (const [name, handle] of directory.entries()) {
      const path = prefix ? prefix + "/" + name : name;
      if (handle.kind === "directory") {
        await listBrowserFiles(handle, path, output);
      } else {
        const file = await handle.getFile();
        output.push({ path, name, size: file.size, mimeType: file.type || "application/octet-stream" });
        if (output.length >= MAX_INDEXED_FILES) throw new Error("Storage Bank contains too many files to safely index in one view.");
      }
    }
  }

  async function listFiles() {
    if (native) {
      const state = readNativeState();
      if (!state || !state.available) throw new Error("Connect an ASTRA Storage Bank folder first.");
      const files = JSON.parse(native.listFiles() || "[]");
      if (!Array.isArray(files) || files.length >= MAX_INDEXED_FILES) throw new Error("Storage Bank index is unavailable or reached the safe listing limit. Quota checks are paused.");
      if (files.some(file => !Number.isSafeInteger(Number(file.size)) || Number(file.size) < 0)) throw new Error("Some files have unknown sizes. ASTRA paused uploads to avoid exceeding the quota.");
      return files;
    }
    if (!browserDirectory) throw new Error("Connect an ASTRA Storage Bank folder first.");
    const files = [];
    await listBrowserFiles(browserDirectory, "", files);
    return files;
  }

  function decodeBase64(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function readFile(relativePath) {
    const path = safePath(relativePath);
    if (native) {
      if (!native.beginRead(path)) throw new Error("Could not open this file. It may be missing or unavailable.");
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const encoded = native.readChunk();
          if (encoded === "__ASTRA_EOF__") break;
          if (!encoded || encoded === "__ASTRA_READ_ERROR__") throw new Error("File read failed.");
          const bytes = decodeBase64(encoded);
          total += bytes.byteLength;
          if (total > MAX_FILE_BYTES) throw new Error("This file exceeds ASTRA’s safe recovery limit.");
          chunks.push(bytes);
        }
      } catch (error) {
        try { native.cancelRead(); } catch (_) {}
        throw error;
      }
      return new Blob(chunks, { type: "application/octet-stream" });
    }
    if (!browserDirectory) throw new Error("Connect an ASTRA Storage Bank folder first.");
    const target = await getDirectoryForPath(path, false);
    const handle = await target.directory.getFileHandle(target.name, { create: false });
    const file = await handle.getFile();
    if (file.size > MAX_FILE_BYTES) throw new Error("This file exceeds ASTRA’s safe recovery limit.");
    return file;
  }

  async function refreshView() {
    if (!filesNode) return;
    filesNode.textContent = "Loading local files…";
    try {
      const files = await listFiles();
      const used = files.reduce((sum, file) => sum + Math.max(0, Number(file.size) || 0), 0);
      if (quotaNode) {
        const remaining = Math.max(0, QUOTA_BYTES - used);
        quotaNode.textContent = (used / 1e9).toFixed(2) + " GB used · " + (remaining / 1e9).toFixed(2) + " GB remaining (logical 2 GB target)";
      }
      filesNode.replaceChildren();
      if (!files.length) {
        filesNode.textContent = "No files saved in this Storage Bank folder yet.";
        return;
      }
      files.sort((a, b) => String(a.path).localeCompare(String(b.path)));
      for (const file of files) {
        const row = document.createElement("div");
        row.className = "astra-storage-file-row";
        const label = document.createElement("span");
        label.textContent = file.path + " · " + ((Number(file.size) || 0) / 1_000_000).toFixed(2) + " MB";
        const open = document.createElement("button");
        open.type = "button";
        open.textContent = "RECOVER";
        open.addEventListener("click", async () => {
          open.disabled = true;
          try {
            const blob = await readFile(file.path);
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = file.name || file.path.split("/").pop();
            anchor.hidden = true;
            document.body.appendChild(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
            setStatus("FILE RECOVERY STARTED · " + (file.name || file.path), true);
          } catch (error) {
            setStatus(error.message || "Could not recover this file.", true);
          } finally {
            open.disabled = false;
          }
        });
        row.append(label, open);
        filesNode.appendChild(row);
      }
    } catch (error) {
      filesNode.textContent = error.message || "Could not list Storage Bank files.";
      if (quotaNode) quotaNode.textContent = "Usage unavailable — connect a supported folder.";
    }
  }

  async function saveFileUnlocked(file, relativePath) {
    if (!(file instanceof Blob)) throw new TypeError("saveFile expects a File or Blob.");
    if (file.size > MAX_FILE_BYTES) throw new Error("This file exceeds ASTRA’s 70 MB per-file limit.");
    const path = safePath(relativePath || file.name || "upload.bin");
    const existingFiles = await listFiles();
    const usedBytes = existingFiles.reduce((sum, item) => sum + Math.max(0, Number(item.size) || 0), 0);
    if (existingFiles.some(item => item.path === path)) throw new Error("A file with that name already exists. Rename it before saving.");
    if (existingFiles.length >= MAX_INDEXED_FILES) throw new Error("Storage Bank file index limit reached. Export or organize files before adding more.");
    if (usedBytes + file.size > QUOTA_BYTES) throw new Error("The logical 2 GB ASTRA Storage Bank quota would be exceeded.");
    if (native) {
      const state = readNativeState();
      if (!state || !state.available) throw new Error("Connect an ASTRA Storage Bank folder first.");
      return saveToAndroid(file, path);
    }
    if (!browserDirectory) throw new Error("Connect an ASTRA Storage Bank folder first.");
    return saveToBrowser(file, path);
  }

  function saveFile(file, relativePath) {
    const operation = saveQueue.then(async () => {
      const result = await saveFileUnlocked(file, relativePath);
      await refreshView();
      return result;
    });
    saveQueue = operation.catch(() => {});
    return operation;
  }

  function disconnect() {
    if (native) {
      native.revokeFolderAccess();
    } else {
      browserDirectory = null;
      if (filesNode) filesNode.textContent = "No folder connected.";
      if (quotaNode) quotaNode.textContent = "Connect a folder to inspect local usage.";
      setStatus("Storage Bank disconnected. Browser folder access is session-only.", false);
    }
  }

  if (connectButton) connectButton.addEventListener("click", connect);
  if (refreshButton) refreshButton.addEventListener("click", refreshView);
  if (disconnectButton) disconnectButton.addEventListener("click", disconnect);

  document.addEventListener("astra:storage-bank-access", event => {
    const detail = event.detail || {};
    if (detail.connected) {
      const name = detail.state && detail.state.folderName ? "“" + detail.state.folderName + "”" : "selected folder";
      setStatus("Connected to " + name + ". Files saved here stay on this device.", true);
      refreshView();
    } else {
      setStatus(detail.message || "Storage Bank is not connected.", false);
      if (filesNode) filesNode.textContent = "No folder connected.";
      if (quotaNode) quotaNode.textContent = "Connect a folder to inspect local usage.";
    }
  });

  const initial = readNativeState();
  if (initial && initial.available) {
    setStatus("Connected to “" + (initial.folderName || "selected folder") + "”. Files saved here stay on this device.", true);
    refreshView();
  } else if (!native) {
    setStatus("Choose a folder on this device for local ASTRA files. Nothing is uploaded.", false);
  }

  window.ASTRAStorageBank = Object.freeze({
    connect,
    disconnect,
    getState: () => native ? readNativeState() : { available: !!browserDirectory, platform: "file-system-access" },
    saveFile,
    listFiles,
    readFile,
    refresh: refreshView,
    quotaBytes: QUOTA_BYTES,
    maxFileBytes: MAX_FILE_BYTES
  });
})();
