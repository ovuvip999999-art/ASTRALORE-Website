import test from "node:test";
import assert from "node:assert/strict";
import { analyzeBehaviorPassportLocalSource, formatBehaviorPassportLocalPreflightMarkdown } from "../behavior-passport-local-audit.mjs";

test("local preflight parses manifests and validates existing local HTML references without executing source", () => {
  const report = analyzeBehaviorPassportLocalSource({
    projectName: "sample",
    files: [
      { path: "index.html", content: '<script src="./app.js"></script><link href="./site.css" rel="stylesheet">' },
      { path: "app.js", content: 'console.log("static only")' },
      { path: "site.css", content: "body { display: block }" },
      { path: "package.json", content: JSON.stringify({ name: "sample", scripts: { test: "node --test" } }) },
      { path: "tests/app.test.js", content: 'import test from "node:test";' }
    ]
  });
  assert.equal(report.status, "passed");
  assert.equal(report.execution, "not-executed");
  assert.equal(report.fileCount, 5);
  assert.equal(report.packageManifests, 1);
  assert.equal(report.testFiles, 1);
  assert.equal(report.declaredScripts, 1);
});

test("local preflight flags missing local HTML references", () => {
  const report = analyzeBehaviorPassportLocalSource({ files: [{ path: "index.html", content: '<script src="./missing.js"></script>' }] });
  assert.equal(report.status, "issues-found");
  assert.ok(report.findings.some(item => item.code === "MISSING_LOCAL_REFERENCE" && item.severity === "fail"));
});

test("local preflight flags malformed JSON and duplicate paths", () => {
  const report = analyzeBehaviorPassportLocalSource({ files: [
    { path: "package.json", content: "{" },
    { path: "APP.js", content: "" },
    { path: "app.js", content: "" }
  ] });
  assert.ok(report.findings.some(item => item.code === "INVALID_JSON"));
  assert.ok(report.findings.some(item => item.code === "DUPLICATE_PATH"));
});

test("credential-like findings never include the matched secret value", () => {
  const secret = "ghp_" + "A".repeat(36);
  const report = analyzeBehaviorPassportLocalSource({ files: [{ path: "config.js", content: 'const token = "' + secret + '";' }] });
  const serialized = JSON.stringify(report);
  assert.ok(report.findings.some(item => item.code === "SECRET_LIKE_VALUE"));
  assert.equal(serialized.includes(secret), false);
});

test("missing tests are review findings, not successful test results", () => {
  const report = analyzeBehaviorPassportLocalSource({ files: [{ path: "README.md", content: "Project docs" }] });
  assert.equal(report.status, "review");
  assert.ok(report.findings.some(item => item.code === "NO_TESTS_DISCOVERED"));
  assert.equal(report.counts.pass, 0);
});

test("unsafe paths and invalid file sets are rejected or reported", () => {
  const report = analyzeBehaviorPassportLocalSource({ files: [{ path: "../outside.js", content: "x" }] });
  assert.ok(report.findings.some(item => item.code === "UNSAFE_PATH"));
  assert.throws(() => analyzeBehaviorPassportLocalSource({ files: [] }), /between 1 and 10,000/);
});

test("markdown export states that source was not executed", () => {
  const report = analyzeBehaviorPassportLocalSource({ files: [{ path: "app.js", content: "export const ready = true;" }] });
  const markdown = formatBehaviorPassportLocalPreflightMarkdown(report);
  assert.match(markdown, /Execution: not executed/);
  assert.match(markdown, /not a substitute/);
});


test("local preflight uses original raw byte sizes when supplied", () => {
  const report = analyzeBehaviorPassportLocalSource({ files: [
    { path: "bom.txt", content: "hello", byteSize: 8 },
    { path: "plain.txt", content: "world", byteSize: 9 }
  ] });
  assert.equal(report.inspectedBytes, 17);
});
