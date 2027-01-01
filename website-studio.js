import { createWebsiteZip } from "./backend/website-zip.mjs";
import { readWebsiteZip } from "./backend/website-zip-import.mjs";
import { analyzeProjectDiagnostics } from "./backend/intelligent-component-diagnostics.mjs";
import { createSafeRepairProposal } from "./backend/intelligent-component-repair.mjs";
const LIMITS = { files: 30, fileBytes: 64 * 1024, totalBytes: 512 * 1024 };
const ALLOWED = new Set([".html", ".css", ".js", ".mjs", ".json", ".md", ".txt", ".svg"]);
const starter = [
  { path: "index.html", content: "<!doctype html>\\n<html lang=\"en\">\\n<head>\\n  <meta charset=\"utf-8\">\\n  <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\\n  <title>My ASTRA website</title>\\n  <link rel=\"stylesheet\" href=\"styles.css\">\\n</head>\\n<body>\\n  <main><p class=\"eyebrow\">BUILT WITH ASTRA</p><h1>Hello, universe.</h1><p>Edit this page and run the preview.</p></main>\\n  <script src=\"app.js\"></script>\\n</body>\\n</html>" },
  { path: "styles.css", content: "body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111827;color:#f6efff;font:18px system-ui}main{max-width:650px;padding:48px}h1{font-size:clamp(42px,8vw,80px);margin:10px 0}.eyebrow{color:#60a5fa;letter-spacing:.18em;font-size:12px}" },
  { path: "app.js", content: "console.log('ASTRA preview ready');" }
];
const state = { files: starter.map(x => ({...x})), active: "index.html", projectId: crypto.randomUUID(), cloudId: null };
const DB_NAME = "astra-website-studio";
const DB_STORE = "projects";
const PROJECT_KEY = "__active_project__";
let persistenceReady = false;
let cloudProjects = [];
let localProjects = [];

