export const AI_BUILDER_LIMITS = Object.freeze({
  maxProjects: 30,
  maxDatasetFiles: 30,
  maxDatasetFileBytes: 1024 * 1024 * 1024,
  maxDatasetTotalBytes: 2 * 1024 * 1024 * 1024
});

export const AI_BUILDER_TASKS = Object.freeze([
  "chat",
  "text-classification",
  "image-generation",
  "video-generation",
  "embeddings"
]);

export const AI_BUILDER_METHODS = Object.freeze([
  "prompt-design",
  "lora",
  "full-finetune",
  "evaluation-only"
]);

export const AI_BUILDER_RUNTIMES = Object.freeze([
  "local-cpu",
  "colab-free",
  "self-hosted"
]);

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,159}$/;
const DATASET_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}\.(?:csv|json|jsonl|txt|md|parquet)$/i;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function boundedText(value, min, max) {
  return typeof value === "string" && value.trim().length >= min &&
    value.trim().length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

export function validateAiBuilderProject(input) {
  if (!isRecord(input)) return { ok: false, error: "Project must be an object." };

  const name = typeof input.name === "string" ? input.name.trim() : "";
  const goal = typeof input.goal === "string" ? input.goal.trim() : "";
  const baseModelId = typeof input.baseModelId === "string" ? input.baseModelId.trim() : "";
  if (!boundedText(name, 2, 80)) return { ok: false, error: "Project name must contain 2–80 readable characters." };
  if (!boundedText(goal, 10, 2000)) return { ok: false, error: "Project goal must contain 10–2,000 readable characters." };
  if (!MODEL_ID.test(baseModelId) || baseModelId.includes("..") || baseModelId.includes("//")) {
    return { ok: false, error: "Enter a valid base model ID or repository identifier." };
  }
  if (!AI_BUILDER_TASKS.includes(input.task)) return { ok: false, error: "Choose a supported model task." };
  if (!AI_BUILDER_METHODS.includes(input.method)) return { ok: false, error: "Choose a supported build method." };
  if (!AI_BUILDER_RUNTIMES.includes(input.runtime)) return { ok: false, error: "Choose a supported target runtime." };

  const settings = input.settings;
  if (!isRecord(settings) ||
      !Number.isInteger(settings.epochs) || settings.epochs < 1 || settings.epochs > 20 ||
      !Number.isInteger(settings.batchSize) || settings.batchSize < 1 || settings.batchSize > 16 ||
      typeof settings.learningRate !== "number" || !Number.isFinite(settings.learningRate) ||
      settings.learningRate < 0.000001 || settings.learningRate > 0.1) {
    return { ok: false, error: "Training settings are outside the safe configuration bounds." };
  }

  const datasetFiles = input.datasetFiles === undefined ? [] : input.datasetFiles;
  if (!Array.isArray(datasetFiles) || datasetFiles.length > AI_BUILDER_LIMITS.maxDatasetFiles) {
    return { ok: false, error: "Dataset manifest exceeds the file-count limit." };
  }
  let totalBytes = 0;
  const seen = new Set();
  const normalizedFiles = [];
  for (const file of datasetFiles) {
    if (!isRecord(file) || !boundedText(file.name, 1, 120) || !DATASET_NAME.test(file.name.trim()) ||
        !Number.isSafeInteger(file.bytes) || file.bytes < 1 ||
        file.bytes > AI_BUILDER_LIMITS.maxDatasetFileBytes ||
        (file.records !== undefined && (!Number.isSafeInteger(file.records) || file.records < 0 || file.records > 10_000_000))) {
      return { ok: false, error: "A dataset entry has an unsupported name or invalid metadata." };
    }
    const normalizedName = file.name.trim();
    const key = normalizedName.toLowerCase();
    if (seen.has(key)) return { ok: false, error: "Dataset filenames must be unique." };
    seen.add(key);
    totalBytes += file.bytes;
    if (!Number.isSafeInteger(totalBytes) || totalBytes > AI_BUILDER_LIMITS.maxDatasetTotalBytes) {
      return { ok: false, error: "Dataset manifest exceeds the 2 GB metadata limit." };
    }
    normalizedFiles.push({
      name: normalizedName,
      bytes: file.bytes,
      ...(file.records === undefined ? {} : { records: file.records })
    });
  }

  const warnings = [];
  if (!normalizedFiles.length) warnings.push("No dataset files are attached to this project.");
  if (input.method === "full-finetune") warnings.push("Full fine-tuning can require substantial GPU memory and is not suitable for every free runtime.");
  if (input.runtime === "local-cpu" && ["lora", "full-finetune"].includes(input.method)) {
    warnings.push("CPU-only training may be impractically slow for this method.");
  }
  if (input.task === "video-generation") warnings.push("Video-model training requires a separately qualified video runtime and dataset pipeline.");

  return {
    ok: true,
    project: {
      schemaVersion: 1,
      name,
      goal,
      task: input.task,
      baseModelId,
      method: input.method,
      runtime: input.runtime,
      settings: {
        epochs: settings.epochs,
        batchSize: settings.batchSize,
        learningRate: settings.learningRate
      },
      datasetFiles: normalizedFiles,
      datasetBytes: totalBytes,
      trainingEnabled: false,
      runtimeStatus: "not_configured",
      createdAt: typeof input.createdAt === "string" && !Number.isNaN(Date.parse(input.createdAt))
        ? new Date(input.createdAt).toISOString()
        : null,
      updatedAt: typeof input.updatedAt === "string" && !Number.isNaN(Date.parse(input.updatedAt))
        ? new Date(input.updatedAt).toISOString()
        : null
    },
    warnings: [
      ...warnings,
      "Project configuration only: no dataset bytes are uploaded, no model weights are downloaded, and no training job is started.",
      "Training remains disabled until an approved, authenticated model runtime and resource budget are available."
    ]
  };
}
