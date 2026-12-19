import test from "node:test";
import assert from "node:assert/strict";
import { createRestrictedStaticProjectRunner } from "./restricted-static-project-runner.mjs";

const runner = createRestrictedStaticProjectRunner();

test("stages a bounded static website without executing source", () => {
  const result = runner.stage({ files: [
    { path: "index.html", content: '<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><h1>Hello</h1><script src="app.js"></script></body></html>' },
    { path: "styles.css", content: "body { font-family: sans-serif; }" },
    { path: "app.js", content: 'document.querySelector("h1");' }
  ] });
  assert.equal(result.ok, true);
  assert.equal(result.mode, "static-source-only");
  assert.equal(result.execution, "not-executed");
  assert.equal(result.entry, "index.html");
  assert.equal(result.summary.fileCount, 3);
  assert.deepEqual(result.warnings, []);
});

test("rejects traversal, duplicate paths, unsupported extensions and oversized files", () => {
  for (const files of [
    [{ path: "../secret.txt", content: "x" }],
    [{ path: "index.html", content: "a" }, { path: "index.html", content: "b" }],
    [{ path: "run.sh", content: "echo unsafe" }],
    [{ path: "big.txt", content: "x".repeat(40001) }]
  ]) assert.throws(() => runner.stage({ files }));
});

test("rejects inline scripts, event handlers and javascript URLs", () => {
  for (const content of [
    '<html><script>alert(1)</script></html>',
    '<html><button onclick="run()">Run</button></html>',
    '<html><a href="javascript:run()">Run</a></html>',
    '<html><a href=javascript:run()>Run</a></html>',
    '<html><script src=https://example.com/evil.js></script></html>',
    '<html><script src=//example.com/evil.js></script></html>',
    '<html><script src=app.js></html>'
  ]) assert.throws(() => runner.stage({ files: [{ path: "index.html", content }] }));
});

test("rejects remote executable scripts and reports missing local references", () => {
  assert.throws(() => runner.stage({ files: [
    { path: "index.html", content: '<script src="https://example.com/app.js"></script>' }
  ] }));
  const result = runner.stage({ files: [
    { path: "index.html", content: '<img src="missing.png"><link href="styles.css">' }
  ] });
  assert.equal(result.warnings.length, 2);
});