function openProjectDB() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) return reject(new Error("This browser does not support local project storage."));
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local project storage."));
  });
}
async function storeProject() {
  const db = await openProjectDB();
  const record = {
    id: state.projectId,
    name: $("project-name").value.trim().slice(0,80) || "Untitled website",
    files: state.files, active: state.active, cloudId: state.cloudId || null, updatedAt: Date.now()
  };
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      const store = tx.objectStore(DB_STORE);
      store.put(record);
      store.put({ id: PROJECT_KEY, projectId: state.projectId });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Project save failed."));
      tx.onabort = () => reject(tx.error || new Error("Project save was cancelled."));
    });
  } finally { db.close(); }
}
async function readLocalProjects() {
  const db = await openProjectDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readonly");
      const request = tx.objectStore(DB_STORE).getAll();
      request.onsuccess = () => resolve(request.result.filter(row => row.id !== PROJECT_KEY && Array.isArray(row.files)));
      request.onerror = () => reject(request.error || new Error("Could not list local projects."));
    });
  } finally { db.close(); }
}
async function restoreProject() {
  const db = await openProjectDB();
  let rows;
  try {
    rows = await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readonly");
      const request = tx.objectStore(DB_STORE).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error || new Error("Project restore failed."));
    });
  } finally { db.close(); }
  let pointer = rows.find(row => row.id === PROJECT_KEY);
  let record = pointer?.projectId ? rows.find(row => row.id === pointer.projectId) : null;
  // Migrate the previous single-project IndexedDB record without discarding it.
  if (!record && pointer && Array.isArray(pointer.files)) {
    record = { ...pointer, id: crypto.randomUUID(), cloudId: null };
  }
  if (!record) {
    record = rows.filter(row => row.id !== PROJECT_KEY && Array.isArray(row.files))
      .sort((a,b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  }
  if (!record) return;
  const previous = state.files;
  state.files = record.files;
  try { validProject(); } catch (error) { state.files = previous; throw error; }
  state.projectId = record.id || crypto.randomUUID();
  state.cloudId = record.cloudId || null;
  state.active = state.files.some(file => file.path === record.active) ? record.active : "index.html";
  $("project-name").value = typeof record.name === "string" ? record.name.slice(0,80) : "Untitled website";
  await storeProject();
}
let saveQueued = false;
function queueSave() {
  if (!persistenceReady || saveQueued) return;
  saveQueued = true;
  queueMicrotask(async () => {
    saveQueued = false;
    try { saveEditor(); await storeProject(); setStatus("Saved on this device"); }
    catch (error) { setStatus("Local save unavailable: " + error.message, true); }
  });
}

async function getCloudSession() {
  let client = window.ASTRASupabase;
  if (!client && window.supabase?.createClient && window.ASTRA_SUPABASE_URL && window.ASTRA_SUPABASE_ANON_KEY) {
    client = window.supabase.createClient(window.ASTRA_SUPABASE_URL, window.ASTRA_SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    window.ASTRASupabase = client;
  }
  if (!client) throw new Error("Supabase account connection is unavailable.");
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user) throw new Error("Sign in to ASTRA before using cloud projects.");
  return { client, user: data.user };
}
async function refreshProjectPicker() {
  const picker = $("project-picker");
  if (!picker) return;
  localProjects = await readLocalProjects().catch(() => []);
  cloudProjects = [];
  try {
    const { client } = await getCloudSession();
    const result = await client.from("astra_website_projects")
      .select("id,name,updated_at").order("updated_at", { ascending: false }).limit(20);
    if (result.error) throw result.error;
    cloudProjects = result.data || [];
  } catch { /* Cloud sync stays optional until sign-in and migration are available. */ }
  picker.replaceChildren();
  const current = document.createElement("option");
  current.value = ""; current.textContent = "Open saved project…"; picker.append(current);
  const localGroup = document.createElement("optgroup");
  localGroup.label = "This device";
  for (const project of localProjects) {
    const option = document.createElement("option");
    option.value = "local:" + project.id;
    option.textContent = project.name || "Untitled website";
    localGroup.append(option);
  }
  if (localGroup.children.length) picker.append(localGroup);
  const cloudGroup = document.createElement("optgroup");
  cloudGroup.label = "Cloud";
  for (const project of cloudProjects) {
    const option = document.createElement("option");
    option.value = "cloud:" + project.id;
    option.textContent = project.name || "Untitled website";
    cloudGroup.append(option);
  }
  if (cloudGroup.children.length) picker.append(cloudGroup);
  picker.value = localProjects.some(project => project.id === state.projectId) ? "local:" + state.projectId : "";
}
async function loadLocalProject(id) {
  const db = await openProjectDB();
  let record;
  try {
    record = await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readonly");
      const request = tx.objectStore(DB_STORE).get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open local project."));
    });
  } finally { db.close(); }
  if (!record || !Array.isArray(record.files)) throw new Error("That local project is no longer available.");
  const previous = state.files;
  state.files = record.files;
  try { validProject(); } catch (error) { state.files = previous; throw error; }
  state.projectId = record.id;
  state.cloudId = record.cloudId || null;
  state.active = state.files.some(file => file.path === record.active) ? record.active : "index.html";
  $("project-name").value = record.name || "Untitled website";
  render(); await storeProject(); setStatus("Opened local project");
}
async function saveCloudProject() {
  saveEditor(); validProject();
  const { client, user } = await getCloudSession();
  const id = state.cloudId || crypto.randomUUID();
  const payload = {
    id, user_id: user.id,
    name: $("project-name").value.trim().slice(0,80) || "Untitled website",
    project_manifest: { entry: "index.html", files: state.files },
    updated_at: new Date().toISOString()
  };
  const { error } = await client.from("astra_website_projects").upsert(payload, { onConflict: "id" });
  if (error) throw new Error(error.message || "Cloud save failed.");
  state.cloudId = id;
  await storeProject();
  await refreshProjectPicker();
  setStatus("Saved to your ASTRA cloud");
}
async function loadCloudProject(id) {
  const { client } = await getCloudSession();
  const { data, error } = await client.from("astra_website_projects")
    .select("id,name,project_manifest").eq("id", id).single();
  if (error || !data) throw new Error(error?.message || "Cloud project could not be opened.");
  if (!data.project_manifest || !Array.isArray(data.project_manifest.files)) throw new Error("Cloud project manifest is invalid.");
  const previous = state.files;
  state.files = data.project_manifest.files;
  try { validProject(); } catch (validationError) { state.files = previous; throw validationError; }
  state.projectId = crypto.randomUUID();
  state.cloudId = data.id;
  state.active = state.files.some(file => file.path === "index.html") ? "index.html" : state.files[0].path;
  $("project-name").value = data.name || "Untitled website";
  render(); await storeProject(); setStatus("Cloud project opened and cached on this device");
}
async function deleteSelectedProject() {
  const selection = $("project-picker").value;
  if (!selection) throw new Error("Choose a saved project first.");
  if (!confirm("Delete this saved project? This cannot be undone.")) return;
  if (selection.startsWith("cloud:")) {
    const id = selection.slice(6);
    const { client } = await getCloudSession();
    const { error } = await client.from("astra_website_projects").delete().eq("id", id);
    if (error) throw new Error(error.message || "Cloud delete failed.");
    if (state.cloudId === id) { state.cloudId = null; await storeProject(); }
  } else {
    const id = selection.slice(6);
    const db = await openProjectDB();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).delete(id);
        tx.oncomplete = resolve; tx.onerror = () => reject(tx.error || new Error("Local delete failed."));
      });
    } finally { db.close(); }
    if (state.projectId === id) {
      state.projectId = crypto.randomUUID(); state.cloudId = null;
      state.files = starter.map(file => ({ ...file })); state.active = "index.html";
      $("project-name").value = "Untitled website"; render(); await storeProject();
    }
  }
  await refreshProjectPicker(); setStatus("Saved project deleted");
}

