import { validateAiBuilderProject } from "./ai-builder-project.mjs";

const STORE_KEY = "astralore.ai-builder.projects.v1";
const $ = id => document.getElementById(id);
const form = $("projectForm");
const projectList = $("projectList");
const datasetList = $("datasetList");
const datasetInput = $("datasetFiles");
const status = $("builderStatus");
const validationSummary = $("validationSummary");
const manifestPreview = $("manifestPreview");
const saveButton = $("saveProject");
const exportButton = $("exportProject");
const deleteButton = $("deleteProject");

let projects = loadProjects();
let activeProjectId = null;
let datasetFiles = [];

function loadProjects() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter(item =>
      item && typeof item.id === "string" && item.project && typeof item.project === "object"
    ).slice(0, 30) : [];
  } catch {
    return [];
  }
}

function persistProjects() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(projects.slice(0, 30)));
    return true;
  } catch {
    status.textContent = "Could not save locally. Browser storage may be full or unavailable.";
    return false;
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown size";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
}

function taskLabel(task) {
  return ({
    chat: "CHAT ASSISTANT",
    "text-classification": "TEXT CLASSIFIER",
    "image-generation": "IMAGE MODEL",
    "video-generation": "VIDEO MODEL",
    embeddings: "EMBEDDINGS"
  })[task] || "MODEL PROJECT";
}

function renderProjects() {
  projectList.replaceChildren();
  if (!projects.length) {
    const empty = document.createElement("p");
    empty.className = "empty-projects";
    empty.textContent = "No saved projects yet. Create one to begin.";
    projectList.appendChild(empty);
    return;
  }
  projects.forEach(item => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = item.id === activeProjectId ? "active" : "";
    button.addEventListener("click", () => openProject(item.id));
    const title = document.createElement("strong");
    title.textContent = item.project.name || "Untitled project";
    const meta = document.createElement("small");
    meta.textContent = taskLabel(item.project.task) + " · LOCAL";
    button.append(title, meta);
    projectList.appendChild(button);
  });
}

function renderDatasetFiles() {
  datasetList.replaceChildren();
  if (!datasetFiles.length) {
    const empty = document.createElement("p");
    empty.className = "empty-dataset";
    empty.textContent = "No dataset metadata added yet.";
    datasetList.appendChild(empty);
    return;
  }
  datasetFiles.forEach((file, index) => {
    const row = document.createElement("div");
    row.className = "dataset-row";
    const details = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = file.name;
    const size = document.createElement("small");
    size.textContent = formatBytes(file.bytes) + (Number.isInteger(file.records) ? " · " + file.records.toLocaleString() + " records" : "");
    details.append(name, size);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove " + file.name);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      datasetFiles.splice(index, 1);
      renderDatasetFiles();
      validateAndRender(false);
    });
    row.append(details, remove);
    datasetList.appendChild(row);
  });
}

