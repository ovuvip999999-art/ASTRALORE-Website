/* ASTRA Storage Bank dashboard: reuse the same-origin folder handle authorized in ASTRA Chat.
   This page never opens a folder picker, never accesses ASTRA account storage, and never uploads files. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const quota = 2_000_000_000;
  const refresh = $("local-bank-refresh");
  const status = $("local-bank-status"), list = $("local-bank-files");
  const usedNode = $("local-bank-used"), remainingNode = $("local-bank-remaining");
  const meter = $("local-bank-meter-fill"), percentNode = $("local-bank-percent");
  if (!refresh || !list) return;
  const DB = "astra-storage-bank", STORE = "handles", KEY = "parent";
  let bank = null;
  const fmt = n => n < 1e6 ? (n / 1e3).toFixed(1) + " KB" : n < 1e9 ? (n / 1e6).toFixed(2) + " MB" : (n / 1e9).toFixed(2) + " GB";

  function loadParentHandle() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
      };
      request.onerror = () => reject(request.error || new Error("Could not open the saved Storage Bank connection."));
      request.onsuccess = () => {
        const db = request.result;
        const get = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
        get.onsuccess = () => { const value = get.result || null; db.close(); resolve(value); };
        get.onerror = () => { const error = get.error; db.close(); reject(error || new Error("Could not read the saved folder handle.")); };
      };
    });
  }

  async function walk(dir, prefix, out) {
    for await (const [name, handle] of dir.entries()) {
      const path = prefix ? prefix + "/" + name : name;
      if (handle.kind === "directory") await walk(handle, path, out);
      else if (handle.kind === "file") {
        const file = await handle.getFile();
        out.push({ name, path, size: file.size });
      }
      if (out.length > 1000) throw new Error("More than 1,000 files found; listing paused for safety.");
    }
  }

  async function render() {
    if (!bank) return;
    list.textContent = "Reading files from your device…";
    try {
      const rows = [];
      await walk(bank, "", rows);
      rows.sort((a, b) => a.path.localeCompare(b.path));
      const used = rows.reduce((sum, row) => sum + row.size, 0);
      const remaining = Math.max(0, quota - used);
      const pct = Math.min(100, used / quota * 100);
      usedNode.textContent = fmt(used);
      remainingNode.textContent = fmt(remaining) + " remaining";
      meter.style.width = pct.toFixed(1) + "%";
      percentNode.textContent = Math.floor(pct) + "%";
      list.replaceChildren();
      if (!rows.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "No files saved in ASTRA Storage Bank yet.";
        list.append(empty);
      }
      for (const row of rows) {
        const line = document.createElement("div");
        line.className = "local-bank-row";
        const name = document.createElement("strong");
        name.className = "local-bank-name";
        name.textContent = row.name;
        const size = document.createElement("span");
        size.className = "local-bank-size";
        size.textContent = fmt(row.size);
        const path = document.createElement("span");
        path.className = "local-bank-path";
        path.textContent = row.path;
        line.append(name, size, path);
        list.append(line);
      }
      status.textContent = rows.length + " file(s) found in ASTRA Storage Bank. Backup folder is separate and is not counted twice.";
    } catch (error) {
      list.replaceChildren();
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = error.message || "Could not read local files.";
      list.append(empty);
      status.textContent = "Local file listing unavailable: " + (error.message || "Check folder permission.");
      usedNode.textContent = "—";
      remainingNode.textContent = "Usage unavailable";
      meter.style.width = "0%";
      percentNode.textContent = "—";
    }
  }

  async function connectSavedHandle() {
    refresh.disabled = true;
    bank = null;
    try {
      if (typeof indexedDB === "undefined") {
        throw new Error("This browser does not support remembered folder access. Use Chrome or Edge on the ASTRA website.");
      }
      const parent = await loadParentHandle();
      if (!parent || typeof parent.getDirectoryHandle !== "function") {
        throw new Error("No saved folder connection was found. Open ASTRA Chat on this exact website and connect Storage Bank once.");
      }

      // When ASTRA Chat's read/write permission is still valid, ensure both named
      // folders exist automatically. No picker or new permission prompt is shown.
      const writePermission = await parent.queryPermission({ mode: "readwrite" });
      if (writePermission === "granted") {
        bank = await parent.getDirectoryHandle("ASTRA Storage Bank", { create: true });
        await parent.getDirectoryHandle("ASTRA Storage Bank Backup", { create: true });
      } else {
        const readPermission = await parent.queryPermission({ mode: "read" });
        if (readPermission !== "granted") {
          throw new Error("The browser needs folder permission renewed. Open ASTRA Chat on this exact website and reconnect Storage Bank once; do not select a folder here.");
        }
        bank = await parent.getDirectoryHandle("ASTRA Storage Bank", { create: false });
        status.textContent = "Folder restored in read-only mode. Reconnect from ASTRA Chat to renew write access and create/repair the backup folder.";
      }
      await render();
    } catch (error) {
      status.textContent = error.message || "Could not restore the saved Storage Bank connection.";
      list.textContent = "Local Storage Bank is not currently accessible.";
      usedNode.textContent = "—";
      remainingNode.textContent = "Usage unavailable";
      meter.style.width = "0%";
      percentNode.textContent = "—";
    } finally {
      refresh.disabled = false;
    }
  }

  refresh.addEventListener("click", () => void connectSavedHandle());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void connectSavedHandle();
  });
  void connectSavedHandle();
})();