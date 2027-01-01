import test from "node:test";
import assert from "node:assert/strict";
import { analyzeProjectDiagnostics } from "./intelligent-component-diagnostics.mjs";
import { analyzeRootCauses, createRootCauseRepairPlan, createAtomicRepairTransaction } from "./intelligent-component-root-cause.mjs";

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


test("stages safe repairs across multiple files as one immutable transaction", () => {
  const files = [
    { path: "src/one.js", content: "const one = 'unfinished" },
    { path: "src/two.js", content: "const two = (" }
  ];
  const before = files.map(file => file.content);
  const diagnostics = analyzeProjectDiagnostics(files).diagnostics;
  const report = analyzeRootCauses(files, diagnostics);
  const transaction = createAtomicRepairTransaction(files, diagnostics, report);
  assert.equal(transaction.status, "staged");
  assert.equal(transaction.filesChanged, 2);
  assert.equal(transaction.requiresUserApproval, true);
  assert.equal(transaction.compilerVerificationRequired, true);
  assert.equal(transaction.stagedFiles.length, 2);
  assert.notDeepEqual(transaction.stagedFiles.map(file => file.content), before);
  assert.deepEqual(files.map(file => file.content), before);
  assert.equal(analyzeProjectDiagnostics(transaction.stagedFiles).counts.error, 0);
});

test("blocks a repair transaction when its diagnosis no longer matches the current file", () => {
  const diagnosedFiles = [{ path: "app.js", content: "const value = 'unfinished" }];
  const diagnostics = analyzeProjectDiagnostics(diagnosedFiles).diagnostics;
  const report = analyzeRootCauses(diagnosedFiles, diagnostics);
  const changedFiles = [{ path: "app.js", content: "const value = 'changed after diagnosis" }];
  const transaction = createAtomicRepairTransaction(changedFiles, diagnostics, report);
  assert.equal(transaction.status, "blocked");
  assert.equal(transaction.filesChanged, 0);
  assert.equal(transaction.stagedFiles.length, 0);
  assert.equal(transaction.manualReview.length, 1);
});

test("deduplicates repeated same-file proposals into one staged edit", () => {
  const files = [{ path: "app.js", content: "const value = 'unfinished" }];
  const diagnostics = analyzeProjectDiagnostics(files).diagnostics;
  const report = analyzeRootCauses(files, diagnostics);
  const duplicateRoots = {
    rootCauses: [
      ...report.rootCauses,
      { ...report.rootCauses[0], id: "second-root", diagnostics: ["missing-diagnostic-id"] }
    ]
  };
  const transaction = createAtomicRepairTransaction(files, diagnostics, duplicateRoots);
  assert.equal(transaction.status, "staged");
  assert.equal(transaction.filesChanged, 1);
});


test("traces transitive affected files through multi-hop import chains", () => {
  const files = [
    { path: "src/page.js", content: 'import "./components/card.js";' },
    { path: "src/components/card.js", content: 'import "../data/model.js";' },
    { path: "src/data/model.js", content: "export const model = ;" }
  ];
  const diagnostics = [
    { id: "root-model", path: "src/data/model.js", code: "TS1109", severity: "error", line: 1, offset: 20, message: "Expression expected" }
  ];
  const report = analyzeRootCauses(files, diagnostics);
  assert.deepEqual(report.rootCauses[0].affectedFiles, [
    "src/components/card.js", "src/data/model.js", "src/page.js"
  ]);
});


test("repairs a missing control-flow parenthesis at the block boundary", () => {
  const files = [{
    path: "app.js",
    content: [
      "function calculateTotal(price, quantity) {",
      "  const subtotal = price * quantity;",
      "",
      "  if (subtotal > 100 {",
      "    return subtotal * 0.9;",
      "  }",
      "",
      "  return subtotal;",
      "}",
      "",
      "const result = calculateTotal(50, 3);",
      "console.log(result);"
    ].join("\\n")
  }];
  const diagnostics = analyzeProjectDiagnostics(files).diagnostics;
  const report = analyzeRootCauses(files, diagnostics);
  const plan = createRootCauseRepairPlan(files, diagnostics, report);
  assert.equal(plan.steps.length, 1);
  assert.match(plan.steps[0].description, /missing closing '\\)'/);
  assert.match(plan.steps[0].correctedContent, /if \\(subtotal > 100\\) \\{/);
  assert.equal(analyzeProjectDiagnostics([{ ...files[0], content: plan.steps[0].correctedContent }]).counts.error, 0);
  assert.equal(files[0].content.includes("if (subtotal > 100 {"), true);
});

test("does not guess when a control-flow condition contains nested object syntax", async () => {
  const { createSafeRepairProposal } = await import("./intelligent-component-repair.mjs");
  const files = [{ path: "app.js", content: "if (check({ enabled: true }) {" }];
  const issue = analyzeProjectDiagnostics(files).diagnostics.find(item => item.code === "UNCLOSED_DELIMITER" && item.delimiter === "(");
  assert.ok(issue);
  assert.equal(createSafeRepairProposal(files, issue.id), null);
});
