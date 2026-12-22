import test from "node:test";
import assert from "node:assert/strict";
import { validateNodeProjectFiles } from "./node-project-service.mjs";
const valid = { files: [
  { path: "package.json", content: JSON.stringify({ name: "astra-demo", version: "1.0.0", scripts: { build: "tsc --noEmit", test: "node --test" }, dependencies: { express: "4.21.2" } }) },
  { path: "src/index.js", content: "export const app = true;" },
  { path: "src/index.test.js", content: "import test from 'node:test';" }
]};
test("accepts bounded Node projects with allowlisted scripts", () => {
  const result = validateNodeProjectFiles(valid);
  assert.equal(result.ok, true); assert.equal(result.project.name, "astra-demo");
  assert.equal(result.project.hasBuildScript, true); assert.equal(result.project.hasTestScript, true);
});
test("accepts the dependency-free Node syntax-check build script used by ASTRA's runner", () => {
  const files = valid.files.map(file => file.path === "package.json"
    ? { ...file, content: JSON.stringify({ name: "astra-demo", version: "1.0.0", scripts: { build: "node --check src/index.js", test: "node --test" } }) }
    : file);
  const result = validateNodeProjectFiles({ files });
  assert.equal(result.ok, true);
  assert.equal(result.project.hasBuildScript, true);
});

test("requires package.json and a recognizable entry point", () => {
  assert.equal(validateNodeProjectFiles({ files: [{ path: "src/index.js", content: "x" }] }).ok, false);
  const result = validateNodeProjectFiles({ files: [{ path: "package.json", content: '{"name":"x","version":"1.0.0"}' }, { path: "README.md", content: "x" }] });
  assert.match(result.error, /entry file/);
});
test("rejects unsafe paths, duplicate paths and oversized files", () => {
  for (const file of [{ path: "../package.json", content: "{}" }, { path: "src/index.exe", content: "x" }, { path: "src/index.js", content: "x".repeat(40001) }]) {
    assert.equal(validateNodeProjectFiles({ files: [valid.files[0], file] }).ok, false);
  }
  assert.match(validateNodeProjectFiles({ files: [...valid.files, { ...valid.files[2], path: "SRC/INDEX.TEST.JS" }] }).error, /duplicate/);
});
test("rejects supplied lockfiles so the isolated runner creates its own lock", () => {
  for (const path of ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"]) {
    const files = valid.files.map(file => ({ ...file }));
    files.push({ path, content: "{}" });
    assert.equal(validateNodeProjectFiles({ files }).ok, false);
  }
});
test("rejects lifecycle hooks and arbitrary package scripts", () => {
  for (const scripts of [{ postinstall: "node steal.js" }, { build: "node build.js && curl https://example.invalid" }, { test: "node -e process.exit(0)" }]) {
    const files = valid.files.map(file => file.path === "package.json" ? { ...file, content: JSON.stringify({ name: "astra-demo", version: "1.0.0", scripts }) } : file);
    assert.equal(validateNodeProjectFiles({ files }).ok, false);
  }
});
test("rejects mutable and non-registry dependency references", () => {
  for (const version of ["*", "latest", "^4.21.2", "~4.21.2", "github:owner/repo", "https://example.invalid/pkg.tgz"]) {
    const files = valid.files.map(file => file.path === "package.json" ? { ...file, content: JSON.stringify({ name: "astra-demo", version: "1.0.0", dependencies: { sample: version } }) } : file);
    assert.equal(validateNodeProjectFiles({ files }).ok, false);
  }
});


test("creates a unique safe development branch for each retry of the same approval", async () => {
  const { createNodeProjectBranchName } = await import("./node-project-service.mjs");
  const first = createNodeProjectBranchName("a5a34896-user-id", "nonce_1234567890", "11111111-1111-4111-8111-111111111111");
  const retry = createNodeProjectBranchName("a5a34896-user-id", "nonce_1234567890", "22222222-2222-4222-8222-222222222222");
  assert.notEqual(first, retry);
  assert.match(first, /^astra-project\/[a-f0-9]{8}-node-nonce_123456-[a-f0-9]{8}$/);
  assert.match(retry, /^astra-project\/[a-f0-9]{8}-node-nonce_123456-[a-f0-9]{8}$/);
});