const $ = id => document.getElementById(id);
function renderGenerationDiagnostics(report) {
  const panel = $("generation-diagnostics");
  const output = $("generation-diagnostic-report");
  if (!panel || !output) return;
  if (!report || typeof report !== "object") {
    panel.hidden = true;
    output.textContent = "";
    return;
  }
  const lines = [
    "DIAGNOSTIC ID: " + (report.diagnosticId || "unavailable"),
    "STATUS: " + (report.status || "unknown").toUpperCase(),
    "",
    "PRIMARY FINDING",
    (report.primaryFailure?.code || "UNKNOWN") + " · " + (report.primaryFailure?.stage || "unknown stage"),
    report.primaryFailure?.summary || "No summary available.",
    "",
    "ROOT-CAUSE HYPOTHESES"
  ];
  for (const item of report.hypotheses || []) {
    lines.push("- [" + (item.confidence || "unknown") + "] " + item.cause);
    if (Array.isArray(item.evidence) && item.evidence.length) lines.push("  Evidence events: " + item.evidence.join(", "));
  }
  lines.push("", "REPEATED FAILED CHECKS");
  for (const item of report.repeatedFailedChecks || []) lines.push("- " + item.id + " · failed " + item.count + " times");
  lines.push("", "RECOMMENDED NEXT ACTIONS");
  for (const item of report.recommendations || []) lines.push("- " + item);
  lines.push("", "STAGE TIMELINE");
  for (const item of report.timeline || []) {
    lines.push("#" + item.sequence + " +" + item.elapsedMs + "ms · " + item.stage + " · " + item.type + " · " + (item.ok === null ? "INFO" : item.ok ? "PASS" : "FAIL"));
    if (item.code) lines.push("  Code: " + item.code);
    if (item.message) lines.push("  Detail: " + item.message);
    if (item.failedCheckIds?.length) lines.push("  Failed checks: " + item.failedCheckIds.join(", "));
    if (item.responseShape) lines.push("  Response: " + item.responseShape);
    if (item.fileMetrics?.length) for (const file of item.fileMetrics) lines.push("  File: " + file.path + " · " + file.characters + " chars · fingerprint " + file.fingerprint);
  }
  lines.push("", report.privacy || "Diagnostic report contains limited metadata.");
  output.textContent = lines.join("\n");
  panel.hidden = false;
  panel.open = report.status === "failed";
}
const encoder = new TextEncoder();

