import test from "node:test";
import assert from "node:assert/strict";
import { analyzeBuildConfiguration } from "./intelligent-component-build.mjs";

test("detects a Vite project and its build command and entry point", () => {
  const result = analyzeBuildConfiguration([
    { path: "package.json", content: '{"devDependencies":{"vite":"^6.0.0"},"scripts":{"build":"vite build"}}' },
    { path: "index.html", content: "<main></main>" },
    { path: "vite.config.js", content: "export default {};" }
  ]);
  assert.equal(result.framework, "Vite");
  assert.equal(result.status, "configured");
  assert.equal(result.hasBuildScript, true);
  assert.equal(result.entryPoint, "index.html");
  assert.deepEqual(result.configFiles, ["vite.config.js"]);
});

test("reports missing framework entry points and build scripts as warnings", () => {
  const result = analyzeBuildConfiguration([
    { path: "package.json", content: '{"dependencies":{"next":"^15.0.0"}}' }
  ]);
  assert.equal(result.framework, "Next.js");
  assert.equal(result.status, "needs-attention");
  assert.ok(result.diagnostics.some(item => item.code === "BUILD_SCRIPT_MISSING"));
  assert.ok(result.diagnostics.some(item => item.code === "BUILD_ENTRY_MISSING"));
});

test("handles invalid manifests without executing build commands", () => {
  const result = analyzeBuildConfiguration([
    { path: "package.json", content: '{"scripts":{"build":"touch /tmp/should-not-run"}' }
  ]);
  assert.equal(result.status, "invalid");
  assert.equal(result.diagnostics[0].code, "BUILD_INVALID_MANIFEST");
});

test("does not claim a framework build was run for projects without package manifests", () => {
  const result = analyzeBuildConfiguration([{ path: "index.html", content: "<h1>Hello</h1>" }]);
  assert.equal(result.framework, "Unknown");
  assert.equal(result.status, "not-configured");
  assert.equal(result.hasBuildScript, false);
  assert.match(result.limitations, /No project build was executed/);
});
