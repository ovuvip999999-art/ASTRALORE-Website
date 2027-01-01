import test from "node:test";
import assert from "node:assert/strict";
import { analyzeProjectDiagnostics } from "./intelligent-component-diagnostics.mjs";
import { analyzeRootCauses, createRootCauseRepairPlan } from "./intelligent-component-root-cause.mjs";

test("groups nearby compiler syntax cascades under one likely root cause", () => {
  const diagnostics = [
    { id: "a", path: "src/app.js", code: "TS1005", severity: "error", line: 4, offset: 20, message: "Expected ')'" },
    { id: "b", path: "src/app.js", code: "TS2304", severity: "error", line: 5, offset: 80, message: "Cannot find name" }
  ];
  const report = analyzeRootCauses([{ path: "src/app.js", content: "const x = (" }], diagnostics);
  assert.equal(report.rootCauseCount, 1);
  assert.deepEqual(report.rootCauses[0].diagnostics, ["a", "b"]);
  assert.equal(report.rootCauses[0].kind, "syntax");
});

test("maps affected importers and reports upstream dependency findings", () => {
  const files = [
    { path: "src/main.js", content: 'import { run } from "./feature.js"; run();' },
    { path: "src/feature.js", content: "export const run = ;" }
  ];
  const diagnostics = [
    { id: "syntax", path: "src/feature.js", code: "TS1109", severity: "error", line: 1, offset: 19, message: "Expression expected" }
  ];
  const report = analyzeRootCauses(files, diagnostics);
  assert.deepEqual(report.rootCauses[0].affectedFiles, ["src/feature.js", "src/main.js"]);
  assert.equal(report.dependencyEdges, 1);
});

test("keeps warnings out of root-cause errors and marks unknown findings low confidence", () => {
  const report = analyzeRootCauses([{ path: "app.js", content: "" }], [
    { id: "warning", path: "app.js", code: "MISSING_DOM_TARGET", severity: "warning", message: "Not found" },
    { id: "unknown", path: "app.js", code: "SOME_NEW_RULE", severity: "error", message: "Unknown" }
  ]);
  assert.equal(report.rootCauseCount, 1);
  assert.equal(report.rootCauses[0].confidence, "low");
  assert.equal(report.rootCauses[0].diagnostics[0], "unknown");
});

test("creates preview-only deterministic repair plans and preserves ambiguous findings for review", () => {
  const files = [{ path: "app.js", content: "const value = 'unfinished" }];
  const diagnostics = analyzeProjectDiagnostics(files).diagnostics;
  const report = analyzeRootCauses(files, diagnostics);
  const plan = createRootCauseRepairPlan(files, diagnostics, report);
  assert.equal(plan.requiresUserApproval, true);
  assert.equal(plan.automaticEdits, 0);
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].path, "app.js");
  assert.equal(plan.steps[0].verificationRequired, true);
});

test("does not mutate project source while analyzing or planning", () => {
  const files = [{ path: "app.js", content: "const value = (" }];
  const before = files[0].content;
  const diagnostics = analyzeProjectDiagnostics(files).diagnostics;
  const report = analyzeRootCauses(files, diagnostics);
  createRootCauseRepairPlan(files, diagnostics, report);
  assert.equal(files[0].content, before);
});