function validatePath(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 160) return null;
  const path = raw.replace(/\\/g, "/").trim();
  const parts = path.split("/");
  if (path.startsWith("/") || /^[a-z]:/i.test(path) || parts.some(p => !p || p === "." || p === ".." || p.startsWith("."))) return null;
  if (parts.some(p => ["node_modules", ".git", ".env"].includes(p.toLowerCase()))) return null;
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  return ALLOWED.has(ext) ? path : null;
}
function validProject() {
  if (state.files.length < 1 || state.files.length > LIMITS.files) throw Error("Project must contain 1–30 files.");
  const seen = new Set(); let total = 0;
  for (const file of state.files) {
    if (!file || typeof file.content !== "string") throw Error("Every project file must contain text.");
    if (!validatePath(file.path)) throw Error("Unsafe or unsupported path: " + file.path);
    if (seen.has(file.path.toLowerCase())) throw Error("Duplicate file path: " + file.path);
    const size = encoder.encode(file.content).byteLength;
    if (size > LIMITS.fileBytes) throw Error(file.path + " exceeds 64 KiB.");
    total += size; seen.add(file.path.toLowerCase());
  }
  if (total > LIMITS.totalBytes) throw Error("Project exceeds 512 KiB.");
  if (!state.files.some(f => f.path === "index.html")) throw Error("The project needs an index.html entry point.");
  return total;
}
function activeFile() { return state.files.find(f => f.path === state.active); }
function setStatus(message, bad = false) { $("status").textContent = message; $("status").style.color = bad ? "#ffabb8" : "#b8e7c8"; }
function renderFiles() {
  $("file-list").replaceChildren();
  for (const file of state.files) {
    const button = document.createElement("button");
    button.type = "button"; button.textContent = file.path; button.className = file.path === state.active ? "active" : "";
    button.addEventListener("click", () => { saveEditor(); state.active = file.path; render(); queueSave(); });
    $("file-list").append(button);
  }
  $("file-count").textContent = String(state.files.length);
}
function saveEditor() {
  const file = activeFile(); if (!file) return;
  file.content = $("editor").value;
  $("byte-count").textContent = encoder.encode(file.content).byteLength + " bytes";
}
function render() {
  renderFiles();
  const file = activeFile();
  $("active-path").textContent = file?.path || "No file selected";
  $("editor").value = file?.content || "";
  $("editor").disabled = !file;
  $("byte-count").textContent = file ? encoder.encode(file.content).byteLength + " bytes" : "0 bytes";
  scheduleIntelligentDiagnostics();
}
function buildPreview() {
  saveEditor();
  const total = validProject();
  const htmlFile = state.files.find(f => f.path === "index.html");
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlFile.content, "text/html");
  for (const node of [...doc.querySelectorAll("script[src],link[rel=stylesheet][href],iframe,object,embed,base,form")]) {
    const attr = node.tagName === "LINK" ? "href" : "src";
    const url = node.getAttribute(attr);
    if (url && !/^(?:\\.\\.?\/|[a-z0-9_-])/i.test(url)) node.remove();
  }
  const byPath = new Map(state.files.map(f => [f.path, f.content]));
  for (const link of [...doc.querySelectorAll('link[rel="stylesheet"][href]')]) {
    const target = resolveLocal("index.html", link.getAttribute("href"));
    if (target && byPath.has(target)) {
      const style = doc.createElement("style"); style.textContent = byPath.get(target); link.replaceWith(style);
    } else link.remove();
  }
  for (const script of [...doc.querySelectorAll("script[src]")]) {
    const target = resolveLocal("index.html", script.getAttribute("src"));
    if (target && byPath.has(target) && /\\.m?js$/i.test(target)) {
      const inline = doc.createElement("script"); inline.textContent = byPath.get(target); script.replaceWith(inline);
    } else script.remove();
  }
  const policy = doc.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src 'none'; media-src data: blob:; form-action 'none'; base-uri 'none'";
  doc.head.prepend(policy);
  const frame = $("preview-frame");
  frame.srcdoc = "<!doctype html>\\n" + doc.documentElement.outerHTML;
  $("preview-state").textContent = "Rendered · " + total + " bytes";
  setStatus("Preview updated");
}
function resolveLocal(from, raw) {
  if (!raw || /^(?:[a-z]+:|\/\/|#|data:|blob:)/i.test(raw)) return null;
  const clean = raw.split(/[?#]/)[0];
  const stack = from.split("/").slice(0, -1);
  for (const part of clean.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (!stack.length) return null; stack.pop(); }
    else stack.push(part);
  }
  return stack.join("/");
}

function runStaticChecks() {
  saveEditor();
  const issues = [];
  try { validProject(); } catch (error) { issues.push("ERROR: " + error.message); }
  const htmlFile = state.files.find(file => file.path === "index.html");
  if (htmlFile) {
    const doc = new DOMParser().parseFromString(htmlFile.content, "text/html");
    const references = [
      ...[...doc.querySelectorAll("script[src]")].map(node => node.getAttribute("src")),
      ...[...doc.querySelectorAll("link[rel=stylesheet][href]")].map(node => node.getAttribute("href"))
    ];
    for (const reference of references) {
      const local = resolveLocal("index.html", reference);
      if (local && !state.files.some(file => file.path === local)) issues.push("MISSING: " + reference);
      else if (!local && reference && !/^(?:#|data:|blob:)/i.test(reference)) issues.push("REVIEW: external asset blocked in preview: " + reference);
    }
    if (doc.querySelector("form")) issues.push("REVIEW: forms are disabled in the sandbox.");
    if (doc.querySelector("iframe,object,embed")) issues.push("REVIEW: embedded content is blocked in the sandbox.");
    const source = state.files.map(file => file.content).join("\n");
    if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(source)) issues.push("REVIEW: dynamic code construction detected; inspect manually.");
  }

  const report = analyzeProjectDiagnostics(state.files);
  const panel = $("project-checks");
  panel.replaceChildren();
  const summary = document.createElement("div");
  summary.textContent = report.issueCount
    ? "INTELLIGENT DIAGNOSTICS · " + report.issueCount + " finding(s) · " + report.counts.error + " error(s), " + report.counts.warning + " warning(s)"
    : "INTELLIGENT DIAGNOSTICS · No supported source defects detected.";
  panel.append(summary);

  for (const item of report.diagnostics) {
    const link = document.createElement("a");
    link.href = "#";
    link.dataset.diagnosticPath = item.path;
    link.dataset.diagnosticLine = String(item.line);
    link.dataset.diagnosticColumn = String(item.column);
    link.textContent = item.severity.toUpperCase() + " · " + item.path + ":" + item.line + ":" + item.column + " · " + item.message;
    link.style.display = "block";
    link.style.marginTop = "7px";
    link.style.color = item.severity === "error" ? "#ffb0bd" : "#d7c7a7";
    link.style.textDecoration = "none";
    panel.append(link);
    const proposal = createSafeRepairProposal(state.files, item.id);
    if (proposal) {
      const separator = document.createElement("span");
      separator.textContent = " · ";
      panel.append(separator);
      const repairLink = document.createElement("a");
      repairLink.href = "#";
      repairLink.dataset.repairAction = "preview";
      repairLink.dataset.diagnosticId = item.id;
      repairLink.textContent = "Preview safe fix";
      panel.append(repairLink);
    }
  }
  if (repairUndo.length) {
    const undoLink = document.createElement("a");
    undoLink.href = "#";
    undoLink.dataset.repairAction = "undo";
    undoLink.textContent = "Undo last repair";
    undoLink.style.display = "block";
    undoLink.style.marginTop = "10px";
    panel.append(undoLink);
  }
  for (const issue of issues) {
    const row = document.createElement("div");
    row.textContent = issue;
    row.style.marginTop = "6px";
    panel.append(row);
  }
  if (!report.issueCount && !issues.length) {
    const pass = document.createElement("div");
    pass.textContent = "PASS: project structure, supported syntax checks, and local references look consistent.";
    pass.style.marginTop = "6px";
    panel.append(pass);
  }
  const failed = issues.some(item => item.startsWith("ERROR") || item.startsWith("MISSING")) || report.counts.error > 0;
  setStatus(failed ? "Diagnostics found issues" : "Diagnostics complete", failed);
  return report;
}

let diagnosticsTimer = null;
let pendingRepair = null;
const repairUndo = [];

function minimalRepairDiff(before, after) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd--; afterEnd--;
  }
  const removed = before.slice(start, beforeEnd);
  const added = after.slice(start, afterEnd);
  return [
    "--- " + (pendingRepair?.path || "source"),
    ...removed.split("\n").map(line => "- " + line),
    "+++ repaired",
    ...added.split("\n").map(line => "+ " + line)
  ].join("\n");
}

function showSafeRepairPreview(diagnosticId) {
  const proposal = createSafeRepairProposal(state.files, diagnosticId);
  if (!proposal) { setStatus("No safe automatic repair is available for this finding", true); return; }
  pendingRepair = proposal;
  const panel = $("project-checks");
  panel.querySelector("#repair-preview")?.remove();
  const preview = document.createElement("section");
  preview.id = "repair-preview";
  preview.style.marginTop = "12px";
  preview.style.padding = "10px";
  preview.style.border = "1px solid rgba(180,190,205,.25)";
  preview.style.borderRadius = "8px";
  const heading = document.createElement("strong");
  heading.textContent = "SAFE REPAIR PREVIEW · " + proposal.path;
  const explanation = document.createElement("p");
  explanation.textContent = proposal.description + " This edit only appends the missing closing token(s); unrelated source is unchanged.";
  const diff = document.createElement("pre");
  diff.textContent = minimalRepairDiff(proposal.originalContent, proposal.correctedContent);
  diff.style.whiteSpace = "pre-wrap";
  diff.style.overflowWrap = "anywhere";
  const apply = document.createElement("a");
  apply.href = "#";
  apply.dataset.repairAction = "apply";
  apply.dataset.diagnosticId = diagnosticId;
  apply.textContent = "Apply this repair";
  const cancel = document.createElement("a");
  cancel.href = "#";
  cancel.dataset.repairAction = "cancel";
  cancel.textContent = "Dismiss";
  cancel.style.marginLeft = "14px";
  preview.append(heading, explanation, diff, apply, cancel);
  panel.append(preview);
  setStatus("Review the proposed source change before applying it");
}

function applySafeRepair(diagnosticId) {
  const proposal = pendingRepair?.diagnosticId === diagnosticId
    ? pendingRepair : createSafeRepairProposal(state.files, diagnosticId);
  if (!proposal) { setStatus("Repair preview expired; inspect the finding again", true); return; }
  const current = state.files.find(file => file.path === proposal.path);
  if (!current || current.content !== proposal.originalContent) {
    pendingRepair = null;
    setStatus("Source changed after the preview. No repair was applied; review the latest diagnostics.", true);
    runStaticChecks();
    return;
  }
  const before = analyzeProjectDiagnostics(state.files);
  const nextFiles = state.files.map(file => file.path === proposal.path
    ? { ...file, content: proposal.correctedContent } : file);
  const after = analyzeProjectDiagnostics(nextFiles);
  const targetRemains = after.diagnostics.some(item => item.path === proposal.path && item.code === proposal.code);
  const counts = report => report.diagnostics.reduce((map, item) => {
    const key = item.path + "|" + item.code + "|" + item.severity;
    map.set(key, (map.get(key) || 0) + 1);
    return map;
  }, new Map());
  const beforeCounts = counts(before);
  const afterCounts = counts(after);
  const introducedIssue = [...afterCounts].some(([key, count]) => count > (beforeCounts.get(key) || 0));
  if (targetRemains || introducedIssue) {
    pendingRepair = null;
    setStatus("Verification rejected this repair. Your original source is unchanged.", true);
    return;
  }

  const previousFiles = state.files;
  state.files = nextFiles;
  try { validProject(); }
  catch (error) {
    state.files = previousFiles;
    pendingRepair = null;
    setStatus("Repair rejected by project validation: " + error.message, true);
    return;
  }
  repairUndo.push({
    path: proposal.path,
    originalContent: proposal.originalContent,
    appliedContent: proposal.correctedContent
  });
  if (repairUndo.length > 10) repairUndo.shift();
  pendingRepair = null;
  render();
  queueSave();
  runStaticChecks();
  setStatus("Safe repair applied and source diagnostics passed for the repaired defect");
}

function undoSafeRepair() {
  const last = repairUndo[repairUndo.length - 1];
  if (!last) { setStatus("There is no repair to undo", true); return; }
  const file = state.files.find(item => item.path === last.path);
  if (!file || file.content !== last.appliedContent) {
    setStatus("Undo paused because this file has changed since the repair. Your current edits were preserved.", true);
    return;
  }
  repairUndo.pop();
  file.content = last.originalContent;
  pendingRepair = null;
  render();
  queueSave();
  runStaticChecks();
  setStatus("Last repair undone; original source restored");
}

function scheduleIntelligentDiagnostics() {
  clearTimeout(diagnosticsTimer);
  diagnosticsTimer = setTimeout(() => {
    try { runStaticChecks(); }
    catch (error) { setStatus("Diagnostics unavailable: " + error.message, true); }
  }, 350);
}

$("project-checks").addEventListener("click", event => {
  const action = event.target.closest("a[data-repair-action]");
  if (action) {
    event.preventDefault();
    const kind = action.dataset.repairAction;
    if (kind === "preview") showSafeRepairPreview(action.dataset.diagnosticId);
    else if (kind === "apply") applySafeRepair(action.dataset.diagnosticId);
    else if (kind === "undo") undoSafeRepair();
    else if (kind === "cancel") { pendingRepair = null; $("repair-preview")?.remove(); }
    return;
  }
  const link = event.target.closest("a[data-diagnostic-path]");
  if (!link) return;
  event.preventDefault();
  const fileButton = [...$("file-list").querySelectorAll("button")]
    .find(button => button.textContent === link.dataset.diagnosticPath);
  if (fileButton) fileButton.click();
  const editor = $("editor");
  const line = Math.max(1, Number(link.dataset.diagnosticLine) || 1);
  const column = Math.max(1, Number(link.dataset.diagnosticColumn) || 1);
  const lines = editor.value.split("\n");
  const offset = lines.slice(0, line - 1).reduce((total, value) => total + value.length + 1, 0) + column - 1;
  editor.focus();
  editor.setSelectionRange(Math.min(offset, editor.value.length), Math.min(offset + 1, editor.value.length));
});

async function importProjectZip(file) {
  if (!file || file.size > 520 * 1024) throw new Error("Choose a ZIP file no larger than 520 KiB.");
  saveEditor();
  await storeProject();
  const imported = readWebsiteZip(new Uint8Array(await file.arrayBuffer()));
  const previous = {
    files: state.files, active: state.active, projectId: state.projectId,
    cloudId: state.cloudId, name: $("project-name").value
  };
  state.files = imported;
  try {
    validProject();
    state.projectId = crypto.randomUUID();
    state.cloudId = null;
    state.active = "index.html";
    const baseName = file.name.replace(/\.zip$/i, "").replace(/[_-]+/g, " ").trim();
    $("project-name").value = (baseName || "Imported website").slice(0, 80);
    await storeProject();
    render();
    await refreshProjectPicker();
    setStatus("Imported " + imported.length + " files as a new local project");
  } catch (error) {
    state.files = previous.files; state.active = previous.active;
    state.projectId = previous.projectId; state.cloudId = previous.cloudId;
    $("project-name").value = previous.name;
    render();
    throw error;
  }
}
function exportFiles() {
  saveEditor(); validProject();
  const bytes = createWebsiteZip(state.files);
  const blob = new Blob([bytes], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const baseName = ($("project-name").value.trim() || "astra-website").replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "astra-website";
  anchor.href = url; anchor.download = baseName + ".zip"; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  setStatus("Exported complete project ZIP (" + state.files.length + " files)");
}
$("import-zip-button").addEventListener("click", () => $("import-zip-input").click());
$("import-zip-input").addEventListener("change", async () => {
  const input = $("import-zip-input");
  try {
    if (input.files?.[0]) await importProjectZip(input.files[0]);
  } catch (error) { setStatus(error.message || "ZIP import failed", true); }
  finally { input.value = ""; }
});
$("editor").addEventListener("input", () => { saveEditor(); setStatus("Saving locally…"); queueSave(); scheduleIntelligentDiagnostics(); });
$("project-name").addEventListener("input", () => { setStatus("Saving project name…"); queueSave(); });
$("project-picker").addEventListener("change", async () => {
  const value = $("project-picker").value;
  if (!value) return;
  try {
    if (value.startsWith("local:")) await loadLocalProject(value.slice(6));
    else if (value.startsWith("cloud:")) await loadCloudProject(value.slice(6));
    await refreshProjectPicker();
  } catch (error) { setStatus(error.message || "Could not open project", true); }
});
$("save-cloud").addEventListener("click", async () => {
  $("save-cloud").disabled = true;
  try { await saveCloudProject(); } catch (error) { setStatus(error.message || "Cloud save failed", true); }
  finally { $("save-cloud").disabled = false; }
});
$("delete-project").addEventListener("click", async () => {
  try { await deleteSelectedProject(); } catch (error) { setStatus(error.message || "Project delete failed", true); }
});
$("check-project").addEventListener("click", runStaticChecks);
$("preview").addEventListener("click", () => {
  try { buildPreview(); } catch (error) { $("preview-state").textContent = error.message; setStatus("Preview blocked", true); }
});
$("download").addEventListener("click", () => {
  try { exportFiles(); } catch (error) { setStatus(error.message, true); }
});
$("new-file").addEventListener("click", () => { $("new-file-name").value = ""; $("dialog-error").textContent = ""; $("new-file-dialog").showModal(); });
$("new-file-form").addEventListener("submit", event => {
  if (event.submitter?.value !== "create") return;
  event.preventDefault(); saveEditor();
  const path = validatePath($("new-file-name").value);
  if (!path) { $("dialog-error").textContent = "Use a safe relative path and a supported extension."; return; }
  if (state.files.some(f => f.path.toLowerCase() === path.toLowerCase())) { $("dialog-error").textContent = "That file already exists."; return; }
  if (state.files.length >= LIMITS.files) { $("dialog-error").textContent = "The project file limit is 30."; return; }
  state.files.push({path,content:""}); state.active = path; $("new-file-dialog").close(); render(); queueSave(); setStatus("File created locally");
});
$("delete-file").addEventListener("click", () => {
  saveEditor(); if (state.files.length <= 1) { setStatus("Keep at least one project file", true); return; }
  if (!confirm("Delete " + state.active + " from this local project?")) return;
  state.files = state.files.filter(f => f.path !== state.active);
  state.active = state.files.some(f => f.path === "index.html") ? "index.html" : state.files[0].path;
  render(); queueSave(); setStatus("File removed locally");
});
$("ask-astra").addEventListener("click", async () => {
  const prompt = $("astra-prompt").value.trim();
  if (prompt.length < 8 || prompt.length > 2000) { $("astra-result").textContent = "Describe the website you want ASTRA to create (8–2,000 characters)."; return; }
  const api = typeof window.ASTRA_API_URL === "string" ? window.ASTRA_API_URL.trim() : "";
  if (!api) { $("astra-result").textContent = "ASTRA API is not configured on this page."; return; }
  $("ask-astra").disabled = true; $("astra-result").textContent = "Checking your ASTRA account…";
  try {
    let authClient = window.ASTRASupabase;
    if (!authClient && window.supabase?.createClient && window.ASTRA_SUPABASE_URL && window.ASTRA_SUPABASE_ANON_KEY) {
      authClient = window.supabase.createClient(window.ASTRA_SUPABASE_URL, window.ASTRA_SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
      window.ASTRASupabase = authClient;
    }
    if (!authClient) throw new Error("Account sign-in is unavailable. Open ASTRA and sign in first.");
    const sessionResult = await authClient.auth.getSession();
    const accessToken = sessionResult.data?.session?.access_token;
    if (sessionResult.error || !accessToken) throw new Error("Sign in to your ASTRA account first, then return here.");
    const projectEndpoint = new URL("/agent/create-project", api).toString();
    $("astra-result").textContent = "ASTRA is planning the project, generating files, and running static validation…";
    const response = await fetch(projectEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + accessToken },
      body: JSON.stringify({ message: "Create a static website project from this request: " + prompt, designSeed: crypto.randomUUID() })
    });
    const data = await response.json().catch(() => ({}));
    renderGenerationDiagnostics(data.diagnosticReport);
    if (!response.ok || data.ok !== true) {
      const detail = data.error || "ASTRA project creation failed (" + response.status + ").";
      const code = data.diagnosticCode ? " [" + data.diagnosticCode + "]" : "";
      throw new Error(detail + code);
    }
    if (data.mode !== "static-source-only" || data.execution !== "not-executed" ||
        !Array.isArray(data.artifact?.files) || data.artifact.files.length < 1) {
      throw new Error("ASTRA returned an unsupported or incomplete project artifact. Your current project was preserved.");
    }
    const previous = state.files;
    state.files = data.artifact.files.map(file => ({ path: file.path, content: file.content }));
    try { validProject(); } catch (error) { state.files = previous; throw error; }
    state.active = "index.html";
    $("project-name").value = prompt.replace(/\s+/g, " ").slice(0, 60) || "ASTRA website";
    render();
    await storeProject();
    const completedStages = Array.isArray(data.trace) ? data.trace.filter(item => item?.ok).map(item => item.stage) : [];
    const warningCount = Array.isArray(data.artifact.warnings) ? data.artifact.warnings.length : 0;
    $("astra-result").textContent =
      "ASTRA generated " + state.files.length + " files. Validated stages: " +
      (completedStages.join(", ") || "project validation") +
      ". " + warningCount + " warning(s). Review the files, then run the isolated browser preview. Generated code was not executed on the server.";
    setStatus("ASTRA project ready");
  } catch (error) {
    $("astra-result").textContent = error.message || "Could not generate the project.";
    setStatus("ASTRA generation failed", true);
  } finally {
    $("ask-astra").disabled = false;
  }
});
$("new-project").addEventListener("click", async () => {
  try {
    saveEditor(); await storeProject();
    state.projectId = crypto.randomUUID(); state.cloudId = null;
    state.files = starter.map(file => ({...file})); state.active = "index.html";
    $("project-name").value = "Untitled website";
    render(); await storeProject(); await refreshProjectPicker();
    setStatus("New project created; previous projects are preserved");
  } catch (error) { setStatus(error.message || "Could not create project", true); }
});
$("project-name").addEventListener("change", () => { refreshProjectPicker().catch(() => {}); });
(async () => {
  try {
    await restoreProject();
    persistenceReady = true;
    render();
    await storeProject();
    await refreshProjectPicker();
    runStaticChecks();
    setStatus("Workspace restored on this device");
  } catch (error) {
    persistenceReady = true;
    setStatus("Local storage unavailable; export files to keep a copy", true);
  }
})();
render();
