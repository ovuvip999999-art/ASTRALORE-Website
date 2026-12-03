import test from "node:test";
import assert from "node:assert/strict";
import {
  AI_BUILDER_LIMITS,
  validateAiBuilderProject
} from "./ai-builder-project.mjs";

function validProject(overrides = {}) {
  return {
    name: "Astronomy Tutor",
    goal: "Build a study assistant that explains astronomy concepts for beginners.",
    task: "chat",
    baseModelId: "google/gemma-4-26b-it",
    method: "lora",
    runtime: "colab-free",
    settings: { epochs: 3, batchSize: 2, learningRate: 0.0002 },
    datasetFiles: [{ name: "astronomy.jsonl", bytes: 1024, records: 100 }],
    createdAt: "2026-12-03T09:00:00.000Z",
    updatedAt: "2026-12-03T09:00:00.000Z",
    ...overrides
  };
}

test("validates and normalizes a bounded model project without enabling training", () => {
  const result = validateAiBuilderProject(validProject());
  assert.equal(result.ok, true);
  assert.equal(result.project.schemaVersion, 1);
  assert.equal(result.project.datasetBytes, 1024);
  assert.equal(result.project.trainingEnabled, false);
  assert.equal(result.project.runtimeStatus, "not_configured");
  assert.equal(result.project.datasetFiles[0].records, 100);
  assert.ok(result.warnings.some(item => item.includes("no dataset bytes are uploaded")));
  assert.ok(result.warnings.some(item => item.includes("Training remains disabled")));
});

test("rejects malformed project names, goals, model IDs, tasks and build methods", () => {
  for (const overrides of [
    { name: "x" },
    { goal: "short" },
    { baseModelId: "../private-model" },
    { baseModelId: "bad//model" },
    { task: "shell-execution" },
    { method: "arbitrary-code" },
    { runtime: "public-unknown-host" }
  ]) assert.equal(validateAiBuilderProject(validProject(overrides)).ok, false);
});

test("rejects unbounded or malformed training settings", () => {
  for (const settings of [
    { epochs: 0, batchSize: 1, learningRate: 0.001 },
    { epochs: 21, batchSize: 1, learningRate: 0.001 },
    { epochs: 2, batchSize: 17, learningRate: 0.001 },
    { epochs: 2, batchSize: 1, learningRate: 1 },
    { epochs: 2, batchSize: 1, learningRate: NaN },
    { epochs: "2", batchSize: 1, learningRate: 0.001 }
  ]) assert.equal(validateAiBuilderProject(validProject({ settings })).ok, false);
});

test("accepts only bounded dataset metadata and safe file extensions", () => {
  const result = validateAiBuilderProject(validProject({
    datasetFiles: [
      { name: "train.csv", bytes: 500, records: 20 },
      { name: "validation.json", bytes: 250 }
    ]
  }));
  assert.equal(result.ok, true);
  assert.equal(result.project.datasetBytes, 750);
  for (const file of [
    { name: "../secrets.csv", bytes: 100 },
    { name: ".env", bytes: 100 },
    { name: "weights.safetensors", bytes: 100 },
    { name: "train.csv", bytes: 0 },
    { name: "train.csv", bytes: AI_BUILDER_LIMITS.maxDatasetFileBytes + 1 },
    { name: "train.csv", bytes: 100, records: -1 }
  ]) assert.equal(validateAiBuilderProject(validProject({ datasetFiles: [file] })).ok, false);
});

test("rejects duplicate dataset names and aggregate sizes over the cap", () => {
  assert.equal(validateAiBuilderProject(validProject({
    datasetFiles: [
      { name: "train.csv", bytes: 100 },
      { name: "TRAIN.CSV", bytes: 100 }
    ]
  })).ok, false);
  assert.equal(validateAiBuilderProject(validProject({
    datasetFiles: [
      { name: "a.csv", bytes: AI_BUILDER_LIMITS.maxDatasetFileBytes },
      { name: "b.csv", bytes: AI_BUILDER_LIMITS.maxDatasetFileBytes },
      { name: "c.csv", bytes: 1 }
    ]
  })).ok, false);
});

test("adds clear runtime and workload warnings while never allowing execution", () => {
  const result = validateAiBuilderProject(validProject({
    task: "video-generation",
    method: "full-finetune",
    runtime: "local-cpu",
    datasetFiles: []
  }));
  assert.equal(result.ok, true);
  assert.equal(result.project.trainingEnabled, false);
  assert.ok(result.warnings.some(item => item.includes("No dataset files")));
  assert.ok(result.warnings.some(item => item.includes("Full fine-tuning")));
  assert.ok(result.warnings.some(item => item.includes("CPU-only")));
  assert.ok(result.warnings.some(item => item.includes("Video-model training")));
});
