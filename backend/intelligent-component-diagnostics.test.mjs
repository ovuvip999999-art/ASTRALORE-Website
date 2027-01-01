import assert from "node:assert/strict";
import test from "node:test";
import { analyzeProjectDiagnostics } from "./intelligent-component-diagnostics.mjs";

test("reports mismatched JavaScript delimiters with source locations", () => {
  const report = analyzeProjectDiagnostics([{ path: "src/app.js", content: "function run() {\n  return [1, 2);\n}" }]);
  const issue = report.diagnostics.find(item => item.code === "MISMATCHED_DELIMITER");
  assert.ok(issue);
  assert.equal(issue.path, "src/app.js");
  assert.equal(issue.line, 2);
  assert.equal(issue.severity, "error");
});

test("reports unclosed CSS blocks and unterminated strings", () => {
  const report = analyzeProjectDiagnostics([{ path: "styles.css", content: ".card { color: 'red; " }]);
  assert.ok(report.diagnostics.some(item => item.code === "UNTERMINATED_STRING"));
  assert.ok(report.diagnostics.some(item => item.code === "UNCLOSED_DELIMITER"));
});

test("detects duplicate HTML ids and missing JavaScript DOM targets", () => {
  const report = analyzeProjectDiagnostics([
    { path: "index.html", content: '<main id="app"><section id="app"></section></main>' },
    { path: "app.js", content: 'document.getElementById("missing");' }
  ]);
  assert.ok(report.diagnostics.some(item => item.code === "DUPLICATE_HTML_ID"));
  assert.ok(report.diagnostics.some(item => item.code === "MISSING_DOM_TARGET"));
});

test("detects missing local script and stylesheet references", () => {
  const report = analyzeProjectDiagnostics([{
    path: "index.html",
    content: '<link rel="stylesheet" href="missing.css"><script src="missing.js"></script>'
  }]);
  assert.equal(report.diagnostics.filter(item => item.code === "MISSING_LOCAL_ASSET").length, 2);
});

test("does not report external asset URLs as missing local files", () => {
  const report = analyzeProjectDiagnostics([
    {
      path: "index.html",
      content: '<link rel="stylesheet" href="https://cdn.example.test/site.css"><script src="/assets/app.js"></script>'
    },
    { path: "assets/app.js", content: "console.log('local');" }
  ]);
  assert.equal(report.issueCount, 0);
});

test("returns deterministic sorted diagnostics and ignores unsafe paths", () => {
  const report = analyzeProjectDiagnostics([
    { path: "../outside.js", content: "function {" },
    { path: "z.js", content: "const value = (1;" },
    { path: "a.js", content: "const other = [1;" }
  ]);
  assert.equal(report.analyzedFiles, 2);
  assert.deepEqual(report.diagnostics.map(item => item.path), ["a.js", "z.js"]);
  assert.equal(report.counts.error, report.issueCount);
});

test("handles empty and malformed input without throwing", () => {
  const report = analyzeProjectDiagnostics([null, {}, { path: "x.js", content: 42 }]);
  assert.equal(report.analyzedFiles, 0);
  assert.equal(report.issueCount, 0);
});

test("does not treat the same id on separate HTML pages as a duplicate", () => {
  const report = analyzeProjectDiagnostics([
    { path: "index.html", content: '<main id="app"></main>' },
    { path: "about.html", content: '<main id="app"></main>' }
  ]);
  assert.equal(report.diagnostics.filter(item => item.code === "DUPLICATE_HTML_ID").length, 0);
});

test("resolves root-relative local asset references against the project root", () => {
  const report = analyzeProjectDiagnostics([
    { path: "index.html", content: '<script src="/assets/app.js"></script>' },
    { path: "assets/app.js", content: "console.log('ok');" }
  ]);
  assert.equal(report.diagnostics.filter(item => item.code === "MISSING_LOCAL_ASSET").length, 0);
});

test("reports a missing root-relative asset", () => {
  const report = analyzeProjectDiagnostics([
    { path: "index.html", content: '<link rel="stylesheet" href="/styles/missing.css">' }
  ]);
  assert.equal(report.diagnostics.filter(item => item.code === "MISSING_LOCAL_ASSET").length, 1);
});

test("preserves the opening stack after a mismatched closing delimiter", () => {
  const report = analyzeProjectDiagnostics([
    { path: "app.js", content: "const value = ([1, 2); }" }
  ]);
  assert.ok(report.diagnostics.some(item => item.code === "MISMATCHED_DELIMITER"));
  assert.ok(report.diagnostics.some(item => item.code === "UNCLOSED_DELIMITER" && item.delimiter === "["));
});


test("resolves extensionless relative imports and reports missing local modules", () => {
  const report = analyzeProjectDiagnostics([
    { path: "src/app.js", content: 'import { run } from "./utils/run"; import "./missing.js";' },
    { path: "src/utils/run.ts", content: "export function run() {}" }
  ]);
  const unresolved = report.diagnostics.filter(item => item.code === "UNRESOLVED_LOCAL_IMPORT");
  assert.equal(unresolved.length, 1);
  assert.match(unresolved[0].message, /missing\.js/);
});

test("checks bare package imports against declared project dependencies", () => {
  const report = analyzeProjectDiagnostics([
    { path: "package.json", content: '{"dependencies":{"react":"^19.0.0"}}' },
    { path: "src/app.jsx", content: 'import React from "react"; import charting from "charting-kit";' }
  ]);
  const missing = report.diagnostics.filter(item => item.code === "UNDECLARED_DEPENDENCY");
  assert.equal(missing.length, 1);
  assert.match(missing[0].message, /charting-kit/);
});

test("flags Node built-ins used by browser projects", () => {
  const report = analyzeProjectDiagnostics([
    { path: "app.js", content: 'import fs from "node:fs";' }
  ]);
  assert.ok(report.diagnostics.some(item => item.code === "NODE_BUILTIN_IN_BROWSER"));
});

test("warns rather than errors when package imports have no dependency manifest", () => {
  const report = analyzeProjectDiagnostics([
    { path: "app.js", content: 'import React from "react";' }
  ]);
  assert.ok(report.diagnostics.some(item =>
    item.code === "DEPENDENCY_MANIFEST_MISSING" && item.severity === "warning"
  ));
  assert.equal(report.counts.error, 0);
});

test("reports invalid package manifests", () => {
  const report = analyzeProjectDiagnostics([
    { path: "package.json", content: '{"dependencies":' },
    { path: "app.js", content: 'import React from "react";' }
  ]);
  assert.ok(report.diagnostics.some(item => item.code === "INVALID_PACKAGE_MANIFEST"));
});
