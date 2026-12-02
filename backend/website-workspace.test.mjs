import test from "node:test";
import assert from "node:assert/strict";
import { validateWebsiteProject, WEBSITE_WORKSPACE_LIMITS } from "./website-workspace.mjs";

test("accepts a small HTML/CSS/JS project", () => {
  const result = validateWebsiteProject({
    name: "Demo",
    entry: "index.html",
    files: [
      { path: "index.html", content: "<h1>Hello</h1>" },
      { path: "styles/main.css", content: "body { color: white; }" },
      { path: "scripts/main.js", content: "console.log('ready');" }
    ]
  });
  assert.equal(result.ok, true);
  assert.equal(result.project.files.length, 3);
});

test("rejects traversal, absolute paths, hidden files and environment files", () => {
  for (const path of ["../secret.txt", "/etc/passwd.txt", "C:\\temp\\x.html", ".env", "src/.hidden.js", "a/../b.html"]) {
    const result = validateWebsiteProject({ entry: path, files: [{ path, content: "x" }] });
    assert.equal(result.ok, false, path);
  }
});

test("rejects unsupported file types and executable package artifacts", () => {
  for (const path of ["run.py", "app.exe", "node_modules/a.js", "package-lock.json", ".git/config.txt"]) {
    const result = validateWebsiteProject({ entry: "index.html", files: [{ path: "index.html", content: "" }, { path, content: "x" }] });
    assert.equal(result.ok, false, path);
  }
});

test("rejects duplicate paths case-insensitively", () => {
  const result = validateWebsiteProject({ entry: "index.html", files: [
    { path: "index.html", content: "a" }, { path: "INDEX.html", content: "b" }
  ] });
  assert.equal(result.ok, false);
});

test("enforces file-count and per-file byte limits", () => {
  const tooMany = Array.from({ length: WEBSITE_WORKSPACE_LIMITS.maxFiles + 1 }, (_, i) => ({
    path: i === 0 ? "index.html" : `file${i}.txt`, content: ""
  }));
  assert.equal(validateWebsiteProject({ entry: "index.html", files: tooMany }).ok, false);
  assert.equal(validateWebsiteProject({ entry: "index.html", files: [
    { path: "index.html", content: "x".repeat(WEBSITE_WORKSPACE_LIMITS.maxFileBytes + 1) }
  ] }).ok, false);
});

test("enforces total project size and requires an included HTML entry", () => {
  const tooLarge = Array.from({ length: 9 }, (_, i) => ({
    path: i === 0 ? "index.html" : `file${i}.txt`,
    content: "x".repeat(60000)
  }));
  assert.equal(validateWebsiteProject({ entry: "index.html", files: tooLarge }).ok, false);
  assert.equal(validateWebsiteProject({ entry: "missing.html", files: [
    { path: "index.html", content: "" }
  ] }).ok, false);
  assert.equal(validateWebsiteProject({ entry: "index.html", files: [
    { path: "index.html", content: "" }
  ] }).ok, true);
});
