import assert from "node:assert/strict";
import test from "node:test";
import { createSafeRepairProposal } from "./intelligent-component-repair.mjs";

test("proposes closing an unterminated string without changing other source", () => {
  const files = [{ path: "app.js", content: 'const title = "broken' }];
  const proposal = createSafeRepairProposal(files, "app.js:UNTERMINATED_STRING:20");
  assert.ok(proposal);
  assert.equal(proposal.correctedContent, 'const title = "broken"');
  assert.equal(files[0].content, 'const title = "broken');
});

test("proposes closing an unterminated block comment", () => {
  const files = [{ path: "app.js", content: "const ready = true; /* unfinished" }];
  const proposal = createSafeRepairProposal(files, "app.js:UNTERMINATED_COMMENT:32");
  assert.ok(proposal);
  assert.equal(proposal.correctedContent, "const ready = true; /* unfinished\n*/");
});

test("closes all unclosed delimiters in reverse opening order", () => {
  const files = [{ path: "app.js", content: "function run() { return [1, 2" }];
  const report = (await import("./intelligent-component-diagnostics.mjs")).analyzeProjectDiagnostics(files);
  const issue = report.diagnostics.find(item => item.code === "UNCLOSED_DELIMITER");
  const proposal = createSafeRepairProposal(files, issue.id);
  assert.ok(proposal);
  assert.equal(proposal.correctedContent, "function run() { return [1, 2]} )");
});

test("does not propose an ambiguous fix for mismatched delimiters", () => {
  const files = [{ path: "app.js", content: "const value = [1, 2);" }];
  const report = (await import("./intelligent-component-diagnostics.mjs")).analyzeProjectDiagnostics(files);
  const issue = report.diagnostics.find(item => item.code === "MISMATCHED_DELIMITER");
  assert.ok(issue);
  assert.equal(createSafeRepairProposal(files, issue.id), null);
});

test("rejects stale or unknown diagnostic IDs", () => {
  assert.equal(createSafeRepairProposal([{ path: "app.js", content: "const x = 1;" }], "missing"), null);
});
