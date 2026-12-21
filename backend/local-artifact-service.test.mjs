import test from "node:test";
import assert from "node:assert/strict";
import { createLocalArtifactService } from "./local-artifact-service.mjs";

test("creates safe text and source artifacts without executing code", async () => {
  const service = createLocalArtifactService();
  const result = await service.create({ request: "Create a small utility", files: [
    { path: "src/main.py", content: "print('hello')\n" },
    { path: "data/config.json", content: '{"enabled":true}' },
    { path: "README.md", content: "# Utility" }
  ] });
  assert.equal(result.ok, true);
  assert.equal(result.execution, "not-executed");
  assert.equal(result.artifact.files.length, 3);
  assert.equal(result.artifact.files[0].mimeType, "text/x-python");
});

test("rejects traversal, hidden files, duplicates, binaries and oversized manifests", async () => {
  const service = createLocalArtifactService();
  for (const files of [
    [{ path: "../secret.txt", content: "x" }],
    [{ path: ".env", content: "SECRET=x" }],
    [{ path: "a.json", content: "{}" }, { path: "a.json", content: "{}" }],
    [{ path: "archive.zip", content: "PK" }],
    [{ path: "large.py", content: "x".repeat(40001) }]
  ]) await assert.rejects(() => service.create({ request: "Create files", files }));
});

test("validates JSON, CSV, HTML and SVG safety", async () => {
  const service = createLocalArtifactService();
  await assert.rejects(() => service.create({ request: "Create JSON", files: [{ path: "x.json", content: "{" }] }), /valid JSON/);
  await assert.rejects(() => service.create({ request: "Create CSV", files: [{ path: "x.csv", content: "a,b\n1,2,3" }] }), /consistent/);
  await assert.rejects(() => service.create({ request: "Create HTML", files: [{ path: "x.html", content: '<button onclick="run()">Go</button>' }] }), /HTML contains/);
  await assert.rejects(() => service.create({ request: "Create SVG", files: [{ path: "x.svg", content: '<svg><script>alert(1)</script></svg>' }] }), /SVG contains/);
});

test("uses only explicitly injected formatter and validator adapters", async () => {
  const calls = [];
  const service = createLocalArtifactService({
    formatters: { ".md": async value => value.trim() },
    validators: { ".md": async value => { calls.push(value); return { ok: true, warnings: ["review headings"] }; } }
  });
  const result = await service.create({ request: "Create a note", files: [{ path: "README.md", content: "  # Note  " }] });
  assert.equal(result.artifact.files[0].content, "# Note");
  assert.deepEqual(calls, ["# Note"]);
  assert.equal(result.artifact.warnings.length, 1);
});

test("enforces request and aggregate size limits", async () => {
  const service = createLocalArtifactService();
  await assert.rejects(() => service.create({ request: "", files: [{ path: "a.txt", content: "x" }] }));
  await assert.rejects(() => service.create({ request: "Create", files: [{ path: "a.txt", content: "x".repeat(40000) }, { path: "b.txt", content: "x".repeat(40000) }, { path: "c.txt", content: "x".repeat(40000) }, { path: "d.txt", content: "x".repeat(40000) }, { path: "e.txt", content: "x".repeat(40000) }, { path: "f.txt", content: "x".repeat(40000) }, { path: "g.txt", content: "x".repeat(10001) }] }));
});