function readForm() {
  return {
    name: $("projectName").value,
    goal: $("goal").value,
    task: $("task").value,
    baseModelId: $("baseModelId").value,
    method: $("method").value,
    runtime: $("runtime").value,
    settings: {
      epochs: Number($("epochs").value),
      batchSize: Number($("batchSize").value),
      learningRate: Number($("learningRate").value)
    },
    datasetFiles: datasetFiles.map(file => ({ ...file })),
    createdAt: projects.find(item => item.id === activeProjectId)?.project.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function validateAndRender(updateStatus = true) {
  const result = validateAiBuilderProject(readForm());
  manifestPreview.hidden = false;
  if (!result.ok) {
    validationSummary.className = "validation-summary invalid";
    validationSummary.textContent = "Configuration needs attention: " + result.error;
    manifestPreview.textContent = "";
    exportButton.disabled = true;
    if (updateStatus) status.textContent = result.error;
    return result;
  }
  validationSummary.className = "validation-summary valid";
  validationSummary.textContent = "Configuration is structurally valid. Training remains disabled. " + result.warnings.join(" ");
  manifestPreview.textContent = JSON.stringify(result.project, null, 2);
  exportButton.disabled = false;
  if (updateStatus) status.textContent = "CONFIGURATION VALID · TRAINING NOT ENABLED";
  return result;
}

function setForm(project) {
  $("projectName").value = project.name || "";
  $("goal").value = project.goal || "";
  $("task").value = project.task || "chat";
  $("baseModelId").value = project.baseModelId || "";
  $("method").value = project.method || "prompt-design";
  $("runtime").value = project.runtime || "colab-free";
  $("epochs").value = String(project.settings?.epochs ?? 3);
  $("batchSize").value = String(project.settings?.batchSize ?? 2);
  $("learningRate").value = String(project.settings?.learningRate ?? 0.0002);
  datasetFiles = Array.isArray(project.datasetFiles) ? project.datasetFiles.map(file => ({ ...file })) : [];
  if (datasetInput) datasetInput.value = "";
  renderDatasetFiles();
  validateAndRender(false);
  exportButton.disabled = false;
  deleteButton.disabled = false;
}

function openProject(id) {
  const item = projects.find(project => project.id === id);
  if (!item) return;
  activeProjectId = id;
  setForm(item.project);
  renderProjects();
  status.textContent = "Opened local project · " + item.project.name;
}

function newProject() {
  activeProjectId = null;
  form.reset();
  $("task").value = "chat";
  $("method").value = "prompt-design";
  $("runtime").value = "colab-free";
  $("epochs").value = "3";
  $("batchSize").value = "2";
  $("learningRate").value = "0.0002";
  datasetFiles = [];
  datasetInput.value = "";
  renderDatasetFiles();
  validationSummary.className = "validation-summary";
  validationSummary.textContent = "No project has been validated yet.";
  manifestPreview.hidden = true;
  manifestPreview.textContent = "";
  exportButton.disabled = true;
  deleteButton.disabled = true;
  renderProjects();
  status.textContent = "New project draft. Save it to keep it in this browser.";
}

function saveProject(event) {
  event?.preventDefault();
  const result = validateAiBuilderProject(readForm());
  if (!result.ok) {
    validateAndRender(true);
    return;
  }
  const now = new Date().toISOString();
  result.project.updatedAt = now;
  if (!result.project.createdAt) result.project.createdAt = now;
  const id = activeProjectId || (crypto.randomUUID ? crypto.randomUUID() : "project-" + Date.now());
  const existingIndex = projects.findIndex(item => item.id === id);
  const record = { id, project: result.project };
  if (existingIndex >= 0) projects[existingIndex] = record;
  else {
    if (projects.length >= 30) {
      status.textContent = "Project limit reached. Delete an old project before creating another.";
      return;
    }
    projects.unshift(record);
  }
  if (!persistProjects()) return;
  activeProjectId = id;
  renderProjects();
  setForm(result.project);
  status.textContent = "PROJECT SAVED LOCALLY · " + result.project.name;
}

function exportProject() {
  const result = validateAndRender(true);
  if (!result.ok) return;
  const payload = {
    format: "astralore-ai-builder-project",
    exportedAt: new Date().toISOString(),
    project: result.project,
    warnings: result.warnings,
    execution: {
      trainingEnabled: false,
      datasetContentsIncluded: false,
      modelWeightsIncluded: false
    }
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  const safeName = result.project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "ai-project";
  anchor.download = safeName + ".astra-project.json";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  status.textContent = "PROJECT CONFIGURATION EXPORTED · NO DATASET CONTENTS INCLUDED";
}

function deleteProject() {
  if (!activeProjectId) return;
  const item = projects.find(project => project.id === activeProjectId);
  if (!item || !window.confirm("Delete the local project “" + item.project.name + "”? This cannot be undone.")) return;
  projects = projects.filter(project => project.id !== activeProjectId);
  if (!persistProjects()) return;
  newProject();
  status.textContent = "Local project deleted.";
}

$("newProject").addEventListener("click", newProject);
form.addEventListener("submit", saveProject);
$("validateProject").addEventListener("click", () => validateAndRender(true));
exportButton.addEventListener("click", exportProject);
deleteButton.addEventListener("click", deleteProject);

datasetInput.addEventListener("change", () => {
  const selected = Array.from(datasetInput.files || []);
  for (const file of selected) {
    if (datasetFiles.some(item => item.name.toLowerCase() === file.name.toLowerCase())) continue;
    datasetFiles.push({ name: file.name, bytes: file.size });
  }
  datasetInput.value = "";
  renderDatasetFiles();
  validateAndRender(true);
});

for (const id of ["projectName", "goal", "task", "baseModelId", "method", "runtime", "epochs", "batchSize", "learningRate"]) {
  $(id).addEventListener("change", () => validateAndRender(false));
}

renderProjects();
if (projects.length) openProject(projects[0].id);
else newProject();
