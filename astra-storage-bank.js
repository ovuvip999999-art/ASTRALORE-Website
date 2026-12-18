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
  let browserBackupDirectory = null;
  let browserParentDirectory = null;
  const HANDLE_DB = "astra-storage-bank";
  const HANDLE_STORE = "handles";
  const HANDLE_KEY = "parent";

  function openHandleDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(HANDLE_DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(HANDLE_STORE)) request.result.createObjectStore(HANDLE_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open Storage Bank permission store."));
    });
  }

  async function storeParentHandle(handle) {
    const db = await openHandleDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(HANDLE_STORE, "readwrite");
        tx.objectStore(HANDLE_STORE).put(handle, HANDLE_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error("Could not remember the selected folder."));
        tx.onabort = () => reject(tx.error || new Error("Could not remember the selected folder."));
      });
    } finally { db.close(); }
  }

  async function loadParentHandle() {
    const db = await openHandleDb();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(HANDLE_STORE, "readonly").objectStore(HANDLE_STORE).get(HANDLE_KEY);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error("Could not restore the selected folder."));
      });
    } finally { db.close(); }
  }

  async function clearParentHandle() {
    const db = await openHandleDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(HANDLE_STORE, "readwrite");
        tx.objectStore(HANDLE_STORE).delete(HANDLE_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error("Could not clear saved folder access."));
      });
    } finally { db.close(); }
  }

  async function attachBrowserDirectories(parent, create) {
    browserParentDirectory = parent;
    browserDirectory = await parent.getDirectoryHandle("ASTRA Storage Bank", { create });
    browserBackupDirectory = await parent.getDirectoryHandle("ASTRA Storage Bank Backup", { create });
  }

  async function restoreBrowserConnection() {
    if (native || !window.indexedDB || !window.FileSystemDirectoryHandle) return false;
    try {
      const parent = await loadParentHandle();
      if (!parent) return false;
      const permission = await parent.queryPermission({ mode: "readwrite" });
      if (permission !== "granted") {
        setStatus("Storage Bank folder remembered. Browser permission needs approval again.", false);
        return false;
      }
      await attachBrowserDirectories(parent, false);
      setStatus("Storage Bank automatically reconnected. Primary and backup folders are on this device.", true);
      await refreshView();
      return true;
    } catch (error) {
      browserParentDirectory = null;
      browserDirectory = null;
      browserBackupDirectory = null;
      setStatus("Saved folder access could not be restored. Approve access to set up Storage Bank again.", false);
      return false;
    }
  }
  let saveQueue = Promise.resolve();
  const setupDialog = document.getElementById("astraStorageBankSetupDialog");
  const connectButton = document.getElementById("astraStorageBankSetup");
  const disconnectButton = document.getElementById("astraStorageBankDisconnect");
  const statusNode = document.getElementById("astraStorageBankStatus");
  const filesNode = document.getElementById("astraStorageBankFiles");
  const quotaNode = document.getElementById("astraStorageBankQuota");
  const refreshButton = document.getElementById("astraStorageBankRefresh");
  const native = window.AstraNativeStorage || null;

  function setStatus(message, connected) {
    if (statusNode) statusNode.textContent = message;
    if (disconnectButton) disconnectButton.hidden = !connected;
    if (connected && setupDialog && setupDialog.open) setupDialog.close();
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
      let selectedDirectory = await loadParentHandle().catch(() => null);
      if (selectedDirectory) {
        let permission = await selectedDirectory.queryPermission({ mode: "readwrite" });
        if (permission !== "granted") permission = await selectedDirectory.requestPermission({ mode: "readwrite" });
        if (permission !== "granted") selectedDirectory = null;
      }
      if (!selectedDirectory) {
        selectedDirectory = await window.showDirectoryPicker({ mode: "readwrite", id: "astra-storage-bank" });
        const permission = await selectedDirectory.requestPermission({ mode: "readwrite" });
        if (permission !== "granted") throw new Error("Folder permission was not granted.");
      }
      await attachBrowserDirectories(selectedDirectory, true);
      await storeParentHandle(selectedDirectory);
      setStatus("Primary and backup folders connected inside “" + selectedDirectory.name + "”. ASTRA will reuse this folder on the same website when browser permission remains available.", true);
      await refreshView();
    } catch (error) {
      if (error && error.name === "AbortError") setStatus("Folder selection cancelled.", false);
      else setStatus(error.message || "Could not connect the folder.", false);
    }
  }

  async function getDirectoryForPath(path, create, rootDirectory = browserDirectory) {
    const parts = safePath(path).split("/");
    let directory = rootDirectory;
    for (const part of parts.slice(0, -1)) {
      directory = await directory.getDirectoryHandle(part, { create });
    }
    return { directory, name: parts[parts.length - 1] };
  }

  async function saveToBrowser(file, path, backup = false) {
    const rootDirectory = backup ? browserBackupDirectory : browserDirectory;
    if (!rootDirectory) throw new Error(backup ? "Connect the local backup folder first." : "Connect the Storage Bank folder first.");
    const target = await getDirectoryForPath(path, true, rootDirectory);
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

  async function saveToAndroid(file, path, backup = false) {
    if (!native || !native.beginWrite(path, file.type || "application/octet-stream", backup)) {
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
    // Re-read the persisted parent handle before each chat lookup. The dashboard
    // independently restores this handle, so relying only on the in-memory handle
    // captured during page startup can leave Chat indexing an older directory view.
    if (window.indexedDB && window.FileSystemDirectoryHandle) {
      const savedParent = await loadParentHandle();
      if (savedParent) {
        let permission = await savedParent.queryPermission({ mode: "readwrite" });
        if (permission !== "granted") permission = await savedParent.queryPermission({ mode: "read" });
        if (permission === "granted") await attachBrowserDirectories(savedParent, false);
      }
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

  async function readFile(relativePath, backup = false) {
    const path = safePath(relativePath);
    if (native) {
      if (!native.beginRead(path, backup)) throw new Error("Could not open this file. It may be missing or unavailable.");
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
    const rootDirectory = backup ? browserBackupDirectory : browserDirectory;
    if (!rootDirectory) throw new Error(backup ? "Connect the local backup folder first." : "Connect an ASTRA Storage Bank folder first.");
    const target = await getDirectoryForPath(path, false, rootDirectory);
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
        const useInChat = document.createElement("button");
        useInChat.type = "button";
        useInChat.textContent = "USE IN CHAT";
        useInChat.addEventListener("click", async () => {
          useInChat.disabled = true;
          try {
            const blob = await readFile(file.path);
            const fileName = file.name || file.path.split("/").pop();
            const chatFile = new File([blob], fileName, { type: file.mimeType || blob.type || "application/octet-stream" });
            document.dispatchEvent(new CustomEvent("astra:storage-bank-use-file", { detail: { file: chatFile, path: file.path } }));
            setStatus("FILE READY FOR ASTRA · " + fileName, true);
          } catch (error) {
            setStatus(error.message || "Could not load this file into chat.", true);
          } finally {
            useInChat.disabled = false;
          }
        });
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
        row.append(label, useInChat, open);
        filesNode.appendChild(row);
      }
    } catch (error) {
      filesNode.textContent = error.message || "Could not list Storage Bank files.";
      if (quotaNode) quotaNode.textContent = "Usage unavailable — connect a supported folder.";
    }
  }

  async function sha256(blob) {
    if (!window.crypto || !window.crypto.subtle) throw new Error("Secure SHA-256 verification is unavailable in this browser.");
    const digest = await window.crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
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
    let primaryResult;
    const state = native ? readNativeState() : null;
    if (native) {
      if (!state || !state.available) throw new Error("Connect an ASTRA Storage Bank folder first.");
      primaryResult = await saveToAndroid(file, path, false);
    } else {
      if (!browserDirectory) throw new Error("Connect an ASTRA Storage Bank folder first.");
      primaryResult = await saveToBrowser(file, path, false);
    }

    let backupStatus = "pending";
    let backupError = "";
    try {
      const backupAvailable = native ? !!(state && state.backupAvailable) : !!browserBackupDirectory;
      if (!backupAvailable) throw new Error("Backup folder is not connected.");
      const expectedHash = await sha256(file);
      const primaryCopy = await readFile(path, false);
      if (await sha256(primaryCopy) !== expectedHash) throw new Error("Primary copy failed SHA-256 verification.");
      if (native) await saveToAndroid(primaryCopy, path, true);
      else await saveToBrowser(primaryCopy, path, true);
      const backupCopy = await readFile(path, true);
      if (await sha256(backupCopy) !== expectedHash) throw new Error("Backup copy failed SHA-256 verification.");
      backupStatus = "verified";
    } catch (error) {
      backupError = error && error.message ? error.message : "Backup verification failed.";
    }
    return { ...primaryResult, backupStatus, backupError };
  }

  function saveFile(file, relativePath) {
    const operation = saveQueue.then(async () => {
      const result = await saveFileUnlocked(file, relativePath);
      setStatus(result.backupStatus === "verified"
        ? "FILE SAVED · PRIMARY AND SAME-DEVICE BACKUP VERIFIED"
        : "PRIMARY FILE SAVED · BACKUP PENDING: " + (result.backupError || "verification unavailable"), true);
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
      browserBackupDirectory = null;
      browserParentDirectory = null;
      void clearParentHandle().catch(() => {});
      if (filesNode) filesNode.textContent = "No folder connected.";
      if (quotaNode) quotaNode.textContent = "Connect a folder to inspect local usage.";
      setStatus("Storage Bank disconnected. Saved folder reference cleared; your files and folders were not deleted.", false);
    }
  }

  function showSetupDialog() {
    // Keep setup non-modal so first-run guidance never freezes the app.
    if (setupDialog && !setupDialog.open) setupDialog.show();
  }
  if (connectButton) connectButton.addEventListener("click", connect);
  const setupLaterButton = document.getElementById("astraStorageBankSetupLater");
  if (setupLaterButton && setupDialog) setupLaterButton.addEventListener("click", () => setupDialog.close());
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
    if (window.indexedDB && window.FileSystemDirectoryHandle) {
      setStatus("Checking for your previously connected Storage Bank…", false);
      void restoreBrowserConnection().then(restored => {
        if (!restored && !browserParentDirectory) {
          loadParentHandle().then(parent => {
            if (parent && statusNode) setStatus("Storage Bank folder remembered. Approve access again to reconnect.", false);
            else setStatus("ASTRA needs permission to create its local Storage Bank folders. Your files stay on this device.", false);
            showSetupDialog();
          }).catch(() => { setStatus("ASTRA needs permission to create its local Storage Bank folders. Your files stay on this device.", false); showSetupDialog(); });
        }
      });
    } else {
      setStatus("This browser cannot remember local folder access. Use a supported Chromium browser on HTTPS.", false);
    }
  } else {
    setStatus("Allow ASTRA to create its local Storage Bank folders on this device.", false);
    showSetupDialog();
  }

  window.ASTRAStorageBank = Object.freeze({
    connect,
    disconnect,
    getState: () => native ? readNativeState() : { available: !!browserDirectory, backupAvailable: !!browserBackupDirectory, platform: "file-system-access" },
    saveFile,
    listFiles,
    readFile,
    refresh: refreshView,
    quotaBytes: QUOTA_BYTES,
    maxFileBytes: MAX_FILE_BYTES
  });
})();
